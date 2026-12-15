// Paid checks over x402: $0.005 USDC per check on Solana mainnet, no key.
// The caller signs a USDC transfer; a facilitator checks and submits it and pays the network fee.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { PUBLIC_URL } from './config.ts';
import { readTransfer, tokenAccount, USDC_MINT } from './svm.ts';

export const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const PRICE_ATOMIC = '5000'; // $0.005 in USDC's 6 decimals
export const FACILITATOR = () => (process.env.X402_FACILITATOR || 'https://facilitator.payai.network').replace(/\/$/, '');

export interface Payment { signature: string; amountUsdc: string; payer: string; network: string; asset: string; payTo: string; facilitator: string; settledAt: string }
export class PaymentFailed extends Error {}

type Fetch = typeof fetch;
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');
const unb64 = (s: string) => { try { return JSON.parse(Buffer.from(s, 'base64').toString('utf8')); } catch { return null; } };
const post = async (f: Fetch, url: string, body: unknown) => {
  const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: { error: text.slice(0, 200) } }; }
};

/** Payment ids already redeemed, kept on disk so a restart does not forget them. */
export function createUsedStore(path: string | null) {
  const used = new Set<string>();
  if (path && existsSync(path)) for (const l of readFileSync(path, 'utf8').split('\n')) if (l) used.add(l);
  return {
    has: (id: string) => used.has(id),
    add(id: string) { used.add(id); if (path) appendFileSync(path, id + '\n'); },
    drop: (id: string) => void used.delete(id),
  };
}

export function createX402({ payTo, fetcher = fetch, used = createUsedStore(null), clock = Date.now }: { payTo: string; fetcher?: Fetch; used?: ReturnType<typeof createUsedStore>; clock?: () => number }) {
  const destination = tokenAccount(payTo);

  /** What a caller must pay. The fee payer is asked of the facilitator each time: it can change. */
  async function requirement() {
    const r = await fetcher(`${FACILITATOR()}/supported`, { signal: AbortSignal.timeout(10_000) });
    const kind = ((await r.json()) as any).kinds?.find((k: any) => k.scheme === 'exact' && k.network === SOLANA_MAINNET && k.x402Version === 2);
    if (!kind?.extra?.feePayer) throw new PaymentFailed('the payment service does not list Solana mainnet right now');
    return { scheme: 'exact', network: SOLANA_MAINNET, amount: PRICE_ATOMIC, asset: USDC_MINT, payTo, maxTimeoutSeconds: 60, extra: { feePayer: kind.extra.feePayer } };
  }

  const challenge = async (message: string) => {
    const accepts = [await requirement()];
    const required = { x402Version: 2, error: message, resource: { url: `${PUBLIC_URL}/x402/check`, description: 'One Preveto pre-trade check', mimeType: 'application/json' }, accepts };
    return { status: 402, headers: { 'PAYMENT-REQUIRED': b64(required) }, body: { error: 'payment_required', message, price: '0.005 USDC', ...required } };
  };

  /** Checks the payment before the work and settles it. Throws PaymentFailed with a message the caller can act on. */
  async function redeem(header: string): Promise<Payment> {
    const payload = unb64(header);
    const tx = payload?.payload?.transaction;
    if (typeof tx !== 'string') throw new PaymentFailed('the PAYMENT-SIGNATURE header must be base64 JSON holding a signed transaction');
    const want = await requirement();
    const id = createHash('sha256').update(tx).digest('hex');
    if (used.has(id)) throw new PaymentFailed('this payment was already used; each check needs its own payment');
    let read;
    try { read = readTransfer(tx); } catch { throw new PaymentFailed('the transaction could not be read'); }
    const transfer = read.instructions.find(i => i.accounts.length === 4 && i.data[0] === 12);
    if (!transfer || transfer.accounts[2] !== destination || transfer.accounts[1] !== USDC_MINT) throw new PaymentFailed('the payment must be a USDC transfer to the Preveto USDC account');
    if (transfer.data.readBigUInt64LE(1) < BigInt(PRICE_ATOMIC)) throw new PaymentFailed('the payment is below the price of 0.005 USDC');
    used.add(id); // reserved before settling, so two calls with the same payment cannot both pass
    try {
      const body = { x402Version: 2, paymentPayload: { ...payload, accepted: want }, paymentRequirements: want };
      const check = await post(fetcher, `${FACILITATOR()}/verify`, body);
      if (!check.body.isValid) throw new PaymentFailed(`the payment was not accepted: ${check.body.invalidReason ?? check.body.invalidMessage ?? 'invalid'}`);
      const done = await post(fetcher, `${FACILITATOR()}/settle`, body);
      if (!done.body.success) throw new PaymentFailed(`the payment could not be settled: ${done.body.errorReason ?? done.body.errorMessage ?? 'failed'}`);
      return { signature: done.body.transaction, amountUsdc: '0.005', payer: done.body.payer ?? check.body.payer ?? transfer.accounts[3], network: SOLANA_MAINNET, asset: USDC_MINT, payTo, facilitator: FACILITATOR(), settledAt: new Date(clock()).toISOString() };
    } catch (err) {
      if (err instanceof PaymentFailed) { used.drop(id); throw err; }
      // The outcome is unknown, so the payment stays reserved: it cannot be used again.
      throw new PaymentFailed(`the payment service did not answer: ${(err as Error).message}`);
    }
  }
  return { requirement, challenge, redeem, destination };
}
export type X402 = ReturnType<typeof createX402>;
export const receiptHeader = (p: Payment) => b64({ success: true, transaction: p.signature, network: p.network, payer: p.payer });

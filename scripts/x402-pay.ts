// A buyer for the paid lane. Creates a test payer keypair on first run (data/x402-test-payer.json, git-ignored; the key is never printed),
// then with --call makes one paid check. Usage:
//   node --env-file=.env scripts/x402-pay.ts                      shows the payer address and its balances
//   node --env-file=.env scripts/x402-pay.ts --call [url] [mint]  one paid check
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { base58, loadKeypair, rpc, signMessage } from '../src/solana.ts';
import { compile, computeLimit, computePrice, tokenAccount, transferChecked, USDC_MINT } from '../src/svm.ts';

const path = 'data/x402-test-payer.json';
if (!existsSync(path)) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
  const pub = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32);
  mkdirSync('data', { recursive: true });
  writeFileSync(path, JSON.stringify([...Buffer.concat([seed, pub])]), { mode: 0o600 });
}
const { key, publicKey } = loadKeypair(path);
const me = base58(publicKey), mine = tokenAccount(me);
const sol = (await rpc('getBalance', [me])).value / 1e9;
const usdc = (await rpc('getTokenAccountBalance', [mine]).catch(() => null))?.value?.uiAmountString ?? '0 (no token account yet)';
console.log(`test payer ${me}\nSOL ${sol}\nUSDC ${usdc}`);

if (process.argv.includes('--call')) {
  const args = process.argv.slice(2).filter(a => a !== '--call');
  const url = args[0] || 'https://preveto.ajkadri.dev/x402/check';
  const body = JSON.stringify({ mint: args[1] || 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', amountUsd: 100 });
  const first = await fetch(url, { method: 'POST', body });
  if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
  const required = JSON.parse(Buffer.from(first.headers.get('payment-required')!, 'base64').toString());
  const want = required.accepts[0];
  console.log(`price: ${Number(want.amount) / 1e6} USDC on ${want.network} to ${want.payTo}`);
  // Sign and send in one go: a blockhash lasts about 90 seconds. Version 0 transaction, as some facilitators mishandle version 1.
  const { blockhash } = (await rpc('getLatestBlockhash', [{ commitment: 'finalized' }])).value;
  const ixs = [computeLimit(20_000), computePrice(1n), transferChecked(mine, tokenAccount(want.payTo), USDC_MINT, me, BigInt(want.amount), 6)];
  const { message, signers } = compile(ixs, want.extra.feePayer, blockhash, true);
  const sig = signMessage(message, key);
  const tx = Buffer.concat([Buffer.from([signers.length]), ...signers.map(k => (k === me ? sig : Buffer.alloc(64))), message]).toString('base64');
  const header = Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: want, payload: { transaction: tx } })).toString('base64');
  const t0 = Date.now();
  const paid = await fetch(url, { method: 'POST', headers: { 'payment-signature': header }, body });
  const out: any = await paid.json();
  console.log(`HTTP ${paid.status} in ${Date.now() - t0} ms`);
  if (paid.status !== 200) { console.log(JSON.stringify(out, null, 2)); process.exit(1); }
  console.log(`verdict ${out.verdict} for ${out.mint}\nverdict id ${out.id}\npayment ${JSON.stringify(out.payment)}\ntx https://solscan.io/tx/${out.payment.signature}`);
}

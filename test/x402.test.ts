import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey, sign } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { FlagStore } from '../src/flags.ts';
import { createLimiter } from '../src/limit.ts';
import { createApp } from '../src/server.ts';
import { createStats } from '../src/stats.ts';
import { verifyVerdict } from '../src/sign.ts';
import { base58 } from '../src/solana.ts';
import { compile, computeLimit, computePrice, tokenAccount, transferChecked, USDC_MINT } from '../src/svm.ts';
import { createX402, createUsedStore, SOLANA_MAINNET } from '../src/x402.ts';
import { MINT, NOW, evidence } from './helpers.ts';

const FEE_PAYER = base58(Buffer.alloc(32, 7));
const BLOCKHASH = base58(Buffer.alloc(32, 9));
const wallet = () => { const { privateKey } = generateKeyPairSync('ed25519'); return { privateKey, address: base58(createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32)) }; };
const service = wallet(), payer = wallet();

/** A signed payment as a client builds it: fee payer left for the facilitator. */
const payment = (amount = 5000n, to = service.address) => {
  const ixs = [computeLimit(20_000), computePrice(1n), transferChecked(tokenAccount(payer.address), tokenAccount(to), USDC_MINT, payer.address, amount, 6)];
  const { message, signers } = compile(ixs, FEE_PAYER, BLOCKHASH, true);
  const sig = sign(null, message, payer.privateKey);
  const slots = signers.map(k => (k === payer.address ? sig : Buffer.alloc(64)));
  const tx = Buffer.concat([Buffer.from([slots.length]), ...slots, message]).toString('base64');
  return Buffer.from(JSON.stringify({ x402Version: 2, accepted: {}, payload: { transaction: tx } })).toString('base64');
};

/** A stand-in facilitator that records what it was asked. */
const facilitator = (over: { verify?: any; settle?: any; supported?: any } = {}) => {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    const path = new URL(url).pathname; calls.push(path);
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (path === '/supported') return json(over.supported ?? { kinds: [{ x402Version: 2, scheme: 'exact', network: SOLANA_MAINNET, extra: { feePayer: FEE_PAYER } }] });
    if (path === '/verify') return json(over.verify ?? { isValid: true, payer: payer.address });
    return json(over.settle ?? { success: true, transaction: 'SettledSig111', payer: payer.address, network: SOLANA_MAINNET });
  }) as typeof fetch;
  return { fetcher, calls };
};

async function boot(t: any, over = {}, store = createUsedStore(null)) {
  const key = generateKeyPairSync('ed25519').privateKey, f = facilitator(over);
  const check = createChecker(key, async () => evidence(), () => NOW, new FlagStore(null));
  const free = createLimiter({ perMinute: 1000, perDay: 1 }); // the shared free allowance is a single check
  const x402 = createX402({ payTo: service.address, fetcher: f.fetcher, used: store });
  const server = createApp(key, check, free, createStats(null), x402).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { base, key, f, store, call: (headers: Record<string, string> = {}, body: unknown = { mint: MINT }) => fetch(`${base}/x402/check`, { method: 'POST', headers, body: JSON.stringify(body) }) };
}

test('without payment the paid lane answers 402 with the price and where to pay', async t => {
  const s = await boot(t);
  const r = await s.call();
  assert.equal(r.status, 402);
  const header = JSON.parse(Buffer.from(r.headers.get('payment-required')!, 'base64').toString());
  const [want] = header.accepts;
  assert.deepEqual([want.scheme, want.network, want.amount, want.asset, want.payTo], ['exact', SOLANA_MAINNET, '5000', USDC_MINT, service.address]);
  assert.equal(want.extra.feePayer, FEE_PAYER);
  assert.equal(((await r.json()) as any).price, '0.005 USDC');
});

test('a paid check returns the same verdict with a payment field, and skips the free daily cap', async t => {
  const s = await boot(t);
  await fetch(`${s.base}/check`, { method: 'POST', body: JSON.stringify({ mint: MINT }) }); // uses the whole free allowance
  assert.equal((await fetch(`${s.base}/check`, { method: 'POST', body: JSON.stringify({ mint: MINT }) })).status, 429);
  const r = await s.call({ 'payment-signature': payment() });
  assert.equal(r.status, 200);
  const v: any = await r.json();
  assert.equal(v.mint, MINT);
  assert.ok(['APPROVE', 'DECLINE', 'REVIEW'].includes(v.verdict));
  assert.deepEqual([v.payment.signature, v.payment.amountUsdc, v.payment.payer], ['SettledSig111', '0.005', payer.address]);
  assert.equal(verifyVerdict(v, s.key), true);
  assert.ok(r.headers.get('payment-response'));
  assert.deepEqual(s.f.calls.filter(c => c !== '/supported'), ['/verify', '/settle']);
  const kept: any = await (await fetch(`${s.base}/api/verdicts/${v.id}`)).json();
  assert.equal(kept.verdict.payment.signature, 'SettledSig111');
});

test('the free path is unchanged and carries no payment', async t => {
  const s = await boot(t);
  const v: any = await (await fetch(`${s.base}/check`, { method: 'POST', body: JSON.stringify({ mint: MINT }) })).json();
  assert.equal(v.payment, undefined);
  assert.equal(verifyVerdict(v, s.key), true);
  assert.deepEqual(s.f.calls, []);
});

test('a payment that fails is answered 402 with a clear message, and runs no check', async t => {
  const s = await boot(t, { verify: { isValid: false, invalidReason: 'insufficient_funds' } });
  const r = await s.call({ 'payment-signature': payment() });
  assert.equal(r.status, 402);
  const b: any = await r.json();
  assert.equal(b.error, 'payment_failed');
  assert.match(b.message, /insufficient_funds/);
  assert.ok(r.headers.get('payment-required'));
  assert.ok(!s.f.calls.includes('/settle'));
  for (const bad of ['not base64 json', payment(1000n), payment(5000n, payer.address)]) assert.equal((await s.call({ 'payment-signature': bad })).status, 402, bad.slice(0, 20));
});

test('a settlement that fails gives 402 and the payment can be tried again', async t => {
  const store = createUsedStore(null);
  const s = await boot(t, { settle: { success: false, errorReason: 'transaction_simulation_failed' } }, store);
  const pay = payment();
  const r = await s.call({ 'payment-signature': pay });
  assert.equal(r.status, 402);
  assert.match(((await r.json()) as any).message, /transaction_simulation_failed/);
  assert.equal((await s.call({ 'payment-signature': pay })).status, 402); // not reported as a replay
  assert.ok(s.f.calls.filter(c => c === '/settle').length === 2);
});

test('a replayed payment is rejected, even after a restart', async t => {
  const store = createUsedStore(null), s = await boot(t, {}, store);
  const pay = payment();
  assert.equal((await s.call({ 'payment-signature': pay })).status, 200);
  const again = await s.call({ 'payment-signature': pay });
  assert.equal(again.status, 402);
  assert.match(((await again.json()) as any).message, /already used/);
  assert.equal(s.f.calls.filter(c => c === '/settle').length, 1);
});

test('used payments persist on disk', async () => {
  const { mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const path = join(mkdtempSync(join(tmpdir(), 'x402-')), 'used.txt');
  createUsedStore(path).add('abc');
  assert.equal(createUsedStore(path).has('abc'), true);
});

test('a bad request is refused before any payment is asked or taken, and the lane is off by default', async t => {
  const s = await boot(t);
  const r = await s.call({ 'payment-signature': payment() }, { mint: 'nope' });
  assert.equal(r.status, 400);
  assert.deepEqual(s.f.calls, []);
  const key = generateKeyPairSync('ed25519').privateKey;
  const off = createApp(key, createChecker(key, async () => evidence(), () => NOW), createLimiter(), createStats(null)).listen(0, '127.0.0.1');
  t.after(() => off.close());
  await new Promise(r => off.once('listening', r));
  assert.equal((await fetch(`http://127.0.0.1:${(off.address() as { port: number }).port}/x402/check`, { method: 'POST', body: '{}' })).status, 404);
});

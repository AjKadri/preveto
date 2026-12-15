import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify, createPublicKey } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChecker } from '../src/check.ts';
import { FlagStore, recordHash, shownChecks } from '../src/flags.ts';
import { feed } from '../src/feed.ts';
import { batchHash, nextBatch } from '../src/anchor.ts';
import { netTrustedRemoved, pulledPct } from '../src/pull.ts';
import { verifyVerdict } from '../src/sign.ts';
import { base58, loadKeypair, memoMessage, signMessage, unbase58 } from '../src/solana.ts';
import { evaluate } from '../src/rules.ts';
import { MINT, NOW, evidence, fail, iso, ok } from './helpers.ts';

const key = generateKeyPairSync('ed25519').privateKey;
const noSell = () => evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') });
const setup = (make = noSell) => {
  let now = NOW, calls = 0, current = make;
  const store = new FlagStore(null);
  const check = createChecker(key, async () => { calls++; return current(); }, () => now, store);
  return { check, store, calls: () => calls, wait: (ms: number) => { now += ms; }, set: (f: typeof make) => { current = f; }, now: () => now };
};

test("one caller's decline protects the next, with the same evidence and no new lookups", async () => {
  const n = setup();
  const a = await n.check({ mint: MINT });
  const b = await n.check({ mint: MINT, amountUsd: 5000 });
  assert.equal(n.calls(), 1);
  assert.equal(b.verdict, 'DECLINE');
  assert.equal(b.network!.flags[0].type, 'cannot_sell');
  assert.deepEqual(b.checks.filter(c => c.status !== 'not_run'), a.checks.filter(c => c.id === 'sell_route'));
  assert.deepEqual([a.source, b.source], ['fresh', 'network']);
  // The network answer stops at the decline and lists everything it did not run.
  const skipped = b.checks.filter(c => c.status === 'not_run');
  assert.equal(skipped.length, a.checks.filter(c => !['sell_route', 'flag_reraised'].includes(c.id)).length);
  assert.ok(skipped.every(c => c.message === 'not run: already declined' && c.value === null && c.source === null));
  assert.ok(verifyVerdict(b, key));
});

test('a fresh check that finds an expired warning again says it re-raised it', async () => {
  const n = setup();
  const first = await n.check({ mint: MINT });
  assert.equal(first.reraised, undefined);
  n.wait(3 * 3_600_000 + 60_000); // the cannot_sell warning has expired
  const again = await n.check({ mint: MINT });
  assert.equal(again.source, 'fresh');
  assert.deepEqual(again.reraised, ['cannot_sell']);
  assert.match(again.checks.find(c => c.id === 'flag_reraised')!.message, /re-raised/);
  assert.ok(verifyVerdict(again, key));
});

test("a flag is never raised from the caller's trade size or own quote", async () => {
  for (const request of [{ mint: MINT, amountUsd: 5000 }, { mint: MINT, quoteOutAmount: '1000' }]) {
    const store = new FlagStore(null);
    const check = createChecker(key, async (_m, amountUsd, agentOutAmount) => evidence({ amountUsd, agentOutAmount }), () => NOW, store);
    assert.equal((await check(request)).verdict, 'DECLINE');
    assert.deepEqual(store.events, []);
  }
});

test('the small-quote check flags an overpriced token, short-lived', async () => {
  const n = setup(() => evidence({ quoteSmall: ok({ inAmount: '1000000', outAmount: '700000' }) }));
  await n.check({ mint: MINT });
  const [flag] = n.store.active(n.now());
  assert.equal(flag.type, 'quote_above_market');
  n.wait(11 * 60_000);
  assert.deepEqual(n.store.active(n.now()), []);
  assert.equal(n.store.events.length, 1, 'expired flags stay in history');
});

test('verified issuer: active authority is informational, matched by address', () => {
  const info = ok({ ...evidence().info.data, mint_authority: 'yes', symbol: 'USDC' });
  assert.equal(evaluate(evidence({ info }), NOW).checks.find(c => c.id === 'mint_authority')!.status, 'decline', 'symbol alone proves nothing');
  const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const c = evaluate(evidence({ mint: usdc, info }), NOW).checks.find(c => c.id === 'mint_authority')!;
  assert.equal(c.status, 'info');
  assert.match(c.message, /known issuer: Circle/);
  assert.doesNotMatch(c.message, /regulated/);
});

test('a re-check clears only on positive evidence, and history is kept', async () => {
  const n = setup();
  await n.check({ mint: MINT });
  n.set(() => evidence({ sellQuote: fail(500, 'boom') }));
  n.wait(61_000);
  assert.equal((await n.check.recheck({ mint: MINT })).cleared.length, 0, 'an error clears nothing');
  await assert.rejects(n.check.recheck({ mint: MINT }), /less than a minute/);
  n.set(() => evidence());
  n.wait(61_000);
  assert.equal((await n.check.recheck({ mint: MINT })).cleared.length, 1);
  assert.deepEqual(n.store.events.map(e => e.kind), ['flag', 'clear']);
  assert.equal((await n.check({ mint: MINT })).verdict, 'APPROVE');
});

test('a pull flag is not cleared just because the hour has not passed', () => {
  const store = new FlagStore(null);
  store.raise({ mint: MINT, type: 'liquidity_pulled', detectedBy: 'scanner', young: false, checks: [{ id: 'liquidity_pull', status: 'decline', message: 'synthetic', value: 50, threshold: 20, source: 'synthetic', fetched_at: iso(0) }] }, NOW);
  assert.equal(store.recheck(evaluate(evidence({ mint: MINT }), NOW), NOW + 60_000).cleared.length, 0);
});

test('a pull is described by the SOL and stablecoins that left, never by the pool’s own price', () => {
  const store = new FlagStore(null);
  const flag = store.raise({ mint: MINT, type: 'liquidity_pulled', detectedBy: 'scanner', young: false, trustedUsd: 12_203.4, checks: [{ id: 'liquidity_pull', status: 'decline', message: '$453,019,524 of liquidity removed within an hour from pool Pool111', value: 100, threshold: 20, source: 'synthetic', fetched_at: null }] }, NOW);
  assert.equal(shownChecks(flag)[0].message, '$12,203 in SOL and stablecoins removed within an hour from pool Pool111');
  assert.equal(recordHash(flag), flag.hash, 'the stored record is untouched');
  assert.doesNotMatch(feed(store.events, {}, NOW, []).items[0].checks[0].message, /453/);
  assert.equal(shownChecks({ ...flag, trustedUsd: undefined })[0].message, 'Liquidity removed within an hour from pool Pool111');
});

test('batch hash changes if any stored record is altered or dropped', async () => {
  const n = setup();
  await n.check({ mint: MINT });
  const batch = nextBatch(n.store.events, [])!;
  assert.equal(batchHash(batch.prevHash, n.store.events), batch.hash);
  assert.notEqual(batchHash(batch.prevHash, [{ ...n.store.events[0], mint: 'SomeOtherMint' }]), batch.hash);
  assert.notEqual(batchHash(batch.prevHash, []), batch.hash);
  assert.equal(nextBatch(n.store.events, [{ ...batch, signature: 's', anchoredAt: iso(0) }]), null);
});

test('flags survive a restart', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'so-')), 'flags.jsonl');
  new FlagStore(path).raise({ mint: MINT, type: 'drained_pool', detectedBy: 'check', young: false, checks: [] }, NOW);
  assert.equal(new FlagStore(path).active(NOW).length, 1);
});

test('scanner maths: recent net removal against the depth still held', () => {
  assert.equal(pulledPct(50, 50), 50);
  assert.equal(pulledPct(-5, 50), 0);
  const sided = { attributes: { kind: 'remove', block_timestamp: iso(1000), volume_in_usd: '1000000', base_token_address: 'Junk', quote_token_address: 'So11111111111111111111111111111111111111112', quote_token_amount: '10', quote_token_price_in_usd: '50' } };
  assert.equal(netTrustedRemoved([sided], NOW), 500, 'only the SOL side counts');
  const move = (kind: string, ago: number) => ({ attributes: { ...sided.attributes, kind, block_timestamp: iso(ago) } });
  assert.equal(netTrustedRemoved([move('remove', 1000), move('remove', 1000), move('add', 1000), move('remove', 7_200_000)], NOW), 500, 'net of what was put back, inside the hour');
});

test('memo transaction: key file, signature and base58 round trip', () => {
  const pair = generateKeyPairSync('ed25519'); // throwaway, in memory and a temp file only
  const seed = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
  const pub = pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const path = join(mkdtempSync(join(tmpdir(), 'so-')), 'k.json');
  writeFileSync(path, JSON.stringify([...seed, ...pub]));
  const { key: k, publicKey } = loadKeypair(path);
  assert.ok(unbase58(base58(publicKey)).equals(publicKey));
  const message = memoMessage(publicKey, base58(Buffer.alloc(32, 7)), 'hello');
  assert.ok(verify(null, message, createPublicKey(k), signMessage(message, k)));
});

test('RECORDED data: a real quote above a fresh market price is declined and flagged short-lived', async () => {
  const { recordedAt, evidence: e } = JSON.parse((await import('node:fs')).readFileSync(new URL('./fixtures/quote-high-recorded.json', import.meta.url), 'utf8'));
  const at = Date.parse(recordedAt);
  const v = evaluate(e, at);
  assert.ok(v.reasons.includes('market_quote'), v.reasons.join());
  const store = new FlagStore(null);
  store.record({ ...v, requestHash: 'recorded' }, at);
  const flag = store.active(at).find(f => f.type === 'quote_above_market')!;
  assert.equal(Date.parse(flag.expiresAt!) - at, 10 * 60_000);
});

test('every DECLINE and REVIEW carries a notice; an APPROVE does not', async () => {
  const mk = (make: () => ReturnType<typeof evidence>) => createChecker(key, async () => make(), () => NOW, new FlagStore(null));
  const review = await mk(() => evidence({ composition: fail() }))({ mint: MINT });
  assert.equal(review.verdict, 'REVIEW');
  assert.match(review.notice!, /can’t confirm this trade is safe to make automatically.*doesn’t mean the token has rugged/);
  const decline = await mk(noSell)({ mint: MINT });
  assert.match(decline.notice!, /advises against making this trade now/);
  const approve = await mk(() => evidence())({ mint: MINT });
  assert.equal(approve.verdict, 'APPROVE');
  assert.equal(approve.notice, undefined);
  assert.ok(verifyVerdict(review, key));
});

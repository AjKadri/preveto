import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { batchHash, nextBatch } from '../src/anchor.ts';
import { feed, proof } from '../src/feed.ts';
import { FlagStore } from '../src/flags.ts';
import { createLimiter } from '../src/limit.ts';
import { createApp } from '../src/server.ts';
import { MINT, NOW, evidence, fail, iso } from './helpers.ts';

const key = generateKeyPairSync('ed25519').privateKey;
const gather = async () => evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') });

test('feed shows status and anchor; proof recomputes the anchored hash', async () => {
  const store = new FlagStore(null);
  await createChecker(key, gather, () => NOW, store)({ mint: MINT });
  const anchors = [{ ...nextBatch(store.events, [])!, signature: 'SyntheticSignature', anchoredAt: iso(0) }];
  const page = feed(store.events, {}, NOW, anchors);
  assert.equal(page.items[0].status, 'active');
  assert.equal(page.items[0].anchor!.batch, 1);
  assert.equal(feed(store.events, {}, NOW + 7 * 86_400_000, anchors).items[0].status, 'expired');
  assert.deepEqual(feed(store.events, { before: 1 }, NOW, anchors).items, []);
  const p = proof(store.events, 1, anchors)!;
  assert.ok(p.recordHashMatches);
  assert.equal(batchHash(p.anchor!.prevHash, store.events), p.anchor!.hash);
  assert.equal(proof(store.events, 99, anchors), null);
});

test('limiter: per caller per minute, and a daily ceiling', () => {
  let now = NOW;
  const limit = createLimiter({ perMinute: 2, perDay: 3 }, () => now);
  assert.deepEqual([limit('a'), limit('a'), limit('a'), limit('b'), limit('b')], ['ok', 'ok', 'too_fast', 'ok', 'daily_limit']);
  now += 86_400_000;
  assert.equal(limit('a'), 'ok');
});

test('HTTP: feed, record proof, verify page API and rate limit', async t => {
  const store = new FlagStore(null);
  const server = createApp(key, createChecker(key, gather, () => NOW, store), createLimiter({ perMinute: 2 })).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
  await post('/check', { mint: MINT });
  const second: any = await (await post('/check', { mint: MINT, amountUsd: 200 })).json();
  assert.equal((await post('/check', { mint: MINT })).status, 429);
  assert.equal((await (await fetch(`${base}/api/feed`)).json() as any).items.length, 1);
  assert.equal((await fetch(`${base}/api/records/1`)).status, 200);
  assert.equal((await fetch(`${base}/api/records/9`)).status, 404);
  const verified: any = await (await post('/api/verify', second)).json();
  assert.equal(verified.signatureValid, true);
  assert.equal(verified.flags[0].proof, '/api/records/1');
  const forged: any = await (await post('/api/verify', { ...second, verdict: 'APPROVE' })).json();
  assert.deepEqual([forged.signatureValid, forged.flags], [false, []]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker, parseRequest } from '../src/check.ts';
import { FlagStore, lifetime, type FlagType } from '../src/flags.ts';
import { createRefresher, type Upstream } from '../src/refresh.ts';
import { handleRpc } from '../src/mcp.ts';
import { MINT, NOW, evidence, fail, ok, reserves } from './helpers.ts';

const key = generateKeyPairSync('ed25519').privateKey, MIN = 60_000, HOUR = 60 * MIN;
const noSell = () => evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') });
const flag = (store: FlagStore, type: FlagType, id: string, trustedUsd?: number) =>
  store.raise({ mint: MINT, type, detectedBy: 'scanner', young: false, trustedUsd, checks: [{ id, status: 'decline', message: 'synthetic from pool P1', value: 1, threshold: 1, source: 'synthetic', fetched_at: null }] }, NOW);
const world = (held: number, sellable: boolean | 'error' = false, authority = 'yes'): Upstream => ({
  topPools: async () => ok([{ attributes: { address: MINT }, relationships: { top_pools: { data: [{ id: 'solana_P1' }] } } }]),
  reserves: async () => ok([reserves('P1', held)]),
  info: async () => ok({ mint_authority: authority, freeze_authority: authority }),
  quote: async input => (input !== MINT ? ok({ outAmount: '5' }) : sellable === true ? ok({ outAmount: '4' }) : fail(400, sellable === 'error' ? 'TIMEOUT' : 'NO_ROUTES_FOUND')),
});

test('a flag clears only when its own condition is shown gone, and history is kept', async () => {
  const cases: [FlagType, string, Upstream, Upstream, number?][] = [
    ['liquidity_pulled', 'liquidity_pull', world(1_000), world(100_000), 10_000],
    ['drained_pool', 'depth_floor', world(20), world(5_000)],
    ['cannot_sell', 'sell_route', world(0), world(0, true)],
    ['active_authority', 'mint_authority', world(0), world(0, false, 'no')],
  ];
  for (const [type, id, bad, good, removed] of cases) {
    let now = NOW + 90 * MIN;
    const store = new FlagStore(null);
    flag(store, type, id, removed);
    assert.equal((await createRefresher(store, bad, () => now).sweep()).still, 1, type);
    assert.equal(store.lastChecked(store.events[0]), new Date(now).toISOString(), type);
    now += HOUR;
    assert.equal((await createRefresher(store, good, () => now).sweep()).cleared, 1, type);
    assert.deepEqual(store.events.map(e => e.kind), ['flag', 'clear'], type);
  }
});

test('unreadable data keeps the flag and does not claim a re-check', async () => {
  const store = new FlagStore(null);
  flag(store, 'cannot_sell', 'sell_route');
  const n = await createRefresher(store, world(0, 'error'), () => NOW + HOUR).sweep();
  assert.deepEqual(n, { cleared: 0, still: 0, unknown: 1 });
  assert.equal(store.lastChecked(store.events[0]), new Date(NOW).toISOString());
});

test('the hourly sweep leaves recently checked flags alone', async () => {
  const store = new FlagStore(null);
  flag(store, 'liquidity_pulled', 'liquidity_pull', 10_000);
  assert.deepEqual(await createRefresher(store, world(100_000), () => NOW + 49 * MIN).sweep(), { cleared: 0, still: 0, unknown: 0 });
});

test('a flag served after 15 minutes is re-checked behind the answer, and the next caller gets a fresh verdict', async () => {
  let now = NOW, clean = false, calls = 0, pending: unknown;
  const store = new FlagStore(null);
  const refresher = createRefresher(store, world(0, true), () => now);
  const check = createChecker(key, async () => { calls++; return clean ? evidence() : noSell(); }, () => now, store, () => {}, undefined, f => (pending = refresher.served(f)));
  await check({ mint: MINT });
  now += 5 * MIN;
  await check({ mint: MINT });
  await null;
  assert.equal(pending, undefined, 'checked minutes ago: nothing to do');
  now += 11 * MIN;
  clean = true;
  const served = await check({ mint: MINT });
  assert.equal(served.verdict, 'DECLINE', 'the answer is not delayed');
  assert.equal(served.network!.flags[0].lastCheckedAt, new Date(NOW).toISOString());
  assert.equal(served.network!.flags[0].expiresAt, new Date(NOW + 3 * HOUR).toISOString());
  await null;
  await pending;
  now += MIN;
  const next = await check({ mint: MINT });
  assert.equal(next.network, undefined);
  assert.equal(calls, 2, 'a full check ran for the next caller');
  assert.doesNotMatch(next.reasons.join(), /sell_route/);
});

test('expiry leads to a full check, never to an automatic approval', async () => {
  let now = NOW, calls = 0;
  const check = createChecker(key, async () => { calls++; return calls === 1 ? noSell() : evidence({ sellQuote: fail(500, 'boom') }); }, () => now, new FlagStore(null));
  await check({ mint: MINT });
  now += 3 * HOUR + MIN;
  assert.equal((await check({ mint: MINT })).verdict, 'REVIEW');
  assert.equal(calls, 2);
});

test('fresh: true runs a full check, names warnings that stay open and clears disproved ones', async () => {
  let now = NOW, make = noSell, calls = 0;
  const store = new FlagStore(null);
  const check = createChecker(key, async () => { calls++; return make(); }, () => now, store);
  await check({ mint: MINT });
  now += MIN;
  make = () => evidence({ sellQuote: fail(500, 'boom') });
  const still = await check({ mint: MINT, fresh: true });
  assert.equal(calls, 2);
  assert.equal(still.network, undefined);
  assert.equal(still.verdict, 'REVIEW');
  assert.match(still.checks.at(-1)!.message, /1 network warning still open.*cannot sell/);
  now += MIN;
  make = () => evidence();
  assert.equal((await check({ mint: MINT, fresh: true })).verdict, 'APPROVE');
  assert.equal(store.active(now, MINT).length, 0);
  assert.throws(() => parseRequest({ mint: MINT, fresh: 'yes' }), /true or false/);
  assert.deepEqual(Object.keys(parseRequest({ mint: MINT, fresh: false })), ['mint', 'amountUsd', 'quoteOutAmount']);
});

test('the MCP tool offers fresh and passes it on', async () => {
  const listed: any = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, async () => null as never);
  assert.equal(listed.result.tools[0].inputSchema.properties.fresh.type, 'boolean');
  let seen: unknown;
  await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: listed.result.tools[0].name, arguments: { mint: MINT, fresh: true } } }, async input => { seen = input; return {} as never; });
  assert.deepEqual(seen, { mint: MINT, fresh: true });
});

test('how long each warning lasts', () => {
  const hours = (t: FlagType, young = false) => lifetime(t, young) / HOUR;
  assert.deepEqual([hours('quote_above_market') * 60, hours('cannot_sell'), hours('cannot_sell', true), hours('liquidity_pulled'), hours('drained_pool'), hours('drained_pool', true), hours('active_authority')].map(Math.round), [10, 3, 3, 24, 24, 1, 168]);
  assert.equal(lifetime('drained_pool', true), 30 * MIN);
});

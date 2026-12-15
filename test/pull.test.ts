import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { netTrustedRemoved, pulledPct, realDepth, trustedHeld } from '../src/pull.ts';
import { evaluate } from '../src/rules.ts';
import { MINT, NOW, evidence, fail, liquidity, ok, pool, reserves } from './helpers.ts';

const r = JSON.parse(readFileSync(new URL('./fixtures/inflated-pull-recorded.json', import.meta.url), 'utf8'));
const at = Date.parse(r.flaggedAt);

test('RECORDED inflated case: $453M claimed, $50,128 of SOL actually left', () => {
  assert.equal(netTrustedRemoved([r.event], at, r.mint), 50_128);
  const held = trustedHeld([r.poolAfter], r.mint)!;
  assert.ok(held < 0.01, 'the token side is ignored, and the SOL side is empty');
  assert.ok(pulledPct(50_128, held) > 99, 'still a real pull');
});

test('RECORDED event against a deeper second pool: the claimed value would have declared it pulled, the SOL side does not', () => {
  const deeper = { attributes: { address: 'Deep', quote_token_liquidity_usd: '500000' }, relationships: r.poolAfter.relationships }; // synthetic second pool
  const net = netTrustedRemoved([r.event], at, r.mint), held = trustedHeld([r.poolAfter, deeper], r.mint)!;
  assert.ok(pulledPct(Number(r.event.attributes.volume_in_usd), held) > 99, 'the old maths');
  assert.ok(pulledPct(net, held) < 20, `${pulledPct(net, held)}`);
});

test('a huge claimed value does not decline when little real money left', () => {
  const v = evaluate(evidence({ liquidity: { P1: ok([liquidity('remove', 2_000, 60_000, 400_000_000)]) }, composition: ok([reserves('P1', 25_000, 400_000_000)]) }), NOW);
  const c = v.checks.find(c => c.id === 'liquidity_pull')!;
  assert.equal(c.status, 'pass');
  assert.equal(c.value, 7.4);
});

test('a removal with unreadable reserves is a review, never a pass', () => {
  const pulls = { P1: ok([liquidity('remove', 2_000, 60_000)]) };
  for (const composition of [undefined, ok([])]) {
    const two = evidence({ pools: ok([pool('P1', 50_000, 10), pool('P2', 40_000, 10)]), liquidity: pulls, composition });
    assert.equal(evaluate(two, NOW).checks.find(c => c.id === 'liquidity_pull')!.status, 'review');
  }
  assert.equal(trustedHeld([reserves('P1', 1)], MINT, ['P1', 'P2']), null);
});

test('an emptied pool is a known zero, a missing figure without that is unknown', () => {
  const row = (balance: string | null) => ({ ...reserves('P1', 1), attributes: { address: 'P1', quote_token_liquidity_usd: null, quote_token_balance: balance } });
  assert.equal(trustedHeld([row('0.0')], MINT), 0);
  assert.equal(trustedHeld([row('5.0')], MINT), null);
  assert.equal(trustedHeld([row(null)], MINT), null);
});

const check = (v: ReturnType<typeof evaluate>, id: string) => v.checks.find(c => c.id === id)!;

test('an inflated pool that looked deep by its total no longer passes, and is never "established"', () => {
  // $453M "reserve", $20 of SOL, 400 days old. Under the two-sided rule this was deep and established.
  const thin = { quote: ok({ inAmount: '100000000', outAmount: '40000000' }) }; // the live quote is bad too
  const v = evaluate(evidence({ pools: ok([pool('P1', 453_000_000, 400)]), composition: ok([reserves('P1', 20, 453_000_000)]), ...thin }), NOW);
  assert.equal(check(v, 'depth_floor').status, 'decline');
  assert.equal(check(v, 'trade_vs_depth').status, 'decline');
  assert.equal(v.established.is, false);
  assert.equal(v.verdict, 'DECLINE');
});

test('a balanced pool is judged as before, and unreadable reserves are a review', () => {
  const honest = evaluate(evidence({ pools: ok([pool('P1', 500_000, 400)]) }), NOW);
  assert.equal(honest.established.is, true);
  assert.equal(honest.established.depthUsd, 250_000);
  const blind = evaluate(evidence({ composition: fail() }), NOW);
  assert.equal(check(blind, 'depth_floor').status, 'review');
  assert.equal(blind.verdict, 'REVIEW');
});

test('RECORDED data: the major tokens still approve, as established, on their real-money depth', () => {
  const majors = JSON.parse(readFileSync(new URL('./fixtures/majors-recorded.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(majors), ['SOL', 'BONK', 'PYTH', 'WIF', 'JUP', 'JTO', 'RAY', 'USDC']);
  for (const [name, { recordedAt, evidence: e }] of Object.entries<any>(majors)) {
    const v = evaluate(e, Date.parse(recordedAt));
    assert.equal(v.verdict, 'APPROVE', `${name}: ${v.reasons.join()}`);
    assert.equal(v.established.is, true, name);
  }
});

test('a deep but young pool with an active mint authority is declined; depth alone never makes a token established', () => {
  const info = ok({ ...evidence().info.data, mint_authority: 'yes' });
  const judge = (ageDays: number) => evaluate(evidence({ info, pools: ok([pool('P1', 10_000_000, ageDays)]) }), NOW);
  for (const age of [2, 29, 30]) {
    const v = judge(age);
    assert.equal(v.established.depthUsd, 5_000_000);
    assert.equal(v.established.is, false, `${age} days`);
    assert.equal(check(v, 'mint_authority').status, 'decline', `${age} days`);
    assert.equal(v.verdict, 'DECLINE', `${age} days`);
  }
  const old = judge(31);
  assert.equal(old.established.is, true);
  assert.equal(old.verdict, 'REVIEW');
});

const bcat = JSON.parse(readFileSync(new URL('./fixtures/bcat-recorded.json', import.meta.url), 'utf8'));

test('RECORDED BfYb7sdw (before majors were counted): the WBTC pool cannot be valued, so depth is unknown and REVIEW; no drained_pool flag', async () => {
  const { FlagStore } = await import('../src/flags.ts');
  const now = Date.parse(bcat.recordedAt);
  // The deepest pool (about $32k) is paired with WBTC, which is not one of the money sides we count.
  const wbtc = bcat.evidence.pools.data.find((p: any) => p.attributes.address === 'D7CrHftnEq3JtXpjYy3LecWYaDp514vEEH7NUUnpxay9');
  assert.ok(Number(wbtc.attributes.reserve_in_usd) > 30_000);
  const v = evaluate(bcat.evidence, now);
  assert.equal(check(v, 'price_impact').status, 'pass');
  assert.equal(check(v, 'sell_route').status, 'pass');
  for (const id of ['depth_floor', 'trade_vs_depth']) assert.equal(check(v, id).status, 'review', id);
  assert.match(check(v, 'depth_floor').message, /could not be read/);
  assert.notEqual(v.verdict, 'DECLINE');
  assert.deepEqual(new FlagStore(null).record({ ...v, requestHash: 'x' }, now).map(f => f.type), []);
  // Unknown depth stays unknown even when the live quote is bad: REVIEW, never DECLINE.
  const bad = evaluate({ ...bcat.evidence, quote: { ...bcat.evidence.quote, data: { inAmount: '100000000', outAmount: '1' } } }, now);
  assert.equal(check(bad, 'depth_floor').status, 'review');
});

test('a trusted pool that cannot be read makes depth unknown, never a decline', () => {
  const pools = ok([pool('P1', 800, 10), pool('P2', 90_000, 10)]);
  const v = evaluate(evidence({ pools, composition: ok([reserves('P1', 400)]), quote: ok({ inAmount: '100000000', outAmount: '40000000' }) }), NOW);
  assert.equal(check(v, 'depth_floor').status, 'review');
  assert.match(check(v, 'depth_floor').message, /1 other trusted pool could not be read/);
  assert.equal(check(v, 'trade_vs_depth').status, 'review');
});

const majors = JSON.parse(readFileSync(new URL('./fixtures/bcat-majors-recorded.json', import.meta.url), 'utf8'));

test('RECORDED BfYb7sdw with major assets counted: the WBTC pool is valued at CoinGecko\'s coin price, never the pool\'s', () => {
  const now = Date.parse(majors.recordedAt), wbtc = '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh';
  const v = evaluate(majors.evidence, now);
  assert.equal(check(v, 'depth_floor').status, 'pass');
  assert.ok(majors.evidence.majorPrices.data[wbtc] > 1000);
  const depth = check(v, 'depth_floor').value as number;
  assert.ok(depth > 10_000 && depth < 40_000, String(depth));
  assert.notEqual(v.verdict, 'DECLINE');
  // The pool's own USD figures are ignored for a major asset: inflating them changes nothing.
  const inflated = structuredClone(majors.evidence);
  for (const row of inflated.composition.data) for (const k of ['base_token_liquidity_usd', 'quote_token_liquidity_usd']) if (row.attributes[k] !== null) row.attributes[k] = '999999999';
  const sameDepth = evaluate(inflated, now);
  // Other pools' SOL side still comes from the composition, so only compare the WBTC pool's own figure.
  assert.equal(realDepth(inflated.composition.data, majors.evidence.mint, majors.evidence.majorPrices.data).get('D7CrHftnEq3JtXpjYy3LecWYaDp514vEEH7NUUnpxay9'),
    realDepth(majors.evidence.composition.data, majors.evidence.mint, majors.evidence.majorPrices.data).get('D7CrHftnEq3JtXpjYy3LecWYaDp514vEEH7NUUnpxay9'));
  void sameDepth;
  // Without CoinGecko's price the pool cannot be valued: unknown, REVIEW, never DECLINE.
  const blind = evaluate({ ...majors.evidence, majorPrices: { ok: false, status: 500, data: { error: 'x' }, source: 'x', fetched_at: null } }, now);
  assert.notEqual(check(blind, 'depth_floor').status, 'decline');
});

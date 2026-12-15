import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate } from '../src/rules.ts';
import { NOW, evidence, established, fail, iso, ok, pool, liquidity, reserves } from './helpers.ts';

const run = (e = evidence()) => evaluate(e, NOW);
const statusOf = (v: ReturnType<typeof run>, id: string) => v.checks.find(c => c.id === id)?.status;
const info = (patch: object) => ok({ ...evidence().info.data, ...patch });

test('clean token is approved and every check is listed with a source', () => {
  const v = run();
  assert.equal(v.verdict, 'APPROVE', JSON.stringify(v.reasons));
  assert.deepEqual(v.checks.map(c => c.id).sort(), ['anomalous_trades', 'depth_floor', 'freeze_authority', 'holder_concentration', 'honeypot', 'liquidity_pull', 'market_price', 'market_quote', 'mint_authority', 'price_impact', 'quote_vs_market', 'sell_route', 'token_age', 'token_data', 'trade_vs_depth']);
  for (const c of v.checks) assert.ok(c.source && c.fetched_at, c.id);
});

for (const [name, key, value] of [
  ['token data', 'info', fail()], ['pools', 'pools', fail()], ['holders', 'holders', fail()],
  ['liquidity events', 'liquidity', { P1: fail() }], ['trades', 'trades', { P1: fail() }],
  ['full quote', 'quote', fail()], ['small quote', 'quoteSmall', fail()], ['sell quote', 'sellQuote', fail()],
] as const) {
  test(`fail closed: ${name} failing is never APPROVE`, () => {
    assert.equal(run(evidence({ [key]: value })).verdict, 'REVIEW');
    assert.notEqual(run(established({ [key]: value })).verdict, 'APPROVE');
  });
}

test('fail closed: unknown authority and missing market price give REVIEW', () => {
  assert.equal(run(evidence({ info: info({ mint_authority: null }) })).verdict, 'REVIEW');
  assert.equal(run(evidence({ coinPrice: undefined, trades: { P1: ok([]) } })).verdict, 'REVIEW');
});

test('active authority is declined', () => {
  assert.deepEqual(run(evidence({ info: info({ freeze_authority: 'SomeAuthority' }) })).reasons, ['freeze_authority']);
});

test('quote above market: DECLINE when the price is fresh, REVIEW when stale', () => {
  const quote = ok({ inAmount: '100000000', outAmount: '70000000' });
  const quoteSmall = ok({ inAmount: '1000000', outAmount: '700000' });
  assert.equal(statusOf(run(evidence({ quote, quoteSmall })), 'quote_vs_market'), 'decline');
  const trades = { P1: ok([]) };
  const v = run(evidence({ quote, quoteSmall, trades, coinPrice: ok({ synthetic: { usd: 1, last_updated_at: NOW / 1000 - 3600 } }) }));
  assert.equal(v.verdict, 'REVIEW');
  assert.match(v.checks.find(c => c.id === 'market_price')!.message, /market price stale/);
});

test("the agent's own quote is the one compared with the market", () => {
  assert.equal(statusOf(run(evidence({ agentOutAmount: '60000000' })), 'quote_vs_market'), 'decline');
});

test('price impact comes from two quotes, not the Jupiter field', () => {
  const quote = ok({ inAmount: '100000000', outAmount: '50000000', priceImpactPct: '0' });
  assert.equal(statusOf(run(evidence({ quote })), 'price_impact'), 'decline');
});

test('trade size against pool depth, and the absolute floor', () => {
  // When the live quotes also look bad, depth declines; when they look fine, CoinGecko's pool data is what is in doubt.
  const thin = { quote: ok({ inAmount: '100000000', outAmount: '40000000' }) };
  assert.equal(statusOf(run(evidence({ amountUsd: 2000 })), 'trade_vs_depth'), 'decline');
  assert.equal(statusOf(run(evidence({ pools: ok([pool('P1', 800, 10)]), ...thin })), 'depth_floor'), 'decline');
  assert.equal(statusOf(run(evidence({ amountUsd: 2000, quote: ok({ inAmount: '2000000000', outAmount: '1990000000' }) })), 'trade_vs_depth'), 'review');
  assert.equal(statusOf(run(evidence({ pools: ok([pool('P1', 800, 10)]) })), 'depth_floor'), 'review');
});

test('a huge pool against an untrusted token does not make a token established', () => {
  const v = run(evidence({ pools: ok([pool('FAKE', 1e9, 400, 'JunkToken1111111111111111111111111111111'), pool('P1', 50_000, 10)]) }));
  assert.equal(v.established.is, false);
  assert.equal(v.established.pool, 'P1');
});

test('recent liquidity removal is declined; an old one is ignored', () => {
  const ev = (ago: number) => ({ P1: ok([liquidity('remove', 20_000, ago)]) });
  assert.equal(statusOf(run(evidence({ liquidity: ev(5 * 60_000) })), 'liquidity_pull'), 'decline');
  assert.equal(statusOf(run(evidence({ liquidity: ev(3 * 3_600_000) })), 'liquidity_pull'), 'pass');
});

test('untracked liquidity events: stated for established tokens, REVIEW otherwise', () => {
  const liquidity = { P1: fail(400, 'Liquidity events are not tracked for this network or DEX.') };
  const v = run(established({ liquidity }));
  assert.equal(v.verdict, 'APPROVE');
  const c = v.checks.find(c => c.id === 'liquidity_pull')!;
  assert.equal(c.status, 'not_available');
  assert.match(c.message, /not available on pumpswap; covered by \$250,000 of SOL and stablecoins and at least 400 days/);
  assert.equal(run(evidence({ liquidity })).verdict, 'REVIEW');
});

test('holder concentration: informational when established, decline otherwise', () => {
  const holders = ok({ holders: [{ address: 'A', percentage: '80', label: null }] });
  const v = run(established({ holders }));
  assert.equal(v.verdict, 'APPROVE');
  assert.equal(statusOf(v, 'holder_concentration'), 'info');
  assert.deepEqual(run(evidence({ holders })).reasons, ['holder_concentration']);
});

test('no sell route is declined', () => {
  assert.deepEqual(run(evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') })).reasons, ['sell_route']);
});

test('the sell-back check reports the return on the small position', () => {
  assert.equal(run().checks.find(c => c.id === 'sell_route')!.value, 1);
});

test('brand-new token is REVIEW "too new to judge" and names what is missing', () => {
  const v = run(evidence({ pools: ok([pool('P1', 50_000, 0.2)]), holders: ok({ holders: [] }) }));
  assert.equal(v.verdict, 'REVIEW');
  assert.match(v.checks.find(c => c.id === 'token_age')!.message, /too new to judge.*holder_concentration/);
});

test('same evidence gives the same verdict', () => assert.deepEqual(run(), run()));

test('RECORDED data: the ORDILINK pull of 13 Dec 2026 is declined', () => {
  const { recordedAt, evidence: e } = JSON.parse(readFileSync(new URL('./fixtures/ordilink-recorded.json', import.meta.url), 'utf8'));
  const v = evaluate(e, Date.parse(recordedAt));
  assert.equal(v.verdict, 'DECLINE');
  assert.ok(v.reasons.includes('liquidity_pull'), v.reasons.join());
});


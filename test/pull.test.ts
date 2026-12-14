import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { netTrustedRemoved, pulledPct, trustedHeld } from '../src/pull.ts';
import { evaluate } from '../src/rules.ts';
import { MINT, NOW, evidence, liquidity, ok, pool, reserves } from './helpers.ts';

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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/rules.ts';
import { FlagStore } from '../src/flags.ts';
import { programAddress } from '../src/stakepool.ts';
import { unbase58 } from '../src/solana.ts';
import { NOW, established, evidence, fail, ok, pool } from './helpers.ts';

const active = { coingecko_coin_id: 'synthetic', decimals: 6, mint_authority: 'yes', freeze_authority: 'no', is_honeypot: 'unknown' };
const mintCheck = (e = evidence()) => evaluate(e, NOW).checks.find(c => c.id === 'mint_authority')!;
const flags = (e: ReturnType<typeof evidence>) => new FlagStore(null).record({ ...evaluate(e, NOW), requestHash: 'x' }, NOW);

test('REAL onchain values (13 Dec 2026): derived withdraw authority matches the mint authority', () => {
  const seeds = (pool: string) => [unbase58(pool), Buffer.from('withdraw')];
  const spl = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
  assert.equal(programAddress(seeds('pSPcvR8GmG9aKDUbn9nbKYjkxt9hxMS7kF1qqKJaPqJ'), spl), '2zeXA69dFoMLFLdzCfcff35aL7Y7uBZnjKBGWtESgVfS');
  assert.equal(programAddress(seeds('Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb'), spl), '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS');
});

test('authority held by a stake pool is informational and names the pool', () => {
  const e = evidence({ info: ok(active), stakePool: ok({ pool: 'SyntheticPool', programName: 'SPL Stake Pool', mintAuthority: true, freezeAuthority: false }) });
  assert.equal(mintCheck(e).status, 'info');
  assert.match(mintCheck(e).message, /SPL Stake Pool program for stake pool SyntheticPool/);
  assert.equal(evaluate(e, NOW).verdict, 'APPROVE');
});

test('established token with an active authority: REVIEW and no flag', () => {
  const e = established({ info: ok(active) });
  assert.equal(evaluate(e, NOW).verdict, 'REVIEW');
  assert.deepEqual(flags(e), []);
});

test('other token with an active authority: DECLINE and flagged', () => {
  const e = evidence({ info: ok(active) });
  assert.equal(evaluate(e, NOW).verdict, 'DECLINE');
  assert.equal(flags(e)[0].type, 'active_authority');
});

test('fail closed: unreadable chain or pools give REVIEW and no flag', () => {
  for (const patch of [{ stakePool: fail() }, { stakePool: undefined }, { pools: fail() }]) {
    const e = evidence({ info: ok(active), ...patch });
    assert.equal(mintCheck(e).status, 'review');
    assert.deepEqual(flags(e), []);
  }
});

test('sell route refusal states how many traders sold, in plain facts', () => {
  const p = pool('P1', 50_000, 10);
  Object.assign(p.attributes, { transactions: { h24: { sellers: 19, unique_traders: 2025 } } });
  const v = evaluate(evidence({ pools: ok([p]), sellQuote: fail(400, 'NO_ROUTES_FOUND') }), NOW);
  const message = v.checks.find(c => c.id === 'sell_route')!.message;
  assert.match(message, /19 of 2,025 traders in the main pool sold/);
  assert.doesNotMatch(message, /scam/i);
});

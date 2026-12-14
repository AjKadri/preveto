import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { candidates, decide } from '../src/agent.ts';
import { FlagStore } from '../src/flags.ts';
import { MINT, NOW, evidence, fail } from './helpers.ts';

const pair = generateKeyPairSync('ed25519');
const pub = createPublicKey(pair.privateKey);
const verdictFrom = (make: () => ReturnType<typeof evidence>) => createChecker(pair.privateKey, async () => make(), () => NOW, new FlagStore(null))({ mint: MINT, amountUsd: 100 });
const plan = { mint: MINT, amountUsd: 100, outAmount: '5000', cashUsd: 1000 };

test('the agent buys only on a fresh, signed APPROVE for exactly this trade', async () => {
  const approve = await verdictFrom(() => evidence());
  assert.equal(approve.verdict, 'APPROVE');
  assert.equal(decide(plan, approve, pub, NOW).action, 'paper_buy');
  const refused = [
    decide(plan, null, pub, NOW),
    decide(plan, { ...approve, amountUsd: 5 }, pub, NOW),
    decide(plan, approve, generateKeyPairSync('ed25519').publicKey, NOW),
    decide({ ...plan, amountUsd: 500 }, approve, pub, NOW),
    decide({ ...plan, mint: 'OtherMint' }, approve, pub, NOW),
    decide(plan, approve, pub, NOW + 120_000),
  ];
  for (const d of refused) assert.equal(d.action, 'refused', d.why.join());
  assert.equal(decide({ ...plan, outAmount: null }, approve, pub, NOW).action, 'skipped');
  assert.equal(decide({ ...plan, cashUsd: 50 }, approve, pub, NOW).action, 'skipped');
});

test('every refusal carries the reasons given', async () => {
  const declined = await verdictFrom(() => evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') }));
  const d = decide(plan, declined, pub, NOW);
  assert.equal(d.action, 'refused');
  assert.ok(d.why.some(w => /sell/i.test(w)), d.why.join());
});

test('candidates are taken from each list in turn, once each, never the quote tokens', () => {
  const sol = 'So11111111111111111111111111111111111111112';
  const pool = (base: string, quote = sol) => ({ attributes: { address: `pool-${base}`, name: base }, relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } } });
  const found = candidates([{ list: 'a', pools: [pool('A1'), pool(sol, 'A2'), pool('Seen')] }, { list: 'b', pools: [pool('B1'), pool('A1')] }], new Set(['Seen']));
  assert.deepEqual(found.map(c => c.mint), ['A1', 'B1', 'A2']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker, parseRequest, BadRequest } from '../src/check.ts';
import { FlagStore } from '../src/flags.ts';
import { evaluate } from '../src/rules.ts';
import { simulate } from '../src/simulate.ts';
import { staticKeys } from '../src/svm.ts';
import { handleRpc } from '../src/mcp.ts';
import { NOW, evidence, ok } from './helpers.ts';

// A real Jupiter swap ($100 USDC to JUP) and the real answers of Solana's simulator for it.
const swap = JSON.parse(readFileSync(new URL('./fixtures/jupiter-swap-recorded.json', import.meta.url), 'utf8'));
const recorded = async (method: string) => swap.rpc[method];
const status = (v: ReturnType<typeof evaluate>, id: string) => v.checks.find(c => c.id === id)?.status;
const withQuote = (extra = {}) => evidence({ mint: swap.mint, amountUsd: 100, quote: ok({ inAmount: '100000000', outAmount: swap.quoteOutAmount }), ...extra });

test('RECORDED real Jupiter swap: it delivers the token, matches the quote and spends one asset', async () => {
  assert.ok(staticKeys(swap.transaction).length > 3);
  const sim = await simulate(swap.transaction, swap.owner, recorded);
  assert.equal(sim.ok, true);
  assert.ok(BigInt(sim.tokens![swap.mint]) > 0n);
  assert.equal(sim.tokens![swap.inputMint], '-100000000');
  const v = evaluate(withQuote(), NOW, sim);
  for (const id of ['tx_simulation', 'tx_receives_token', 'tx_amount_vs_quote', 'tx_outflow']) assert.equal(status(v, id), 'pass', id);
});

test('a transaction that does not deliver the token being checked is declined', async () => {
  const sim = await simulate(swap.transaction, swap.owner, recorded);
  const v = evaluate(evidence({ mint: 'OtherMint1111111111111111111111111111111111', amountUsd: 100 }), NOW, sim);
  assert.equal(status(v, 'tx_receives_token'), 'decline');
  assert.equal(v.verdict, 'DECLINE');
});

test('an amount far worse than the quote is declined; a small difference is not', async () => {
  const sim = await simulate(swap.transaction, swap.owner, recorded);
  const received = Number(sim.tokens![swap.mint]);
  assert.equal(status(evaluate(withQuote({ agentOutAmount: String(Math.round(received * 1.25)) }), NOW, sim), 'tx_amount_vs_quote'), 'decline');
  assert.equal(status(evaluate(withQuote({ agentOutAmount: String(Math.round(received * 1.05)) }), NOW, sim), 'tx_amount_vs_quote'), 'pass');
});

test('anything leaving the wallet besides the input is declined', async () => {
  const sim = await simulate(swap.transaction, swap.owner, recorded);
  const drained = { ...sim, tokens: { ...sim.tokens, SomeOtherToken111111111111111111111111111111: '-5000000' } };
  assert.equal(status(evaluate(withQuote(), NOW, drained), 'tx_outflow'), 'decline');
  const sol = { ...sim, lamports: '-2000000000' }; // 2 SOL gone, with USDC as well
  assert.equal(status(evaluate(withQuote(), NOW, sol), 'tx_outflow'), 'decline');
  assert.equal(status(evaluate(withQuote(), NOW, { ...sim, lamports: '-2039280' }), 'tx_outflow'), 'pass'); // fees and rent
});

test('a simulation that fails or cannot run gives REVIEW, never APPROVE or a pass', async () => {
  const failing = await simulate(swap.transaction, swap.owner, async m => (m === 'simulateTransaction' ? { value: { err: { InstructionError: [2, 'Custom'] }, accounts: null } } : swap.rpc[m]));
  assert.equal(failing.ok, false);
  const v = evaluate(withQuote(), NOW, failing);
  assert.equal(status(v, 'tx_simulation'), 'review');
  assert.equal(v.verdict, 'REVIEW');
  const down = await simulate(swap.transaction, swap.owner, async () => { throw new Error('rpc down'); });
  assert.equal(evaluate(withQuote(), NOW, down).verdict, 'REVIEW');
  assert.equal((await simulate('not a transaction', swap.owner, recorded)).ok, false);
});

test('transaction and owner go together, are validated, and never become network flags', async () => {
  assert.throws(() => parseRequest({ mint: swap.mint, transaction: swap.transaction }), BadRequest);
  assert.throws(() => parseRequest({ mint: swap.mint, owner: swap.owner }), BadRequest);
  assert.throws(() => parseRequest({ mint: swap.mint, owner: 'x', transaction: swap.transaction }), BadRequest);
  assert.throws(() => parseRequest({ mint: swap.mint, owner: swap.owner, transaction: '!!!' }), BadRequest);
  const store = new FlagStore(null), key = generateKeyPairSync('ed25519').privateKey;
  const check = createChecker(key, async () => withQuote(), () => NOW, store, () => {}, undefined, () => {}, async (tx, owner) => simulate(tx, owner, recorded));
  const v = await check({ mint: swap.mint, amountUsd: 100, transaction: swap.transaction, owner: swap.owner });
  assert.equal(v.checks.filter(c => c.id.startsWith('tx_')).every(c => c.status === 'pass'), true);
  const bad = await createChecker(key, async () => evidence({ mint: swap.mint, quote: ok({ inAmount: '1', outAmount: '1' }) }), () => NOW, store, () => {}, undefined, () => {}, async () => ({ ok: true, tokens: {}, lamports: '0', fetched_at: new Date(NOW).toISOString() }))({ mint: swap.mint, transaction: swap.transaction, owner: swap.owner });
  assert.equal(bad.checks.find(c => c.id === 'tx_receives_token')!.status, 'decline');
  assert.deepEqual(store.events.filter(e => e.kind === 'flag').map(e => e.type).filter(t => /tx|receive/.test(t)), []);
});

test('the MCP tool accepts transaction and owner', async () => {
  const out: any = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, async () => { throw new Error('unused'); });
  const props = out.result.tools[0].inputSchema.properties;
  assert.ok(props.transaction && props.owner);
});

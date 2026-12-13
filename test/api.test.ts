import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { createApp } from '../src/server.ts';
import { signVerdict, verifyVerdict } from '../src/sign.ts';
import { NOW, evidence } from './helpers.ts';

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const key = generateKeyPairSync('ed25519').privateKey;
const gather = async () => evidence();

test('signatures verify, and any change or another key fails', async () => {
  const v = await createChecker(key, gather, () => NOW)({ mint: MINT });
  assert.ok(verifyVerdict(v, key));
  assert.ok(verifyVerdict(JSON.parse(JSON.stringify(v)), key), 'survives a JSON round trip');
  assert.ok(!verifyVerdict({ ...v, verdict: 'DECLINE' }, key));
  assert.ok(!verifyVerdict({ ...v, checks: v.checks.slice(1) }, key));
  const other = generateKeyPairSync('ed25519').privateKey;
  const { signature: _, ...body } = v;
  assert.ok(!verifyVerdict(signVerdict(body, other), key), 'signed by someone else');
});

test('idempotent inside the freshness window, rechecked after it', async () => {
  let calls = 0, now = NOW;
  const check = createChecker(key, async () => { calls++; return evidence(); }, () => now);
  const [a, b] = await Promise.all([check({ mint: MINT }), check({ mint: MINT, amountUsd: 100 })]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  now += 31_000;
  await check({ mint: MINT });
  assert.equal(calls, 2);
});

test('fail closed: a crash while gathering gives a signed REVIEW', async () => {
  const v = await createChecker(key, async () => { throw new Error('network down'); })({ mint: MINT });
  assert.equal(v.verdict, 'REVIEW');
  assert.ok(verifyVerdict(v, key));
});

test('HTTP and MCP: check, verify, bad input', async t => {
  const server = createApp(key, createChecker(key, gather, () => NOW)).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (path: string, body: unknown, headers = {}) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });

  const v: any = await (await post('/check', { mint: MINT })).json();
  assert.equal(v.verdict, 'APPROVE');
  assert.equal(v.attribution.url, 'https://www.coingecko.com/en/api');
  assert.equal((await (await post('/verify', v)).json() as any).valid, true);
  assert.equal((await post('/check', { mint: '../../etc' })).status, 400);
  assert.equal((await post('/check', { mint: MINT, amountUsd: -1 })).status, 400);

  const rpc = async (method: string, params?: object) => (await post('/mcp', { jsonrpc: '2.0', id: 1, method, params })).json() as Promise<any>;
  assert.ok((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.capabilities.tools);
  assert.equal((await rpc('tools/list')).result.tools[0].name, 'preveto_check_trade');
  const called = await rpc('tools/call', { name: 'preveto_check_trade', arguments: { mint: MINT } });
  assert.ok(verifyVerdict(called.result.structuredContent, key));
  assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await post('/mcp', {}, { origin: 'https://evil.example' })).status, 403);
});

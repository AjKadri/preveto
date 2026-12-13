import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { FlagStore } from '../src/flags.ts';
import { createLimiter } from '../src/limit.ts';
import { createApp } from '../src/server.ts';
import { createStats } from '../src/stats.ts';
import { MINT, NOW, evidence, fail } from './helpers.ts';

test('pages are served, nothing else on disk is, and stats count real checks', async t => {
  const key = generateKeyPairSync('ed25519').privateKey, stats = createStats(null);
  const check = createChecker(key, async () => evidence({ sellQuote: fail(400, 'NO_ROUTES_FOUND') }), () => NOW, new FlagStore(null), stats.record);
  const server = createApp(key, check, createLimiter(), stats).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  for (const path of ['/', '/app', '/app/feed', '/app/verify', '/styles.css', '/ui.js', '/landing.js', '/app.js']) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.ok(r.headers.get('content-security-policy'), path);
  }
  for (const path of ['/.env', '/src/server.ts', '/../package.json', '/%2e%2e/.env', '/data/verdict-key.pem']) assert.equal((await fetch(base + path)).status, 404, path);
  for (const page of ['/', '/app']) assert.match(await (await fetch(base + page)).text(), /Powered by CoinGecko API/);
  const post = () => fetch(`${base}/check`, { method: 'POST', body: JSON.stringify({ mint: MINT }) });
  await post(); await post();
  const s: any = await (await fetch(`${base}/api/stats`)).json();
  assert.equal(s.checks, 2);
  assert.equal(s.networkDeclines, 1);
  assert.ok(s.networkMedianMs < 300);
});

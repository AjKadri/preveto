import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createChecker } from '../src/check.ts';
import { FlagStore } from '../src/flags.ts';
import { createLimiter } from '../src/limit.ts';
import { createRenderer } from '../src/render.ts';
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
  for (const path of ['/', '/app', '/app/feed', '/app/verify', '/app/v/AbCdEf123456', '/docs', '/live.js', '/og.png', '/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/site.webmanifest', '/styles.css', '/ui.js', '/landing.js', '/app.js']) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.ok(r.headers.get('content-security-policy'), path);
  }
  for (const path of ['/.env', '/src/server.ts', '/../package.json', '/%2e%2e/.env', '/data/verdict-key.pem']) assert.equal((await fetch(base + path)).status, 404, path);
  for (const page of ['/', '/app']) assert.match(await (await fetch(base + page)).text(), /Powered by CoinGecko API/);
  for (const page of ['/', '/docs', '/app/verify']) {
    const text = await (await fetch(base + page)).text();
    assert.doesNotMatch(text, /127\.0\.0\.1|localhost|\{\{/, page);
    assert.match(text, /https:\/\/preveto\.ajkadri\.dev/, page);
  }
  assert.equal((await fetch(`${base}/mcp`)).status, 405);
  for (const page of ['/', '/app', '/app/feed', '/app/verify', '/app/v/AbCdEf123456', '/docs']) for (const icon of ['/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/site.webmanifest']) assert.ok((await (await fetch(base + page)).text()).includes(`href="${icon}"`), `${page} ${icon}`);
  for (const page of ['/', '/app', '/app/feed', '/app/verify', '/docs']) assert.doesNotMatch(await (await fetch(base + page)).text(), /\{\{/, page);
  const post = () => fetch(`${base}/check`, { method: 'POST', body: JSON.stringify({ mint: MINT }) });
  const first: any = await (await post()).json();
  await post();
  const kept: any = await (await fetch(`${base}/api/verdicts/${first.id}`)).json();
  assert.equal(kept.signatureValid, true);
  assert.deepEqual(kept.verdict, first);
  assert.equal(kept.records[0].type, 'cannot_sell');
  assert.equal((await fetch(`${base}/api/verdicts/nothinghere123`)).status, 404);
  const s: any = await (await fetch(`${base}/api/stats`)).json();
  assert.equal(s.checks, 2);
  assert.equal(s.networkDeclines, 1);
  assert.ok(s.networkMedianMs < 300);
});

test('pages carry real figures before any script runs, escaped and cached briefly', async () => {
  const store = new FlagStore(null);
  store.raise({ mint: MINT, type: 'liquidity_pulled', detectedBy: 'scanner', young: false, trustedUsd: 1234, checks: [{ id: 'liquidity_pull', status: 'decline', message: '$1,234 <b>pulled</b> {{latest}}', value: 50, threshold: 20, source: 'x', fetched_at: null }] }, NOW);
  let now = NOW + 60_000;
  const render = createRenderer(() => store.events, () => ({ checks: 3, since: new Date(NOW).toISOString(), networkMedianMs: null }), () => now);
  const page = render('/', new URLSearchParams());
  assert.equal(page.s_pulls, '1');
  assert.equal(page.s_value, '$1,234');
  assert.equal(page.s_checks, '3');
  assert.match(page.latest, /&lt;b&gt;pulled&lt;\/b&gt;/);
  assert.match(page.feed, /Liquidity pulled/);
  store.raise({ mint: MINT, type: 'cannot_sell', detectedBy: 'check', young: false, checks: [] }, NOW);
  assert.equal(render('/', new URLSearchParams()).s_pulls, '1');
  assert.doesNotMatch(render('/app/feed', new URLSearchParams('status=cleared&type=nonsense')).feed, /Liquidity pulled/);
  assert.equal(render('/app/feed', new URLSearchParams()).hidden_feed, '');
  now += 31_000;
  assert.match(render('/', new URLSearchParams()).feed, /Cannot sell back/);
});

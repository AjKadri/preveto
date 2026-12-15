// Acceptance: real tokens through the real HTTP API. Expected verdicts are fixed here before running.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createApp } from '../src/server.ts';
import { createChecker } from '../src/check.ts';
import { loadKey } from '../src/sign.ts';
import { SOL, USDC } from '../src/config.ts';
import { coingecko } from '../src/upstream.ts';

const majors = {
  SOL, BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
};
const bad: { name: string; mint: string; why: string; reason?: string }[] = JSON.parse(readFileSync('test/fixtures/acceptance-bad.json', 'utf8'));
const fresh = await coingecko('/onchain/networks/solana/new_pools?page=1', b => b?.data);
const newest = [...new Set<string>(fresh.data.map((p: any) => p.relationships.base_token.data.id.replace('solana_', '')))].filter(m => m !== SOL && m !== USDC).slice(0, 2);

const cases = [
  ...Object.entries(majors).map(([name, mint]) => ({ name, mint, expect: ['APPROVE'], why: 'major token' })),
  ...bad.map(b => ({ ...b, expect: ['DECLINE'] })),
  ...newest.map((mint, i) => ({ name: `newest #${i + 1}`, mint, expect: ['REVIEW', 'DECLINE'], why: 'pool minutes old' })),
];

// Its own in-memory network, so earlier runs cannot answer for this one.
const key = loadKey();
const server = createApp(key, createChecker(key)).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const post = async (path: string, body: unknown) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>;

const out = [];
for (const c of [...cases, { name: 'USDC', mint: USDC, expect: ['APPROVE'], why: 'issuer-verified' }, { name: 'PSOL', mint: 'pSo1f9nQXWgXibFtKf7NWYxb5enAM4qfP6UJSiXRQfL', expect: ['APPROVE'], why: 'liquid staking token' }, { name: 'JitoSOL', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', expect: ['APPROVE'], why: 'liquid staking token' }]) {
  const t = performance.now();
  const v = await post('/check', { mint: c.mint });
  const ms = Math.round(performance.now() - t);
  const { valid } = await post('/verify', v);
  const shown = v.checks.filter((x: any) => x.status !== 'pass' && x.id !== 'anomalous_trades');
  out.push({ ...c, verdict: v.verdict, ok: c.expect.includes(v.verdict) && (!(c as { reason?: string }).reason || v.reasons.includes((c as { reason?: string }).reason)), ms, signatureValid: valid, response: v });
  console.log(`${!c.expect.length ? 'INFO' : out.at(-1)!.ok ? 'OK  ' : 'MISS'} ${c.name.padEnd(20)} ${v.verdict.padEnd(7)} ${String(ms).padStart(5)}ms sig=${valid}`);
  for (const x of shown) console.log(`       ${x.status}: ${x.id}: ${x.message}`);
  if (!out.at(-1)!.ok && (c as { note?: string }).note) console.log(`       note: ${(c as { note?: string }).note}`);
  await new Promise(r => setTimeout(r, 1500));
}
server.close();
const scored = out.filter(o => o.expect.length);
const times = out.map(o => o.ms).sort((a, b) => a - b);
console.log(`\n${scored.filter(o => o.ok).length}/${scored.length} as expected; signatures valid ${out.filter(o => o.signatureValid).length}/${out.length}; median ${times[times.length >> 1]}ms, worst ${times.at(-1)}ms`);
mkdirSync('data', { recursive: true });
writeFileSync('data/acceptance.json', JSON.stringify({ ranAt: new Date().toISOString(), out }, null, 1));

// Spot check: what do the pools behind scanner flags hold now?
import { readFileSync } from 'node:fs';
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const flags = readFileSync('data/flags.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter(e => e.kind === 'flag' && e.detectedBy === 'scanner');
const rows = [];
for (const f of flags) {
  await new Promise(r => setTimeout(r, 250));
  const pool = f.checks[0].message.split('from pool ')[1];
  const b = await (await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${pool}`, { headers: H })).json();
  const removed = Number(f.checks[0].message.match(/^\$([\d,]+)/)[1].replace(/,/g, ''));
  rows.push({ removed, pct: f.checks[0].value, now: b.data ? Math.round(b.data.attributes.reserve_in_usd) : 'gone', mint: f.mint });
}
const gone = rows.filter(r => r.now === 'gone' || r.now < 1000).length;
console.log('scanner flags', rows.length, '| pool now under $1,000:', gone, '| distinct tokens', new Set(rows.map(r => r.mint)).size, '| total removed $', rows.reduce((s, r) => s + r.removed, 0).toLocaleString('en-US'));
console.log('not drained:', JSON.stringify(rows.filter(r => !(r.now === 'gone' || r.now < 1000)).map(({ mint, ...r }) => r)));

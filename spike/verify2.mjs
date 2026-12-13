// Pull evidence, anomalous-trade share, survivors with real liquidity, and well-known tokens.
import { readFileSync, writeFileSync } from 'node:fs';
const s = JSON.parse(readFileSync('data/scan.json'));
const raw = m => JSON.parse(readFileSync(`data/raw_${m}.json`));
let anyRemove = 0, drained = 0, anom = [], deep = [];
for (const r of s.rows) {
  const x = raw(r.mint).r;
  const res = Number(x.pools.body?.data?.find(p => p.attributes.address === r.pool)?.attributes.reserve_in_usd);
  const ev = x.liquidity?.body?.data;
  if (r.cohort === 'active_24h' && res < 1000) { drained++; if (ev?.some(e => e.attributes.kind === 'remove')) anyRemove++; }
  const t = x.trades?.body?.data; if (t?.length >= 20) anom.push(100 * t.filter(e => e.attributes.is_anomalous).length / t.length);
  if (res >= 10000) deep.push(r);
  if (r.decline.some(d => d.code === 'liquidity_pulled')) console.log('PULL', r.name, r.mint, r.pool, 'reserve', res, JSON.stringify(r.decline.map(d => [d.code, d.value])), ev.filter(e => e.attributes.kind === 'remove').slice(0, 2).map(e => [e.attributes.block_timestamp, e.attributes.volume_in_usd, e.attributes.tx_hash]));
}
anom.sort((a, b) => a - b);
console.log('active_24h drained (<$1k):', drained, 'of which show a remove event:', anyRemove);
console.log('anomalous share: n', anom.length, 'max', anom.at(-1), 'p90', anom[anom.length * .9 | 0]);
console.log('reserve>=10k:', deep.length, deep.reduce((m, r) => ((m[`${r.cohort}:${r.verdict}`] = (m[`${r.cohort}:${r.verdict}`] || 0) + 1), m), {}), deep.map(r => `${r.name}:${r.verdict}:${[...r.decline, ...r.review].map(d => d.code)}`));
console.log('examples');
for (const code of ['low_liquidity', 'price_impact', 'quote_above_market', 'holder_concentration', 'mint_authority_active']) {
  const r = s.rows.find(r => r.cohort === 'active_24h' && r.decline.some(d => d.code === code));
  if (r) console.log(code, r.name, r.mint, r.pool, r.decline.find(d => d.code === code).value);
}

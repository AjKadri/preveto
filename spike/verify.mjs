// Sanity checks on the scan output.
import { readFileSync } from 'node:fs';
const s = JSON.parse(readFileSync('data/scan.json'));
const raw = m => JSON.parse(readFileSync(`data/raw_${m}.json`));
const q = a => { const v = a.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y); return v.length ? { n: v.length, p10: v[v.length * .1 | 0], p50: v[v.length * .5 | 0], p90: v[v.length * .9 | 0] } : null; };
for (const c of ['newest', 'active_24h']) {
  const rows = s.rows.filter(r => r.cohort === c);
  const info = rows.map(r => { const x = raw(r.mint).r; const m = x.pools.body?.data?.find(p => p.attributes.address === r.pool); return { r, x, m, res: Number(m?.attributes.reserve_in_usd ?? NaN), inList: !!m }; });
  const val = code => rows.flatMap(r => r.decline.filter(d => d.code === code).map(d => d.value));
  console.log('\n==', c, 'scanned pool found in token pool list:', info.filter(i => i.inList).length);
  console.log('reserve', q(info.map(i => i.res)), 'impact%', q(val('price_impact')), 'overpay%', q(val('quote_above_market')));
  const dex = {}; rows.forEach(r => dex[r.dex] = (dex[r.dex] || 0) + 1); console.log('dex', dex);
  console.log('holders status', info.reduce((m, i) => { const k = `${i.x.holders.status}:${i.x.holders.body?.data?.attributes?.holders?.length ?? 'none'}`; m[k] = (m[k] || 0) + 1; return m; }, {}));
  console.log('decline combos without low_liquidity', rows.filter(r => r.verdict === 'DECLINE' && !r.decline.some(d => d.code === 'low_liquidity')).map(r => `${r.name} ${r.dex} ` + r.decline.map(d => `${d.code}=${d.value}`).join(',')));
  console.log('APPROVE', rows.filter(r => r.verdict === 'APPROVE').map(r => r.name));
}
// Is priceImpactPct a fraction? Compare the $100 rate with a $1 rate, and show market price next to it.
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const pick = s.rows.filter(r => r.decline.some(d => d.code === 'quote_above_market')).filter((_, i) => i % 9 === 0).slice(0, 8);
for (const r of pick) {
  const get = async a => (await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=${r.mint}&amount=${a}&slippageBps=100`)).json();
  const [a, b] = [await get(1e6), await get(1e8)];
  const x = raw(r.mint).r; const dec = x.pools.body.included?.find(t => t.attributes.address === r.mint)?.attributes.decimals;
  console.log(r.name, r.dex, { market: x.price.body.data.attributes.token_prices[r.mint], reserveMain: x.pools.body.data.find(p => p.attributes.address === r.pool)?.attributes.reserve_in_usd, totalReserve: x.price.body.data.attributes.total_reserve_in_usd, px1: a.outAmount && 1 / (a.outAmount / 10 ** dec), px100: b.outAmount && 100 / (b.outAmount / 10 ** dec), pi100: b.priceImpactPct, route: b.routePlan?.map(h => h.swapInfo.label).join('>') });
  await new Promise(z => setTimeout(z, 300));
}

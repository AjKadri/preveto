// Which Solana DEXes return liquidity events?
import { readFileSync } from 'node:fs';
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const CG = 'https://pro-api.coingecko.com/api/v3/onchain';
const get = async p => { await new Promise(r => setTimeout(r, 200)); const r = await fetch(CG + p, { headers: H }); return { status: r.status, body: await r.json() }; };
for (const f of ['info', 'holders', 'pool']) console.log(f, readFileSync(`data/sample_${f}.json`, 'utf8').replace(/\s+/g, ' ').replace(/"(description|image[_a-z]*|websites)": ?("[^"]*"|\{[^}]*\}|\[[^\]]*\]),?/g, '').slice(0, 1100));
const byDex = new Map();
const urls = [1, 2, 3, 4, 5].flatMap(p => [`/pools/megafilter?networks=solana&sort=h24_tx_count_desc&page=${p}`, `/pools/megafilter?networks=solana&pool_created_hour_max=24&sort=h24_volume_usd_desc&page=${p}`, `/networks/solana/new_pools?page=${p}`]);
for (const u of urls) for (const x of (await get(u)).body.data || []) {
  const d = x.relationships.dex.data.id; if (!byDex.has(d)) byDex.set(d, []); byDex.get(d).push(x.attributes.address);
}
for (const [dex, pools] of byDex) {
  const out = [];
  for (const a of pools.slice(0, 2)) { const r = await get(`/networks/solana/pools/${a}/liquidity_events`); out.push(r.status === 200 ? `200(${r.body.data.length})` : `${r.status}:${r.body.status?.error_message}`); }
  console.log(dex, pools.length, out.join(' | '));
}

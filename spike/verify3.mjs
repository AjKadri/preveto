import { readFileSync } from 'node:fs';
const s = JSON.parse(readFileSync('data/scan.json'));
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async u => (await fetch(u, { headers: H })).json();
const why = { removedOver60minBefore: 0, addsOffsetInWindow: 0, other: 0 }, ages = [];
for (const r of s.rows.filter(r => r.cohort === 'active_24h')) {
  const c = JSON.parse(readFileSync(`data/raw_${r.mint}.json`)).r;
  const res = Number(c.pools.body?.data?.find(p => p.attributes.address === r.pool)?.attributes.reserve_in_usd);
  if (!(res < 1000)) continue;
  const at = Date.parse(c.liquidity.fetched_at);
  const rem = c.liquidity.body.data.filter(e => e.attributes.kind === 'remove');
  const big = rem.sort((a, b) => b.attributes.volume_in_usd - a.attributes.volume_in_usd)[0];
  const age = (at - Date.parse(big.attributes.block_timestamp)) / 60000; ages.push(age);
  if (age > 60) why.removedOver60minBefore++;
  else if (c.liquidity.body.data.some(e => e.attributes.kind === 'add' && at - Date.parse(e.attributes.block_timestamp) < 3600000)) why.addsOffsetInWindow++;
  else { why.other++; if (why.other <= 3) console.log('other', r.name, 'reserve', res, 'removedUsd', Number(big.attributes.volume_in_usd).toFixed(0), 'ageMin', age.toFixed(0), r.pool); }
}
ages.sort((a, b) => a - b);
console.log(why, 'age of largest removal (min): median', ages[ages.length / 2 | 0]?.toFixed(0), 'min', ages[0]?.toFixed(0), 'max', ages.at(-1)?.toFixed(0));
const o = s.rows.find(r => r.name.startsWith('ORDILINK') && r.decline.some(d => d.code === 'liquidity_pulled'));
console.log('ORDILINK reserve now', (await get(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${o.pool}`)).data.attributes.reserve_in_usd);

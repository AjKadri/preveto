import { readFileSync } from 'node:fs';
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async p => { await new Promise(r => setTimeout(r, 200)); const r = await fetch('https://pro-api.coingecko.com/api/v3/onchain' + p, { headers: H }); return r.json(); };
const SOL = 'So11111111111111111111111111111111111111112', JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
for (const [n, m, pool] of [['SOL', SOL], ['JUP', JUP]]) {
  for (let i = 0; i < 2; i++) {
    const a = (await get(`/simple/networks/solana/token_price/${m}?include_inactive_source=true`)).data.attributes;
    const b = (await get(`/simple/networks/solana/token_price/${m}`)).data.attributes;
    console.log(n, 'simple', a.token_prices[m], 'age', Math.round(Date.now() / 1000 - a.last_trade_timestamp[m]), '| default', b.token_prices[m]);
  }
  const pools = (await get(`/networks/solana/tokens/${m}/pools`)).data;
  for (const p of pools.filter(p => / \/ (SOL|USDC|USDT|JitoSOL)/.test(p.attributes.name)).sort((x, y) => y.attributes.reserve_in_usd - x.attributes.reserve_in_usd).slice(0, 2)) {
    const t = (await get(`/networks/solana/pools/${p.attributes.address}/trades`)).data;
    const last = t.reduce((mx, e) => Math.max(mx, Date.parse(e.attributes.block_timestamp)), 0);
    console.log('  pool', p.attributes.name, 'token_price_usd', p.attributes.token_price_usd, 'newest trade age s', Math.round((Date.now() - last) / 1000));
  }
}
const scan = JSON.parse(readFileSync('data/scan.json'));
const hp = {}; for (const r of scan.rows) { const v = String(JSON.parse(readFileSync(`data/raw_${r.mint}.json`)).r.info.body?.data?.attributes?.is_honeypot); hp[v] = (hp[v] || 0) + 1; } console.log('is_honeypot values across 200', hp);

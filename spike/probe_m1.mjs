const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async p => { await new Promise(r => setTimeout(r, 200)); const r = await fetch('https://pro-api.coingecko.com/api/v3/onchain' + p, { headers: H }); return { status: r.status, body: await r.json(), h: r.headers }; };
const M = { SOL: 'So11111111111111111111111111111111111111112', BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
  ORDILINK: '3V3q3AD7fdyTtW9eTuDKyWqcqKv3SX23e5aNt1WiS98D' };
for (const [n, m] of Object.entries(M)) {
  const r = await get(`/networks/solana/tokens/${m}/pools?include=base_token`);
  const top = (r.body.data || []).map(p => ({ dex: p.relationships.dex.data.id, name: p.attributes.name, reserve: Math.round(p.attributes.reserve_in_usd), created: p.attributes.pool_created_at?.slice(0, 10) })).sort((a, b) => b.reserve - a.reserve).slice(0, 4);
  console.log(n, r.status, JSON.stringify(top));
}
const p = await get(`/simple/networks/solana/token_price/${M.BONK},${M.ORDILINK}?include_total_reserve_in_usd=true&include_24hr_vol=true&include_inactive_source=true`);
console.log('price', JSON.stringify(p.body));
console.log('cache headers', p.h.get('cache-control'), p.h.get('age'), p.h.get('date'), p.h.get('expires'));
for (const n of ['FRONTIER']) {}

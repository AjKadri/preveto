import { readFileSync } from 'node:fs';
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async p => { await new Promise(r => setTimeout(r, 200)); const r = await fetch('https://pro-api.coingecko.com/api/v3/onchain' + p, { headers: H }); return { status: r.status, body: await r.json() }; };
const Q = new Set(['So11111111111111111111111111111111111111112','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v','Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB','J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn']);
const M = { SOL: 'So11111111111111111111111111111111111111112', BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R' };
const id = x => x.data.id.replace('solana_', '');
for (const [n, m] of Object.entries(M)) {
  const all = [];
  for (const page of [1, 2]) all.push(...((await get(`/networks/solana/tokens/${m}/pools?page=${page}`)).body.data || []));
  const t = all.map(p => { const b = id(p.relationships.base_token), q = id(p.relationships.quote_token); return { p, other: b === m ? q : b }; }).filter(x => Q.has(x.other) && x.other !== m).sort((a, b) => b.p.attributes.reserve_in_usd - a.p.attributes.reserve_in_usd)[0];
  console.log(n, t && [t.p.relationships.dex.data.id, t.p.attributes.name, Math.round(t.p.attributes.reserve_in_usd), t.p.attributes.pool_created_at]);
}
for (const inc of ['', '&include_inactive_source=true']) {
  const r = await get(`/simple/networks/solana/token_price/${Object.values(M).join(',')}?include_24hr_vol=true${inc}`);
  const now = Date.now() / 1000; console.log('price age s', inc || 'default', Object.fromEntries(Object.entries(r.body.data.attributes.last_trade_timestamp || {}).map(([k, v]) => [Object.keys(M).find(n => M[n] === k), Math.round(now - v)])));
}
const scan = JSON.parse(readFileSync('data/scan.json'));
for (const [n, m, pool] of [['ORDILINK', '3V3q3AD7fdyTtW9eTuDKyWqcqKv3SX23e5aNt1WiS98D', 'JjrgcvDJffz45qBN7vqgMZukkstqzzNDh6XsS7NP9Yu'], ['USQR', scan.rows.find(r => r.name.startsWith('USQR')).mint, 'G2Daf4giALtJ4UgEiimJXTNe29wekb9sZNkLcuuEeTxM']]) {
  console.log(n, m);
  for (const p of [`/networks/solana/tokens/${m}/pools`, `/networks/solana/tokens/${m}/pools?include_inactive_source=true`, `/networks/solana/pools/${pool}`, `/networks/solana/tokens/${m}/info`, `/simple/networks/solana/token_price/${m}?include_inactive_source=true`, `/networks/solana/pools/${pool}/liquidity_events`, `/networks/solana/pools/${pool}/trades`, `/networks/solana/tokens/${m}/top_holders`]) {
    const r = await get(p); const d = r.body.data;
    console.log('  ', p.replace(m, 'MINT').replace(pool, 'POOL'), r.status, Array.isArray(d) ? `rows=${d.length}` : JSON.stringify(d?.attributes?.reserve_in_usd ?? d?.attributes?.token_prices ?? d?.attributes?.mint_authority ?? d?.attributes?.holders?.length ?? r.body.status?.error_message));
  }
  const q = await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&outputMint=${m}&amount=100000000`); console.log('   jupiter', q.status, (await q.text()).slice(0, 150));
}

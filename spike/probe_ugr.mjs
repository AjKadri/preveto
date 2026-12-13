const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const cg = async p => (await (await fetch('https://pro-api.coingecko.com/api/v3/onchain' + p, { headers: H })).json()).data;
const m = '6VWFSyAPdsD2hMEiUQoQbmiR95r5QFakk3Fo6W4ojLh';
const pool = (await cg(`/networks/solana/tokens/${m}/pools`))[0];
const t = await cg(`/networks/solana/pools/${pool.attributes.address}/trades?include_anomalous=true&per_page=100`);
console.log('pool price', pool.attributes.base_token_price_usd, pool.attributes.name, 'simple', (await cg(`/simple/networks/solana/token_price/${m}?include_inactive_source=true`)).attributes);
console.log('anomalous', t.filter(x => x.attributes.is_anomalous).length, 'of', t.length);
for (const x of t.slice(0, 4)) { const a = x.attributes; console.log(a.block_timestamp, a.kind, a.volume_in_usd, 'from', a.price_from_in_usd, 'to', a.price_to_in_usd); }
for (const usd of [1, 100]) { const q = await (await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&outputMint=${m}&amount=${usd * 1e6}`)).json(); console.log('$' + usd, q.outAmount, 'per token', usd / (q.outAmount / 1e6)); }

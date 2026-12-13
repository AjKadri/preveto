const U = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', S = 'So11111111111111111111111111111111111111112';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = async (i, o, a) => { await sleep(300); const r = await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=${i}&outputMint=${o}&amount=${a}&slippageBps=100`); const b = await r.json(); return r.ok ? { out: b.outAmount, route: b.routePlan.map(h => h.swapInfo.label).join('>') } : { err: b.errorCode || r.status }; };
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const cg = async p => (await (await fetch('https://pro-api.coingecko.com/api/v3/onchain/networks/solana' + p, { headers: H })).json()).data;
for (const m of ['6VWFSyAPdsD2hMEiUQoQbmiR95r5QFakk3Fo6W4ojLh', 'S6ov52Gb7hDaHhQbjMKbt59kfHqJDDRyPc8AJxAWDa9', 'pSo1f9nQXWgXibFtKf7NWYxb5enAM4qfP6UJSiXRQfL', 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn']) {
  const info = (await cg(`/tokens/${m}/info`)).attributes;
  const pool = (await cg(`/tokens/${m}/pools`))[0];
  console.log(info.symbol, info.name, 'mintAuth', info.mint_authority, 'freeze', info.freeze_authority, '| pool', pool.attributes.name, pool.relationships.dex.data.id, Math.round(pool.attributes.reserve_in_usd), pool.attributes.transactions.h24);
  for (const usd of [1, 100]) {
    const buy = await q(U, m, usd * 1e6);
    console.log('  $' + usd, 'buy', buy.err ?? buy.route, '| sell back', buy.out ? await q(m, U, buy.out) : '-');
  }
}

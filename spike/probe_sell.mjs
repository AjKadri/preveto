// Is "no sell route" real? Buy quote, then sell back to USDC and to SOL, on fresh pools.
const U = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', S = 'So11111111111111111111111111111111111111112';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = async (i, o, a) => { await sleep(250); const r = await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=${i}&outputMint=${o}&amount=${a}&slippageBps=100`); const b = await r.json(); return r.ok ? { out: b.outAmount, route: b.routePlan.map(h => h.swapInfo.label).join('>') } : { err: b.errorCode || r.status }; };
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const pools = (await (await fetch('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/new_pools?page=1', { headers: H })).json()).data;
const mints = [...new Set(pools.map(p => p.relationships.base_token.data.id.replace('solana_', '')))].filter(m => m !== S && m !== U).slice(0, 6);
for (const m of mints) {
  const buy = await q(U, m, 100e6);
  if (!buy.out) { console.log(m.slice(0, 6), 'no buy', buy.err); continue; }
  const toUsdc = await q(m, U, buy.out), toSol = await q(m, S, buy.out), small = await q(m, U, String(BigInt(buy.out) / 100n));
  console.log(m.slice(0, 6), buy.route, '| USDC', toUsdc.err ?? (toUsdc.out / 1e6).toFixed(1), '| SOL', toSol.err ?? 'ok ' + toSol.route, '| 1% to USDC', small.err ?? 'ok');
}

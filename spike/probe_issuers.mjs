const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async p => { await new Promise(r => setTimeout(r, 300)); return (await fetch('https://pro-api.coingecko.com/api/v3' + p, { headers: H })).json(); };
for (const i of await get('/rwas/issuers/list')) {
  const d = await get(`/rwas/issuers/${i.id}`);
  const sol = (d.tokens || []).filter(t => t.platforms?.solana);
  if (sol.length) console.log(i.id, '|', i.name, '|', sol.length, '|', sol.slice(0, 3).map(t => `${t.symbol}=${t.platforms.solana}`).join(' '));
}

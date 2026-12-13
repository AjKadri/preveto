const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const get = async p => { await new Promise(r => setTimeout(r, 300)); const r = await fetch('https://pro-api.coingecko.com/api/v3' + p, { headers: H }); return { s: r.status, b: await r.json() }; };
const l = await get('/rwas/issuers/list'); console.log('issuers', l.s, JSON.stringify(l.b).slice(0, 1500));
const first = (l.b.data ?? l.b)?.[0]?.id; const one = await get(`/rwas/issuers/${first}`); console.log('issuer', first, one.s, JSON.stringify(one.b).slice(0, 2500));
const list = await get('/rwas/list'); console.log('rwas', list.s, JSON.stringify(list.b).slice(0, 400), 'count', (list.b.data ?? list.b)?.length);
const id = (list.b.data ?? list.b)?.[0]?.id; const d = await get(`/rwas/${id}`); console.log('rwa', id, d.s, JSON.stringify(d.b).slice(0, 2500));

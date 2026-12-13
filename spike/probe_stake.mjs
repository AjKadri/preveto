// Read-only: who controls these mint authorities, and can we find the stake pool behind each?
const RPC = 'https://api.mainnet-beta.solana.com';
const rpc = async (method, params) => { await new Promise(r => setTimeout(r, 600)); const r = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json(); return r.error ? { error: r.error.message } : r.result; };
const M = { PSOL: 'pSo1f9nQXWgXibFtKf7NWYxb5enAM4qfP6UJSiXRQfL', JitoSOL: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', mSOL: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', INF: '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', bSOL: 'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1' };
const PROGRAMS = ['SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy', 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY', 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn'];
for (const [n, m] of Object.entries(M)) {
  const info = (await rpc('getAccountInfo', [m, { encoding: 'jsonParsed' }])).value;
  const auth = info.data.parsed.info.mintAuthority;
  const a = (await rpc('getAccountInfo', [auth, { encoding: 'base64' }])).value;
  console.log(n, 'mintAuthority', auth, 'freeze', info.data.parsed.info.freezeAuthority, 'authority account owner', a?.owner ?? 'none');
  for (const p of PROGRAMS) {
    const r = await rpc('getProgramAccounts', [p, { encoding: 'base64', dataSlice: { offset: 0, length: 1 }, filters: [{ memcmp: { offset: 162, bytes: m } }] }]);
    if (r.error) console.log('  ', p.slice(0, 6), 'error', r.error); else if (r.length) console.log('  pool', r[0].pubkey, 'program', p);
  }
}

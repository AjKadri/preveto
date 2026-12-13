// M0 risk spike. Usage: node --env-file=.env spike/spike.mjs [endpoints|latency|scan|majors|all]
import { mkdirSync, writeFileSync } from 'node:fs';
const KEY = process.env.COINGECKO_API_KEY;
if (!KEY || KEY === 'replace_me') { console.error('COINGECKO_API_KEY missing in .env'); process.exit(1); }
const CG = 'https://pro-api.coingecko.com/api/v3/onchain';
const JUP = 'https://api.jup.ag/swap/v1/quote';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL = 'So11111111111111111111111111111111111111112';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const QUOTE_MINTS = new Set([SOL, USDC, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
// Draft thresholds
export const T = { tradeUsd: 100, minReserveUsd: 10000, maxImpactPct: 5, maxOverpayPct: 10,
  maxTop10Pct: 50, pullWindowMin: 60, maxPullPct: 20, maxAnomalousPct: 5 };
mkdirSync('data', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let cgCalls = 0, cg429 = 0, jup429 = 0;
const gate = gapMs => { let next = 0; return async () => { const now = Date.now(); const at = Math.max(now, next); next = at + gapMs; if (at > now) await sleep(at - now); }; };
const cgGate = gate(140), jupGate = gate(150); // ~430/min CoinGecko, ~6.6/s Jupiter

async function get(url, headers, wait, on429, throttle) {
  for (let i = 0; ; i++) {
    if (throttle) await wait();
    const t = performance.now();
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      const body = await r.json().catch(() => null);
      if (r.status === 429 && i < 4) { on429(); await sleep(2000 * 2 ** i); continue; }
      return { ok: r.ok, status: r.status, body, ms: performance.now() - t, url, fetched_at: new Date().toISOString() };
    } catch (e) { return { ok: false, status: 0, body: { error: e.message }, ms: performance.now() - t, url, fetched_at: new Date().toISOString() }; }
  }
}
const cg = (path, throttle = true) => { cgCalls++; return get(CG + path, { 'x-cg-pro-api-key': KEY }, cgGate, () => cg429++, throttle); };
const jup = (mint, throttle = true) => get(`${JUP}?inputMint=${USDC}&outputMint=${mint}&amount=${T.tradeUsd * 1e6}&slippageBps=100`, {}, jupGate, () => jup429++, throttle);

const paths = (mint, pool) => ({
  price: `/simple/networks/solana/token_price/${mint}?include_total_reserve_in_usd=true`,
  info: `/networks/solana/tokens/${mint}/info`,
  holders: `/networks/solana/tokens/${mint}/top_holders?holders=20`,
  pools: `/networks/solana/tokens/${mint}/pools?include=base_token`,
  trades: `/networks/solana/pools/${pool}/trades?include_anomalous=true&per_page=300`,
  liquidity: `/networks/solana/pools/${pool}/liquidity_events?per_page=50`,
});

// One full check, cold, calls in parallel. poolHint skips the pool lookup round trip.
async function check(mint, poolHint, throttle = true) {
  const t = performance.now();
  const p = paths(mint, poolHint);
  const first = { price: cg(p.price, throttle), info: cg(p.info, throttle), holders: cg(p.holders, throttle), pools: cg(p.pools, throttle), quote: jup(mint, throttle) };
  const r = Object.fromEntries(await Promise.all(Object.entries(first).map(async ([k, v]) => [k, await v])));
  const pool = poolHint || r.pools.body?.data?.[0]?.attributes?.address;
  if (pool) {
    const q = paths(mint, pool);
    [r.trades, r.liquidity] = await Promise.all([cg(q.trades, throttle), cg(q.liquidity, throttle)]);
  }
  return { mint, pool, r, ms: performance.now() - t };
}

const num = v => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function evaluate({ mint, pool, r }) {
  const decline = [], review = [];
  const add = (list, code, value, threshold, res) => list.push({ code, value, threshold, source: res?.url.replace(CG, '').split('?')[0], fetched_at: res?.fetched_at });
  const pools = r.pools?.body?.data || [];
  const main = pools.find(x => x.attributes.address === pool) || pools[0];
  const inc = r.pools?.body?.included?.find(x => x.attributes?.address === mint);
  const info = r.info?.body?.data?.attributes;
  const reserve = num(main?.attributes?.reserve_in_usd);

  if (reserve === null) add(review, 'liquidity_unknown', null, T.minReserveUsd, r.pools);
  else if (reserve < T.minReserveUsd) add(decline, 'low_liquidity', reserve, T.minReserveUsd, r.pools);

  if (!info) add(review, 'token_info_missing', null, null, r.info);
  else {
    for (const k of ['mint_authority', 'freeze_authority']) {
      if (info[k] === null || info[k] === undefined) add(review, `${k}_unknown`, null, 'no', r.info);
      else if (info[k] !== 'no') add(decline, `${k}_active`, info[k], 'no', r.info);
    }
    if (info.is_honeypot === true || info.is_honeypot === 'yes') add(decline, 'honeypot', info.is_honeypot, false, r.info);
  }

  // Concentration: top 10 holders, leaving out pool accounts and labelled holders.
  const holders = r.holders?.body?.data?.attributes?.holders;
  const poolAddrs = new Set(pools.map(x => x.attributes.address));
  if (!holders?.length) add(review, 'holders_missing', null, T.maxTop10Pct, r.holders);
  else {
    const top10 = holders.filter(h => !h.label && !poolAddrs.has(h.address)).slice(0, 10).reduce((s, h) => s + Number(h.percentage), 0);
    if (top10 > T.maxTop10Pct) add(decline, 'holder_concentration', +top10.toFixed(1), T.maxTop10Pct, r.holders);
  }

  const events = r.liquidity?.ok ? r.liquidity.body?.data : null;
  if (!events) add(review, r.liquidity?.status === 400 ? 'liquidity_events_untracked' : 'liquidity_events_missing', null, null, r.liquidity);
  else if (reserve !== null) {
    const since = Date.now() - T.pullWindowMin * 60000;
    const sum = kind => events.filter(e => e.attributes.kind === kind && Date.parse(e.attributes.block_timestamp) >= since).reduce((s, e) => s + Number(e.attributes.volume_in_usd), 0);
    const net = sum('remove') - sum('add');
    const pct = net > 0 ? (net / (reserve + net)) * 100 : 0;
    if (pct > T.maxPullPct) add(decline, 'liquidity_pulled', +pct.toFixed(1), T.maxPullPct, r.liquidity);
  }

  const trades = r.trades?.ok ? r.trades.body?.data : null;
  if (!trades?.length) add(review, 'trades_missing', null, null, r.trades);
  else if (trades.length >= 20) {
    const pct = (trades.filter(x => x.attributes.is_anomalous).length / trades.length) * 100;
    if (pct > T.maxAnomalousPct) add(decline, 'anomalous_trades', +pct.toFixed(1), T.maxAnomalousPct, r.trades);
  }

  const market = num(r.price?.body?.data?.attributes?.token_prices?.[mint]);
  const decimals = num(inc?.attributes?.decimals ?? info?.decimals);
  const out = num(r.quote?.body?.outAmount);
  if (!r.quote?.ok || out === null) add(review, 'no_jupiter_quote', r.quote?.body?.errorCode || r.quote?.status, null, r.quote);
  else {
    const impact = Number(r.quote.body.priceImpactPct) * 100;
    if (impact > T.maxImpactPct) add(decline, 'price_impact', +impact.toFixed(1), T.maxImpactPct, r.quote);
    if (market && decimals !== null) {
      const paid = T.tradeUsd / (out / 10 ** decimals);
      const over = (paid / market - 1) * 100;
      if (over > T.maxOverpayPct) add(decline, 'quote_above_market', +over.toFixed(1), T.maxOverpayPct, r.quote);
    } else add(review, 'market_price_unknown', market, null, r.price);
  }
  return { verdict: decline.length ? 'DECLINE' : review.length ? 'REVIEW' : 'APPROVE', decline, review };
}

async function endpoints() {
  const poolRes = await cg(paths(BONK, 'x').pools);
  const pool = poolRes.body?.data?.[0]?.attributes?.address;
  const all = { ...paths(BONK, pool), pool: `/networks/solana/pools/${pool}?include=base_token`, new_pools: '/networks/solana/new_pools?page=1', megafilter: '/pools/megafilter?networks=solana&pool_created_hour_max=24&sort=h24_tx_count_desc&page=1' };
  const out = {};
  for (const [name, path] of Object.entries(all)) {
    const res = await cg(path);
    const d = res.body?.data;
    const a = Array.isArray(d) ? d[0]?.attributes : d?.attributes;
    out[name] = { status: res.status, ms: Math.round(res.ms), rows: Array.isArray(d) ? d.length : d ? 1 : 0, fields: a ? Object.keys(a) : [], error: res.ok ? undefined : res.body };
    writeFileSync(`data/sample_${name}.json`, JSON.stringify(res.body, null, 1));
  }
  writeFileSync('data/endpoints.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
}

const stats = a => { const s = [...a].sort((x, y) => x - y); return { n: s.length, median: Math.round(s[Math.floor(s.length / 2)]), p95: Math.round(s[Math.floor(s.length * 0.95)]), worst: Math.round(s.at(-1)) }; };

async function recentPools() {
  const cohorts = [
    ['newest', p => `/networks/solana/new_pools?page=${p}`],
    ['active_24h', p => `/pools/megafilter?networks=solana&pool_created_hour_max=24&sort=h24_tx_count_desc&page=${p}`],
  ];
  const seen = new Set(), list = [];
  for (const [cohort, url] of cohorts) {
    let n = 0;
    for (let page = 1; page <= 10 && n < 100; page++) {
      const res = await cg(url(page));
      if (!res.ok) { console.error(cohort, 'page', page, res.status, JSON.stringify(res.body)); break; }
      for (const x of res.body.data) {
        const base = x.relationships.base_token.data.id.replace('solana_', '');
        const quote = x.relationships.quote_token.data.id.replace('solana_', '');
        const mint = QUOTE_MINTS.has(base) ? quote : base;
        if (QUOTE_MINTS.has(mint) || seen.has(mint) || n >= 100) continue;
        seen.add(mint); n++;
        list.push({ cohort, mint, pool: x.attributes.address, name: x.attributes.name, dex: x.relationships.dex?.data?.id, created: x.attributes.pool_created_at });
      }
    }
  }
  return list;
}

async function latency() {
  const res = await cg('/pools/megafilter?networks=solana&pool_created_hour_max=24&sort=h24_tx_count_desc&page=1');
  const mints = [BONK, ...res.body.data.map(x => x.relationships.base_token.data.id.replace('solana_', '')).filter(m => !QUOTE_MINTS.has(m))];
  const cold = [], hinted = [], per = {};
  for (const mint of [...new Set(mints)].slice(0, 20)) {
    const a = await check(mint, null, false); cold.push(a.ms);
    for (const [k, v] of Object.entries(a.r)) (per[k] ||= []).push(v.ms);
    await sleep(1500);
    if (a.pool) { hinted.push((await check(mint, a.pool, false)).ms); await sleep(1500); }
  }
  const out = { measured_at: new Date().toISOString(), two_stage: stats(cold), pool_known: stats(hinted), per_call: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, stats(v)])) };
  writeFileSync('data/latency.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
}

async function scan() {
  const list = await recentPools();
  console.log('pools sampled', list.length);
  const rows = [];
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < list.length) {
      const item = list[i++];
      const c = await check(item.mint, item.pool);
      rows.push({ ...item, ...evaluate(c) });
      writeFileSync(`data/raw_${item.mint}.json`, JSON.stringify(c));
      if (rows.length % 25 === 0) console.log('checked', rows.length);
    }
  }));
  const summary = {};
  for (const cohort of ['newest', 'active_24h']) {
    const set = rows.filter(x => x.cohort === cohort);
    const count = f => set.flatMap(x => x[f]).reduce((m, x) => ((m[x.code] = (m[x.code] || 0) + 1), m), {});
    summary[cohort] = { pools: set.length, verdicts: set.reduce((m, x) => ((m[x.verdict] = (m[x.verdict] || 0) + 1), m), {}), decline_reasons: count('decline'), review_reasons: count('review') };
  }
  const out = { scanned_at: new Date().toISOString(), thresholds: T, summary, cgCalls, cg429, jup429, rows };
  writeFileSync('data/scan.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ summary, cgCalls, cg429, jup429 }, null, 1));
}

const mode = process.argv[2] || 'all';
if (mode === 'all' || mode === 'endpoints') await endpoints();
if (mode === 'all' || mode === 'latency') await latency();
if (mode === 'all' || mode === 'scan') await scan();
if (mode === "majors") { const M = { BONK, JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", PYTH: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", JTO: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", RAY: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", SOL }; const out = {}; for (const [n, m] of Object.entries(M)) { const c = await check(m); const e = evaluate(c); const d = c.r.pools.body?.data?.find(p => p.attributes.address === c.pool); out[n] = { verdict: e.verdict, dex: d?.relationships?.dex?.data?.id, reserve: d?.attributes.reserve_in_usd, reasons: [...e.decline, ...e.review].map(x => `${x.code}=${x.value}`) }; } writeFileSync("data/majors.json", JSON.stringify(out, null, 1)); console.log(out); }

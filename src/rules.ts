// Deterministic verdict rules. Pure: same evidence and time give the same answer.
import { T } from './config.ts';
import { issuerNote } from './issuers.ts';
import { STAKING_FALLBACK, type StakeControl } from './stakepool.ts';
import { allPools, trustedPools } from './pools.ts';
import { byRealDepth, netTrustedRemoved, pulledPct, trustedHeld } from './pull.ts';
import { FEE_ALLOWANCE_LAMPORTS, SOURCE as SIM_SOURCE, type Simulation } from './simulate.ts';
import type { Check, Evidence, Fetched, Status, Verdict } from './types.ts';

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const round = (n: number, d = 2) => Number(n.toFixed(d));
const UNTRACKED = /not tracked/i;

/** Median price of the latest non-anomalous trades, with the newest trade's time. */
function tradePrice(f: Fetched, mint: string): { price: number; at: number } | null {
  if (!f.ok) return null;
  const rows = (f.data ?? []).map((t: any) => t.attributes).filter((t: any) => !t.is_anomalous)
    .map((t: any) => ({ at: Date.parse(t.block_timestamp), price: num(t.to_token_address === mint ? t.price_to_in_usd : t.from_token_address === mint ? t.price_from_in_usd : null) }))
    .filter((t: any) => t.price !== null && t.price > 0)
    .sort((a: any, b: any) => b.at - a.at).slice(0, 10);
  if (!rows.length) return null;
  const prices = rows.map((r: any) => r.price).sort((a: number, b: number) => a - b);
  return { price: prices[Math.floor(prices.length / 2)], at: rows[0].at };
}

export function marketPrice(e: Evidence): { price: number; at: number; basis: string; from: Fetched } | null {
  const coin = e.info.data?.coingecko_coin_id;
  const listed = coin ? e.coinPrice?.data?.[coin] : null;
  if (e.coinPrice?.ok && listed?.usd > 0 && listed.last_updated_at)
    return { price: listed.usd, at: listed.last_updated_at * 1000, basis: 'CoinGecko coin price', from: e.coinPrice };
  let best: ReturnType<typeof marketPrice> = null;
  for (const f of Object.values(e.trades)) {
    const p = tradePrice(f, e.mint);
    if (p && (!best || p.at > best.at)) best = { ...p, basis: 'recent trades in a pool', from: f };
  }
  return best;
}

/** Every check a full run makes, in order. A network answer lists those it did not run. */
export const TX_CHECK_IDS = ['tx_simulation', 'tx_receives_token', 'tx_amount_vs_quote', 'tx_outflow'];
export const CHECK_IDS = ['token_data', 'mint_authority', 'freeze_authority', 'depth_floor', 'trade_vs_depth', 'liquidity_pull', 'price_impact', 'market_price', 'quote_vs_market', 'market_quote', 'sell_route', 'honeypot', 'holder_concentration', 'anomalous_trades', 'token_age'];

export function evaluate(e: Evidence, now: number, sim?: Simulation): Omit<Verdict, 'id' | 'service' | 'version' | 'requestHash' | 'attribution' | 'source'> {
  const checks: Check[] = [];
  const add = (id: string, status: Status, message: string, value: Check['value'], threshold: Check['threshold'], f?: Fetched) =>
    checks.push({ id, status, message, value, threshold, source: f?.source ?? null, fetched_at: f?.fetched_at ?? null });

  const info = e.info.ok ? e.info.data : null;
  const pools = e.pools.ok ? trustedPools(e.pools.data, e.mint) : [];
  const every = e.pools.ok ? allPools(e.pools.data, e.mint) : [];
  const prices = e.majorPrices?.ok ? e.majorPrices.data : {};
  const ranked = byRealDepth(pools, e.composition, e.mint, prices);
  const deep = ranked[0];
  const ageDays = deep?.created ? (now - deep.created) / 86_400_000 : null;
  const established = !!deep && deep.real >= T.establishedDepthUsd && ageDays !== null && ageDays > T.establishedAgeDays;
  const cover = established ? `covered by ${usd(deep.real)} of SOL and stablecoins and at least ${Math.floor(ageDays!)} days of trading` : '';

  // Token data and authorities
  if (info) add('token_data', 'pass', 'CoinGecko token data available', true, null, e.info);
  else add('token_data', 'review', 'token data unavailable from CoinGecko', null, null, e.info);
  for (const [field, label] of [['mint_authority', 'Mint'], ['freeze_authority', 'Freeze']]) {
    const v = info?.[field];
    if (v === null || v === undefined) { add(field, 'review', `${label} authority unknown`, null, 'no', e.info); continue; }
    if (v === 'no') { add(field, 'pass', `${label} authority disabled`, v, 'no', e.info); continue; }
    const active = `${label} authority is active`;
    const stake: StakeControl | null = e.stakePool?.ok ? e.stakePool.data : null;
    if (issuerNote(e.mint)) add(field, 'info', `${active}; informational: ${issuerNote(e.mint)}`, v, 'no', e.info);
    else if (stake?.[field === 'mint_authority' ? 'mintAuthority' : 'freezeAuthority'])
      add(field, 'info', `${active}; informational: it is held by the ${stake.programName} program for stake pool ${stake.pool}`, v, 'no', e.stakePool);
    else if (STAKING_FALLBACK[e.mint]) add(field, 'info', `${active}; informational: liquid staking token of ${STAKING_FALLBACK[e.mint]}`, v, 'no', e.info);
    else if (!e.stakePool?.ok) add(field, 'review', `${active}; could not check onchain who controls it`, v, 'no', e.stakePool ?? e.info);
    else if (!e.pools.ok) add(field, 'review', `${active}; cannot tell whether the token is established`, v, 'no', e.pools);
    else if (established) add(field, 'review', `${active} on an established token; confirm who controls it`, v, 'no', e.info);
    else add(field, 'decline', active, v, 'no', e.info);
  }

  // Pool depth
  if (!deep) {
    const why = pools.length ? 'the pools’ SOL and stablecoin reserves could not be read' : 'no pool paired with SOL, USDC, USDT or JitoSOL found';
    add('depth_floor', 'review', `${why}, depth unknown`, null, T.minDepthUsd, pools.length ? e.composition : e.pools);
    add('trade_vs_depth', 'review', 'pool depth unknown', null, T.maxPoolSharePct, e.pools);
  } else {
    // A trusted pool whose reserves could not be read may hold the liquidity: unknown is not zero.
    const unread = pools.filter(p => !ranked.some(r => r.address === p.address)).length;
    const note = unread ? `; ${unread} other trusted pool${unread > 1 ? 's' : ''} could not be read` : '';
    add('depth_floor', deep.real < T.minDepthUsd ? (unread ? 'review' : 'decline') : 'pass', `deepest ${unread ? 'readable ' : ''}trusted pool holds ${usd(deep.real)} in SOL, stablecoins and major assets (${deep.dex})${note}`, round(deep.real), T.minDepthUsd, e.composition);
    const share = deep.real > 0 ? Math.min(100, (e.amountUsd / deep.real) * 100) : 100;
    add('trade_vs_depth', share > T.maxPoolSharePct ? (unread ? 'review' : 'decline') : 'pass', `trade is ${round(share)}% of the SOL and stablecoins in the deepest ${unread ? 'readable ' : ''}pool${note}`, round(share), T.maxPoolSharePct, e.composition);
  }

  // Liquidity pulls
  const events = Object.entries(e.liquidity);
  const tracked = events.filter(([, f]) => f.ok);
  const net = tracked.reduce((s, [, f]) => s + netTrustedRemoved(f.data, now, e.mint, prices), 0);
  // Measured against the SOL and stablecoins still held by every trusted pool, not by the token's own pricing.
  const others = pools.map(p => p.address).filter(a => !tracked.some(([t]) => t === a));
  const held = net > 0 && e.composition?.ok ? trustedHeld(e.composition.data, e.mint, others, prices) : null;
  const pulled = held === null ? 0 : pulledPct(net, held);
  const main = deep ? e.liquidity[deep.address] : undefined;
  if (net > 0 && held === null) add('liquidity_pull', 'review', 'liquidity was removed, but the pools’ SOL and stablecoin reserves could not be read', null, T.maxPullPct, e.composition);
  else if (pulled > T.maxPullPct) add('liquidity_pull', 'decline', `${usd(net)} in SOL and stablecoins removed in the last ${T.pullWindowMin} minutes`, round(pulled, 1), T.maxPullPct, tracked[0][1]);
  else if (main?.ok) add('liquidity_pull', 'pass', `no large removal in the last ${T.pullWindowMin} minutes`, round(pulled, 1), T.maxPullPct, main);
  else if (main && UNTRACKED.test(String(main.data?.error ?? ''))) {
    if (established) add('liquidity_pull', 'not_available', `liquidity events not available on ${deep.dex}; ${cover}`, null, T.maxPullPct, main);
    else add('liquidity_pull', 'review', `liquidity events not available on ${deep.dex}, and the token is not established`, null, T.maxPullPct, main);
  } else add('liquidity_pull', 'review', 'liquidity events could not be read', null, T.maxPullPct, main);

  // Quotes: impact from two sizes, then the price against the market
  const small = num(e.quoteSmall.data?.outAmount), full = num(e.quote.data?.outAmount);
  if (e.quote.ok && e.quoteSmall.ok && small && full) {
    const smallUsd = Number(e.quoteSmall.data.inAmount) / 1e6;
    const impact = Math.max(0, (small / smallUsd / (full / e.amountUsd) - 1) * 100);
    add('price_impact', impact > T.maxImpactPct ? 'decline' : 'pass', `${usd(e.amountUsd)} costs ${round(impact)}% more per token than ${usd(smallUsd)}`, round(impact), T.maxImpactPct, e.quote);
  } else add('price_impact', 'review', 'no Jupiter quote to measure price impact', String(e.quote.data?.errorCode ?? e.quote.status), T.maxImpactPct, e.quote);

  const market = marketPrice(e);
  const age = market ? Math.max(0, Math.round((now - market.at) / 1000)) : null;
  const fresh = age !== null && age <= T.maxPriceAgeSec;
  if (!market) add('market_price', 'review', 'no CoinGecko market price', null, T.maxPriceAgeSec, e.coinPrice ?? e.info);
  else add('market_price', fresh ? 'pass' : 'review', fresh ? `${market.basis}, ${age}s old` : `market price stale: ${market.basis} is ${age}s old`, age, T.maxPriceAgeSec, market.from);

  const out = e.agentOutAmount !== undefined ? num(e.agentOutAmount) : full;
  const decimals = num(info?.decimals);
  if (!market || !out || decimals === null) add('quote_vs_market', 'review', 'cannot compare the quote with a market price', null, T.maxOverpayPct, e.quote);
  else {
    const diff = (e.amountUsd / (out / 10 ** decimals) / market.price - 1) * 100;
    const who = e.agentOutAmount !== undefined ? 'your quote' : 'Jupiter quote';
    const message = `${who} is ${Math.abs(round(diff, 1))}% ${diff >= 0 ? 'above' : 'below'} the market price`;
    if (diff > T.maxOverpayPct) add('quote_vs_market', fresh ? 'decline' : 'review', fresh ? message : `${message}, but the market price is stale`, round(diff, 1), T.maxOverpayPct, e.quote);
    else if (diff < -T.maxUnderpricePct) add('quote_vs_market', 'review', message, round(diff, 1), -T.maxUnderpricePct, e.quote);
    else add('quote_vs_market', fresh ? 'pass' : 'review', fresh ? message : `${message}, but the market price is stale`, round(diff, 1), T.maxOverpayPct, e.quote);
  }

  // The same comparison on the small quote: it does not depend on the caller's size or quote
  if (market && small && decimals !== null && e.quoteSmall.ok) {
    const smallUsd = Number(e.quoteSmall.data.inAmount) / 1e6;
    const diff = round((smallUsd / (small / 10 ** decimals) / market.price - 1) * 100, 1);
    const status = diff > T.maxOverpayPct && fresh ? 'decline' : fresh ? 'pass' : 'review';
    add('market_quote', status, `a ${usd(smallUsd)} Jupiter quote is ${Math.abs(diff)}% ${diff >= 0 ? 'above' : 'below'} the market price${fresh ? '' : ' (market price stale)'}`, diff, T.maxOverpayPct, e.quoteSmall);
  } else add('market_quote', 'review', 'cannot compare a small quote with a market price', null, T.maxOverpayPct, e.quoteSmall);

  // Can the token be sold back?
  const code = String(e.sellQuote?.data?.errorCode ?? '');
  if (e.sellQuote?.ok && num(e.sellQuote.data?.outAmount) && small) {
    const back = (Number(e.sellQuote.data.outAmount) / Number(e.quoteSmall.data.inAmount)) * 100;
    add('sell_route', 'pass', `a small position can be sold straight back, returning ${round(back, 1)}%`, round(100 - back, 1), null, e.sellQuote);
  } else if (/NOT_TRADABLE|NO_ROUTE|COULD_NOT_FIND_ANY_ROUTE/.test(code)) {
    const sold = deep?.sellers !== undefined && deep.traders ? `; ${deep.sellers.toLocaleString('en-US')} of ${deep.traders.toLocaleString('en-US')} traders in the main pool sold in the last 24h` : '';
    add('sell_route', 'decline', `no route to sell back even a small position${sold}`, code, null, e.sellQuote);
  }
  else add('sell_route', 'review', 'could not get a sell-back quote', code || null, null, e.sellQuote);

  const honeypot = info?.is_honeypot;
  if (honeypot === true || honeypot === 'yes') add('honeypot', 'decline', 'CoinGecko flags this token as a honeypot', honeypot, 'no', e.info);
  else if (honeypot === false || honeypot === 'no') add('honeypot', 'pass', 'not flagged as a honeypot', honeypot, 'no', e.info);
  else if (info) add('honeypot', 'not_available', 'CoinGecko reports "unknown" for honeypot status; see sell_route and freeze_authority', 'unknown', 'no', e.info);
  else add('honeypot', 'review', 'honeypot status unavailable', null, 'no', e.info);

  // Holder concentration, leaving out pool accounts and labelled wallets
  const holders = e.holders.ok ? e.holders.data?.holders : null;
  if (!holders?.length) add('holder_concentration', 'review', 'holder data unavailable', null, T.maxTop10Pct, e.holders);
  else {
    const poolSet = new Set(every.map(p => p.address));
    const top10 = round(holders.filter((h: any) => !h.label && !poolSet.has(h.address)).slice(0, 10).reduce((s: number, h: any) => s + Number(h.percentage), 0), 1);
    if (top10 <= T.maxTop10Pct) add('holder_concentration', 'pass', `top 10 unlabelled wallets hold ${top10}%`, top10, T.maxTop10Pct, e.holders);
    else if (established) add('holder_concentration', 'info', `top 10 unlabelled wallets hold ${top10}%; informational because the token is established (${cover}); large wallets may be treasuries or exchanges`, top10, T.maxTop10Pct, e.holders);
    else add('holder_concentration', 'decline', `top 10 unlabelled wallets hold ${top10}%`, top10, T.maxTop10Pct, e.holders);
  }

  // Anomalous trades: information only
  const trades = Object.values(e.trades).filter(f => f.ok).flatMap(f => f.data ?? []);
  if (!trades.length) add('anomalous_trades', 'review', 'no trade data', null, null, Object.values(e.trades)[0]);
  else {
    const pct = round((trades.filter((t: any) => t.attributes.is_anomalous).length / trades.length) * 100, 1);
    add('anomalous_trades', 'info', `${pct}% of ${trades.length} recent trades marked anomalous (information only)`, pct, null, Object.values(e.trades)[0]);
  }

  // Too new to judge: no pool older than a day
  const oldest = Math.min(...every.map(p => p.created ?? Infinity));
  if (!Number.isFinite(oldest)) add('token_age', 'review', 'token age unknown', null, T.tooNewHours, e.pools);
  else {
    const hours = round((now - oldest) / 3_600_000, 1);
    const missing = checks.filter(c => c.status === 'review' || c.status === 'not_available').map(c => c.id);
    if (hours < T.tooNewHours) add('token_age', 'review', `too new to judge: oldest pool is ${hours}h old${missing.length ? `; missing or unconfirmed: ${missing.join(', ')}` : ''}`, hours, T.tooNewHours, e.pools);
    else add('token_age', 'pass', `trading for at least ${Math.floor(hours / 24)} days`, hours, T.tooNewHours, e.pools);
  }

  // Pool data that disagrees with live quotes is not enough to decline: a $100 buy that barely moves the price
  // and a small position that sells straight back say the liquidity is there, wherever CoinGecko puts it.
  if (checks.find(c => c.id === 'price_impact')?.status === 'pass' && checks.find(c => c.id === 'sell_route')?.status === 'pass') {
    for (const c of checks) if ((c.id === 'depth_floor' || c.id === 'trade_vs_depth') && c.status === 'decline') { c.status = 'review'; c.message = `CoinGecko pool data disagrees with live quotes (${c.message})`; }
  }

  // The transaction the agent is about to sign, simulated. Balance changes only.
  if (sim) {
    const f = { source: SIM_SOURCE, fetched_at: sim.fetched_at } as Fetched;
    if (!sim.ok) add('tx_simulation', 'review', `the transaction could not be simulated: ${sim.error}`, null, null, f);
    else {
      add('tx_simulation', 'pass', 'the transaction simulates without error', true, null, f);
      const got = BigInt(sim.tokens?.[e.mint] ?? '0');
      if (got > 0n) add('tx_receives_token', 'pass', 'the wallet receives the token being checked', got.toString(), '>0', f);
      else add('tx_receives_token', 'decline', 'the transaction does not deliver the token being checked to the wallet', got.toString(), '>0', f);
      const expected = e.agentOutAmount !== undefined ? num(e.agentOutAmount) : e.quote.ok ? num(e.quote.data?.outAmount) : null;
      if (got <= 0n) add('tx_amount_vs_quote', 'not_run', 'not run: no token is received', null, T.maxOverpayPct, f);
      else if (!expected) add('tx_amount_vs_quote', 'review', 'no quote to compare the amount received with', null, T.maxOverpayPct, f);
      else {
        const worse = round((1 - Number(got) / expected) * 100, 2);
        add('tx_amount_vs_quote', worse > T.maxOverpayPct ? 'decline' : 'pass', `the wallet receives ${Math.abs(worse)}% ${worse >= 0 ? 'less' : 'more'} than the ${e.agentOutAmount !== undefined ? 'quote you gave' : 'Jupiter quote'}`, worse, T.maxOverpayPct, f);
      }
      // A swap spends one asset. SOL beyond fees, rent and tips counts as an asset leaving.
      const leaving = Object.entries(sim.tokens ?? {}).filter(([, v]) => BigInt(v) < 0n).map(([m]) => m);
      if (BigInt(sim.lamports ?? '0') < -BigInt(FEE_ALLOWANCE_LAMPORTS)) leaving.push('SOL');
      add('tx_outflow', leaving.length <= 1 ? 'pass' : 'decline', leaving.length <= 1 ? `${leaving.length ? 'one asset' : 'no asset'} leaves the wallet besides fees` : `${leaving.length} different assets leave the wallet (${leaving.map(m => m.length > 8 ? `${m.slice(0, 4)}…${m.slice(-4)}` : m).join(', ')}); a swap spends one`, leaving.length, 1, f);
    }
  }

  const declined = checks.filter(c => c.status === 'decline'), review = checks.filter(c => c.status === 'review');
  return {
    verdict: declined.length ? 'DECLINE' : review.length ? 'REVIEW' : 'APPROVE',
    mint: e.mint, amountUsd: e.amountUsd, checkedAt: new Date(now).toISOString(),
    established: { is: established, depthUsd: deep ? round(deep.real) : null, ageDays: ageDays === null ? null : Math.floor(ageDays), dex: deep?.dex ?? null, pool: deep?.address ?? null },
    reasons: (declined.length ? declined : review).map(c => c.id),
    checks,
  };
}

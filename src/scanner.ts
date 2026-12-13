// Watches liquidity events on the DEXes that publish them and turns real pulls into network flags.
import { mkdirSync, writeFileSync } from 'node:fs';
import { TRUSTED_QUOTES, T } from './config.ts';
import { trustedPools } from './pools.ts';
import { coingecko } from './upstream.ts';
import type { FlagStore } from './flags.ts';
import type { Check } from './types.ts';

export const MIN_PULL_USD = 1_000;

/** Net removal inside the pull window, from raw liquidity events. */
export function netRemoved(events: any[], now: number): number {
  return (events ?? []).reduce((sum, e) => {
    const a = e.attributes;
    if (Date.parse(a.block_timestamp) < now - T.pullWindowMin * 60_000) return sum;
    return sum + (a.kind === 'remove' ? 1 : -1) * Number(a.volume_in_usd);
  }, 0);
}
/** Net SOL and stablecoins that left the pool in the window, in USD. */
export function netTrustedRemoved(events: any[], now: number): number {
  const sum = (events ?? []).reduce((total, e) => {
    const a = e.attributes;
    if (Date.parse(a.block_timestamp) < now - T.pullWindowMin * 60_000) return total;
    const side = TRUSTED_QUOTES.has(a.quote_token_address) ? 'quote' : TRUSTED_QUOTES.has(a.base_token_address) ? 'base' : null;
    if (!side) return total;
    const usd = Number(a[`${side}_token_amount`]) * Number(a[`${side}_token_price_in_usd`]);
    return Number.isFinite(usd) ? total + (a.kind === 'remove' ? usd : -usd) : total;
  }, 0);
  return Math.max(0, Math.round(sum));
}
export const pulledPct = (net: number, stillHeld: number) => (net > 0 ? (net / (stillHeld + net)) * 100 : 0);

interface Watched { pool: string; mint: string; name: string; reserve: number }

export function startScanner(store: FlagStore, { callsPerMin = 15, maxPools = 100 } = {}) {
  const stats = { startedAt: new Date().toISOString(), poolsWatched: 0, polls: 0, errors: 0, poolsSeen: 0, pullsFlagged: 0 };
  const seen = new Set<string>();
  let list: Watched[] = [], next = 0, refreshedAt = 0, stopped = false;

  async function refresh() {
    const base = '/onchain/pools/megafilter?networks=solana&dexes=pumpswap,meteora-damm-v2&reserve_in_usd_min=5000';
    const pages = await Promise.all([`${base}&sort=h24_volume_usd_desc&page=1`, `${base}&sort=h24_volume_usd_desc&page=2`,
      `${base}&pool_created_hour_max=24&sort=h24_tx_count_desc&page=1`, `${base}&pool_created_hour_max=24&sort=h24_tx_count_desc&page=2`, `${base}&pool_created_hour_max=6&sort=pool_created_at_desc&page=1`]
      .map(p => coingecko(p, b => b?.data)));
    const found = new Map<string, Watched>();
    for (const p of pages.flatMap(f => (f.ok ? f.data : []))) {
      const [b, q] = ['base_token', 'quote_token'].map(k => p.relationships[k].data.id.replace('solana_', ''));
      if (TRUSTED_QUOTES.has(b) && TRUSTED_QUOTES.has(q)) continue;
      found.set(p.attributes.address, { pool: p.attributes.address, mint: TRUSTED_QUOTES.has(b) ? q : b, name: p.attributes.name, reserve: Number(p.attributes.reserve_in_usd) });
    }
    if (!found.size) { stats.errors++; return; }
    // Keep pools already watched, so one that just drained is still polled after it leaves the listings.
    for (const w of list) if (!found.has(w.pool) && found.size < maxPools * 1.5) found.set(w.pool, w);
    list = [...found.values()].slice(0, maxPools);
    for (const w of list) seen.add(w.pool);
    stats.poolsWatched = list.length; stats.poolsSeen = seen.size;
    refreshedAt = Date.now();
  }

  async function confirm(w: Watched, events: any[], source: string, fetched_at: string) {
    const now = Date.now();
    const net = netRemoved(events, now);
    if (net < MIN_PULL_USD || pulledPct(net, w.reserve) <= T.maxPullPct) return;
    if (store.active(now, w.mint).some(f => f.type === 'liquidity_pulled')) return;
    // A small pool drained does not matter if the token has deeper ones: judge against all trusted depth.
    const pools = await coingecko(`/onchain/networks/solana/tokens/${w.mint}/pools`, b => b?.data);
    if (!pools.ok && pools.status !== 404) { stats.errors++; return; }
    const trusted = pools.ok ? trustedPools(pools.data, w.mint) : [];
    const held = trusted.length ? trusted.reduce((s, p) => s + p.reserve, 0) : w.reserve;
    const pct = Number(pulledPct(net, held).toFixed(1));
    if (pct <= T.maxPullPct) return;
    const check: Check = { id: 'liquidity_pull', status: 'decline', message: `$${Math.round(net).toLocaleString('en-US')} of liquidity removed in the last ${T.pullWindowMin} minutes from pool ${w.pool}`, value: pct, threshold: T.maxPullPct, source, fetched_at };
    store.raise({ mint: w.mint, type: 'liquidity_pulled', detectedBy: 'scanner', checks: [check], young: false, trustedUsd: netTrustedRemoved(events, now) }, now);
    stats.pullsFlagged++;
    console.log(`flagged ${w.name} ${w.mint}: ${check.message} (${pct}%)`);
  }

  async function tick() {
    if (Date.now() - refreshedAt > 10 * 60_000) await refresh();
    const w = list[next++ % Math.max(list.length, 1)];
    if (!w) return;
    const f = await coingecko(`/onchain/networks/solana/pools/${w.pool}/liquidity_events?per_page=50`, b => b?.data);
    stats.polls++;
    if (f.ok) await confirm(w, f.data, f.source, f.fetched_at); else stats.errors++;
    mkdirSync('data', { recursive: true });
    writeFileSync('data/scanner-stats.json', JSON.stringify({ ...stats, updatedAt: new Date().toISOString() }, null, 1));
  }

  const loop = async () => {
    while (!stopped) {
      try { await tick(); } catch (err) { stats.errors++; console.error('scanner:', (err as Error).message); }
      await new Promise(r => setTimeout(r, 60_000 / callsPerMin));
    }
  };
  void loop();
  return { stats, stop: () => { stopped = true; } };
}

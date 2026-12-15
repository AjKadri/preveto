// Watches liquidity events on the DEXes that publish them and turns real pulls into network flags.
import { mkdirSync, writeFileSync } from 'node:fs';
import { TRUSTED_QUOTES, T } from './config.ts';
import { loadPrices } from './majors.ts';
import { MIN_PULL_USD, composition, netTrustedRemoved, pulledPct, trustedHeld } from './pull.ts';
import { trustedPools } from './pools.ts';
import { coingecko } from './upstream.ts';
import { pullMessage, type FlagStore } from './flags.ts';
import type { Check } from './types.ts';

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
    await loadPrices().catch(() => null); // major assets are valued at CoinGecko's coin price
    const now = Date.now();
    const trustedUsd = netTrustedRemoved(events, now, w.mint);
    if (trustedUsd < MIN_PULL_USD) return;
    if (store.active(now, w.mint).some(f => f.type === 'liquidity_pulled')) return;
    // A small pool drained does not matter if the token has deeper ones: judge against all trusted depth.
    const pools = await coingecko(`/onchain/networks/solana/tokens/${w.mint}/pools`, b => b?.data);
    if (!pools.ok && pools.status !== 404) { stats.errors++; return; }
    const others = (pools.ok ? trustedPools(pools.data, w.mint) : []).map(p => p.address).filter(a => a !== w.pool);
    const reserves = await composition([w.pool, ...others]);
    const held = reserves.ok ? trustedHeld(reserves.data, w.mint, others) : null;
    if (held === null) { stats.errors++; return; }
    const pct = Number(pulledPct(trustedUsd, held).toFixed(1));
    if (pct <= T.maxPullPct) return;
    const check: Check = { id: 'liquidity_pull', status: 'decline', message: pullMessage(trustedUsd, w.pool), value: pct, threshold: T.maxPullPct, source, fetched_at };
    store.raise({ mint: w.mint, type: 'liquidity_pulled', detectedBy: 'scanner', checks: [check], young: false, trustedUsd }, now);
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

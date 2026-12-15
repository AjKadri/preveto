// Keeps warnings current. A flag is re-tested on the condition that raised it, and cleared only when live data
// shows that condition gone. Anything that cannot be read leaves the flag as it was, with its old check time.
import { T } from './config.ts';
import { issuerOf } from './issuers.ts';
import { removedUsd, type FlagEvent, type FlagStore, type FlagType } from './flags.ts';
import { MIN_PULL_USD, composition, pulledPct, trustedHeld } from './pull.ts';
import { loadPrices } from './majors.ts';
import { coingecko, jupiter } from './upstream.ts';
import { USDC, USDT } from './config.ts';
import type { Check, Fetched } from './types.ts';

const MIN = 60_000;
/** A flag served with an older check than this is re-tested in the background. */
export const STALE_ON_SERVE_MS = 15 * MIN;
/** The sweep re-tests anything older than this, so no flag goes an hour unchecked. Sell routes move faster. */
export const sweepAge = (type: FlagType) => (type === 'cannot_sell' ? 14 * MIN : 50 * MIN);
const BATCH = 30;

export interface Upstream {
  topPools(mints: string[]): Promise<Fetched>;
  reserves(pools: string[]): Promise<Fetched>;
  info(mint: string): Promise<Fetched>;
  quote(input: string, output: string, amount: string): Promise<Fetched>;
}
const live: Upstream = {
  topPools: mints => coingecko(`/onchain/networks/solana/tokens/multi/${mints.join(',')}?include=top_pools`, b => b?.data),
  reserves: composition,
  info: mint => coingecko(`/onchain/networks/solana/tokens/${mint}/info`, b => b?.data?.attributes),
  quote: jupiter,
};

/** 'gone' carries the evidence written into the clear record. */
type Outcome = { state: 'gone'; check: Check } | { state: 'still' } | { state: 'unknown' };
const STILL: Outcome = { state: 'still' }, UNKNOWN: Outcome = { state: 'unknown' };
const gone = (id: string, message: string, value: Check['value'], threshold: Check['threshold'], f: Fetched): Outcome =>
  ({ state: 'gone', check: { id, status: 'pass', message, value, threshold, source: f.source.split('?')[0].replace(/\/multi\/.*/, '/multi'), fetched_at: f.fetched_at } });
const chunks = <X>(list: X[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const flaggedPool = (f: FlagEvent) => f.checks.flatMap(c => [c.message.match(/from pool (\w+)$/)?.[1], c.source?.match(/pools\/(\w+)\/liquidity_events/)?.[1]]).find(Boolean);

/** The live-quote test: a $100 buy that barely moves the price, and a $1 position that sells straight back. Null when it cannot be told. */
export async function quotesAgree(up: Pick<Upstream, 'quote'>, mint: string): Promise<{ impactPct: number; sellBackPct: number; fetched: Fetched } | null> {
  const pay = mint === USDC ? USDT : USDC;
  const [small, full] = await Promise.all([up.quote(pay, mint, '1000000'), up.quote(pay, mint, '100000000')]);
  const s = Number(small.data?.outAmount), f = Number(full.data?.outAmount);
  if (!small.ok || !full.ok || !(s > 0) || !(f > 0)) return null;
  const sell = await up.quote(mint, pay, small.data.outAmount);
  if (!sell.ok || !(Number(sell.data?.outAmount) > 0)) return null;
  const impactPct = Math.max(0, (s / 1 / (f / 100) - 1) * 100);
  return impactPct <= T.maxImpactPct ? { impactPct: Number(impactPct.toFixed(2)), sellBackPct: Number(((Number(sell.data.outAmount) / 1_000_000) * 100).toFixed(1)), fetched: sell } : null;
}

export function createRefresher(store: FlagStore, up: Upstream = live, clock = Date.now) {
  const busy = new Set<string>(), tried = new Map<string, number>();

  /** Pulls and drained pools: is the money back? Read in batches to keep the data budget small. */
  async function reserveOutcomes(flags: FlagEvent[]): Promise<Map<string, Outcome>> {
    const out = new Map<string, Outcome>(flags.map(f => [f.id, UNKNOWN]));
    await loadPrices(clock()).catch(() => null); // major assets are valued at CoinGecko's coin price
    const top = new Map<string, string>();
    for (const mints of chunks([...new Set(flags.map(f => f.mint))])) {
      const r = await up.topPools(mints);
      for (const t of r.ok ? r.data : []) {
        const pool = t.relationships?.top_pools?.data?.[0]?.id;
        if (pool) top.set(t.attributes.address, String(pool).replace('solana_', ''));
      }
    }
    const rows = new Map<string, any>();
    let read: Fetched | null = null;
    for (const pools of chunks([...new Set(flags.flatMap(f => [top.get(f.mint), flaggedPool(f)]).filter((a): a is string => !!a))])) {
      const r = await up.reserves(pools);
      if (!r.ok) continue;
      read = r;
      for (const row of r.data) rows.set(row.attributes.address, row);
    }
    for (const f of flags) {
      const main = top.get(f.mint);
      if (!read || !main || !rows.has(main)) continue;
      const held = trustedHeld([...new Set([main, flaggedPool(f)])].flatMap(a => (a && rows.has(a) ? [rows.get(a)] : [])), f.mint);
      if (held === null) continue;
      if (f.type === 'drained_pool') {
        out.set(f.id, held >= T.minDepthUsd ? gone('depth_floor', `re-checked: the token's pools hold ${usd(held)} in SOL and stablecoins again`, Math.round(held), T.minDepthUsd, read) : STILL);
        continue;
      }
      const removed = removedUsd(f);
      if (removed === undefined) continue;
      const pct = Number(pulledPct(removed, held).toFixed(1));
      const back = removed < MIN_PULL_USD || (held >= T.minDepthUsd && pct <= T.maxPullPct);
      out.set(f.id, back && clock() - Date.parse(f.at) >= 60 * MIN ? gone('liquidity_pull', `re-checked: the pools hold ${usd(held)} in SOL and stablecoins; the ${usd(removed)} removed is ${pct}% of the total`, pct, T.maxPullPct, read) : STILL);
    }
    return out;
  }

  async function single(f: FlagEvent): Promise<Outcome> {
    if (f.type === 'cannot_sell') {
      const pay = f.mint === USDC ? USDT : USDC;
      const buy = await up.quote(pay, f.mint, '1000000');
      if (!buy.ok || !buy.data.outAmount) return UNKNOWN;
      const sell = await up.quote(f.mint, pay, buy.data.outAmount);
      if (!sell.ok) return /NOT_TRADABLE|NO_ROUTE|COULD_NOT_FIND_ANY_ROUTE/.test(String(sell.data?.errorCode ?? '')) ? STILL : UNKNOWN;
      if (f.checks.some(c => c.id === 'honeypot')) {
        const info = await up.info(f.mint);
        if (!info.ok) return UNKNOWN;
        if (![false, 'no'].includes(info.data.is_honeypot)) return STILL;
      }
      return gone('sell_route', 're-checked: a small position can be sold back again', true, null, sell);
    }
    if (f.type === 'active_authority') {
      const info = await up.info(f.mint);
      if (!info.ok) return UNKNOWN;
      const fields = f.checks.map(c => c.id as 'mint_authority' | 'freeze_authority');
      if (fields.some(k => info.data[k] === null || info.data[k] === undefined)) return UNKNOWN;
      return issuerOf(f.mint) || fields.every(k => info.data[k] === 'no') ? gone(fields[0], 're-checked: the authority is no longer a warning', 'no', 'no', info) : STILL;
    }
    // A quote above the market lasts minutes and simply expires; the next caller gets a full check.
    return UNKNOWN;
  }

  async function run(flags: FlagEvent[]) {
    const todo = flags.filter(f => !busy.has(f.id));
    for (const f of todo) { busy.add(f.id); tried.set(f.id, clock()); }
    const count = { cleared: 0, still: 0, unknown: 0 };
    try {
      const outcomes = await reserveOutcomes(todo.filter(f => f.type === 'liquidity_pulled' || f.type === 'drained_pool'));
      for (const f of todo) if (!outcomes.has(f.id)) outcomes.set(f.id, await single(f));
      // A drained-pool warning that live quotes contradict is not kept: unknown or low depth with a $100 buy
      // at low impact and a $1 sell-back means CoinGecko's pool data is what is in doubt.
      for (const f of todo.filter(x => x.type === 'drained_pool' && outcomes.get(x.id)!.state !== 'gone')) {
        const q = await quotesAgree(up, f.mint).catch(() => null);
        if (q) outcomes.set(f.id, gone('depth_floor', `re-checked: CoinGecko pool data disagrees with live quotes; a $100 buy has ${q.impactPct}% price impact and a $1 position sells back at ${q.sellBackPct}%`, q.impactPct, T.maxImpactPct, q.fetched));
      }
      const checked: string[] = [];
      for (const f of todo) {
        const o = outcomes.get(f.id)!;
        // Another path may have cleared it while this one was reading.
        if (!store.active(clock(), f.mint).some(a => a.id === f.id)) continue;
        if (o.state === 'gone') { store.clear(f, [o.check], clock()); count.cleared++; }
        else if (o.state === 'still') { checked.push(f.id); count.still++; }
        else count.unknown++;
      }
      store.markChecked(checked, clock());
    } finally {
      for (const f of todo) busy.delete(f.id);
    }
    return count;
  }

  const older = (f: FlagEvent, age: number) => clock() - Date.parse(store.lastChecked(f)) > age;
  return {
    run,
    /** Called when flags answer a caller. Never delays that answer. */
    served(flags: FlagEvent[]) {
      const stale = flags.filter(f => older(f, STALE_ON_SERVE_MS) && clock() - (tried.get(f.id) ?? -Infinity) > STALE_ON_SERVE_MS);
      return stale.length ? run(stale).catch(err => console.error('re-check failed:', (err as Error).message)) : undefined;
    },
    sweep: () => run(store.active(clock()).filter(f => older(f, sweepAge(f.type)))),
  };
}

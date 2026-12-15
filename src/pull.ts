// How much of a token's real money left its pools. Only the SOL, stablecoin or JitoSOL side is counted, both for
// what was removed and for what is still held: a pool can price its own token at anything it likes.
import { TRUSTED_QUOTES, T } from './config.ts';
import { MAJORS, currentPrices, type Prices } from './majors.ts';
import { coingecko } from './upstream.ts';
import type { Fetched } from './types.ts';

export const MIN_PULL_USD = 1_000;
const MAX_PER_CALL = 30;

/** The pool side that is real money: trusted, and not the token being judged. */
const realSide = (base: string, quote: string, mint?: string) =>
  TRUSTED_QUOTES.has(quote) && quote !== mint ? 'quote' : TRUSTED_QUOTES.has(base) && base !== mint ? 'base' : null;

/** Net SOL and stablecoins that left in the window ending now, in USD, from raw liquidity events. */
export function netTrustedRemoved(events: any[], now: number, mint?: string, prices: Prices = currentPrices()): number {
  const sum = (events ?? []).reduce((total, e) => {
    const a = e.attributes;
    const at = Date.parse(a.block_timestamp);
    if (at < now - T.pullWindowMin * 60_000 || at > now) return total;
    const side = realSide(a.base_token_address, a.quote_token_address, mint);
    if (!side) return total;
    // A major asset is valued at CoinGecko's coin price, not at the price the pool reported.
    const token = a[`${side}_token_address`], unit = token in MAJORS ? prices[token] : Number(a[`${side}_token_price_in_usd`]);
    const usd = Number(a[`${side}_token_amount`]) * unit;
    return Number.isFinite(usd) ? total + (a.kind === 'remove' ? usd : -usd) : total;
  }, 0);
  return Math.max(0, Math.round(sum));
}

export const pulledPct = (net: number, stillHeld: number) => (net > 0 ? (net / (stillHeld + net)) * 100 : 0);

/** Each pool with the USD value of both sides. */
export const composition = (pools: string[]): Promise<Fetched> =>
  coingecko(`/onchain/networks/solana/pools/multi/${[...new Set(pools)].slice(0, MAX_PER_CALL).join(',')}?include_composition=true`, b => b?.data);

/** Each pool's real side in USD. A pool whose figure is missing is left out. */
export function realDepth(rows: any[], mint: string, prices: Prices = currentPrices()): Map<string, number> {
  return new Map((rows ?? []).flatMap((r): [string, number][] => {
    const held = trustedHeld([r], mint, [], prices);
    return held === null ? [] : [[r.attributes.address, held]];
  }));
}

/** Pools with their real depth, deepest first. Those that cannot be read are not ranked. */
export function byRealDepth<P extends { address: string }>(pools: P[], reserves: Fetched | undefined, mint: string, prices: Prices = currentPrices()): (P & { real: number })[] {
  const real = reserves?.ok ? realDepth(reserves.data, mint, prices) : new Map<string, number>();
  return pools.flatMap(p => (real.has(p.address) ? [{ ...p, real: real.get(p.address)! }] : [])).sort((a, b) => b.real - a.real);
}

/** Real money still held across the pools. Null when any required pool or figure is missing: unknown is not zero. */
export function trustedHeld(rows: any[], mint: string, required: string[] = [], prices: Prices = currentPrices()): number | null {
  const present = new Set((rows ?? []).map(r => r.attributes.address));
  if (required.slice(0, MAX_PER_CALL).some(a => !present.has(a))) return null;
  let total = 0;
  for (const r of rows ?? []) {
    const id = (k: string) => String(r.relationships?.[k]?.data?.id ?? '').replace('solana_', '');
    const side = realSide(id('base_token'), id('quote_token'), mint);
    if (!side) continue;
    // An emptied pool comes with a zero balance and no USD figure: that is a known zero.
    const balance = r.attributes[`${side}_token_balance`];
    const token = id(`${side}_token`);
    // A major asset is valued at CoinGecko's coin price; without that price its pool is unreadable.
    const usd = token in MAJORS
      ? (balance !== null && balance !== undefined && Number(balance) === 0 ? 0 : balance !== null && balance !== undefined && prices[token] > 0 ? Number(balance) * prices[token] : null)
      : r.attributes[`${side}_token_liquidity_usd`] ?? (balance !== null && balance !== undefined && Number(balance) === 0 ? 0 : null);
    if (usd === null || !Number.isFinite(Number(usd))) return null;
    total += Number(usd);
  }
  return total;
}

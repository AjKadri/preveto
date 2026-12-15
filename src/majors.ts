// Large assets that count as real money when a pool is paired with them, valued at CoinGecko's aggregated coin price.
// A pool's own price for them is never used.
import { coingecko } from './upstream.ts';
import type { Fetched } from './types.ts';

export const MAJORS: Record<string, string> = {
  '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh': 'WBTC', cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: 'cbBTC',
  '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs': 'WETH', mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: 'bSOL', jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: 'jupSOL',
  '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm': 'INF',
};
/** USD per whole token, by mint. */
export type Prices = Record<string, number>;

let current: Prices = {}, loadedAt = 0, last: Fetched | null = null;
/** The latest prices read, for callers that do not carry evidence. */
export const currentPrices = (): Prices => current;

/** One call for every major asset, kept for a minute. */
export async function loadPrices(now = Date.now()): Promise<Fetched> {
  if (last?.ok && now - loadedAt < 60_000) return last;
  const f = await coingecko(`/simple/token_price/solana?contract_addresses=${Object.keys(MAJORS).join(',')}&vs_currencies=usd&include_last_updated_at=true`,
    b => Object.fromEntries(Object.entries(b ?? {}).flatMap(([k, v]: [string, any]) => (Number(v?.usd) > 0 ? [[k, Number(v.usd)]] : []))));
  if (f.ok) { current = f.data; loadedAt = now; last = f; }
  return f;
}

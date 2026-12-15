import { USDC, USDT } from './config.ts';
import { trustedPools } from './pools.ts';
import { byRealDepth, composition } from './pull.ts';
import { loadPrices } from './majors.ts';
import { issuerOf } from './issuers.ts';
import { stakeControl } from './stakepool.ts';
import { coingecko, jupiter } from './upstream.ts';
import type { Evidence, Fetched } from './types.ts';

const attrs = (b: any) => b?.data?.attributes;

export async function collect(mint: string, amountUsd: number, agentOutAmount?: string): Promise<Evidence> {
  const net = '/onchain/networks/solana';
  const pay = mint === USDC ? USDT : USDC;
  const units = (usd: number) => String(Math.round(usd * 1e6));
  const smallUsd = amountUsd > 1 ? 1 : amountUsd / 10;

  const [info, page1, page2, holders, quoteSmall, quote] = await Promise.all([
    coingecko(`${net}/tokens/${mint}/info`, attrs),
    coingecko(`${net}/tokens/${mint}/pools?page=1`, b => b?.data),
    coingecko(`${net}/tokens/${mint}/pools?page=2`, b => b?.data),
    coingecko(`${net}/tokens/${mint}/top_holders?holders=20`, attrs),
    jupiter(pay, mint, units(smallUsd)),
    jupiter(pay, mint, units(amountUsd)),
  ]);
  const pools: Fetched = { ...page1, data: page1.ok && page2.ok ? [...page1.data, ...page2.data] : page1.data };
  // A missing page could hide the deep pool, so both must answer.
  pools.ok = page1.ok && page2.ok;
  const top = pools.ok ? trustedPools(pools.data, mint) : [];

  const trades: Record<string, Fetched> = {}, liquidity: Record<string, Fetched> = {};
  const coin = info.ok ? info.data.coingecko_coin_id : null;
  const active = info.ok && [info.data.mint_authority, info.data.freeze_authority].some(v => v && v !== 'no');
  // Which pools are deep is judged on their real side, so that is read before picking pools to look into.
  const [reserves, majorPrices] = await Promise.all([top.length ? composition(top.map(p => p.address)) : undefined, loadPrices()]);
  const prices = majorPrices.ok ? majorPrices.data : {};
  const deepest = byRealDepth(top, reserves, mint, prices);
  const [coinPrice, sellQuote, stakePool] = await Promise.all([
    coin ? coingecko(`/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=usd&include_last_updated_at=true`, b => b) : undefined,
    // A $1 position: selling the full size before owning it can fail on a young bonding curve and prove nothing.
    quoteSmall.ok ? jupiter(mint, pay, quoteSmall.data.outAmount) : undefined,
    active && !issuerOf(mint) ? stakeControl(mint) : undefined,
    ...deepest.slice(0, 2).map(async p => { trades[p.address] = await coingecko(`${net}/pools/${p.address}/trades?include_anomalous=true&per_page=100`, b => b?.data); }),
    ...deepest.slice(0, 3).map(async p => { liquidity[p.address] = await coingecko(`${net}/pools/${p.address}/liquidity_events?per_page=50`, b => b?.data); }),
  ]);

  return { mint, amountUsd, agentOutAmount, info, pools, holders, coinPrice, trades, liquidity, quoteSmall, quote, sellQuote, stakePool, composition: reserves, majorPrices };
}

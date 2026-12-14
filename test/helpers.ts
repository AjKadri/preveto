// SYNTHETIC evidence for unit tests. Not real tokens or real market data.
import { SOL } from '../src/config.ts';
import type { Evidence, Fetched } from '../src/types.ts';

export const NOW = Date.parse('2026-12-13T12:00:00Z');
export const MINT = 'TestMint111111111111111111111111111111111';
export const ok = (data: any): Fetched => ({ ok: true, status: 200, data, source: 'synthetic', fetched_at: new Date(NOW).toISOString() });
export const fail = (status = 500, error = 'boom'): Fetched => ({ ok: false, status, data: { error, errorCode: error }, source: 'synthetic', fetched_at: new Date(NOW).toISOString() });
export const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
export const DAY = 86_400_000;

export const pool = (address: string, reserve: number, ageDays: number, other = SOL) => ({
  attributes: { address, reserve_in_usd: String(reserve), pool_created_at: iso(ageDays * DAY) },
  relationships: { base_token: { data: { id: `solana_${MINT}` } }, quote_token: { data: { id: `solana_${other}` } }, dex: { data: { id: 'pumpswap' } } },
});

/** Both sides of a pool: the SOL side holds `solUsd`; the token side can claim anything. */
export const reserves = (address: string, solUsd: number, tokenUsd = solUsd) => ({
  attributes: { address, quote_token_liquidity_usd: String(solUsd), base_token_liquidity_usd: String(tokenUsd) },
  relationships: { base_token: { data: { id: `solana_${MINT}` } }, quote_token: { data: { id: `solana_${SOL}` } } },
});
/** A liquidity event moving `solUsd` of SOL, plus whatever the pool claims its own token was worth. */
export const liquidity = (kind: string, solUsd: number, msAgo: number, claimedUsd = solUsd * 2) => ({
  attributes: { kind, block_timestamp: iso(msAgo), volume_in_usd: String(claimedUsd), base_token_address: MINT, quote_token_address: SOL, quote_token_amount: String(solUsd / 50), quote_token_price_in_usd: '50' },
});
/** A clean, young-but-not-new token: $50k pool, 10 days old, market price $1, 6 decimals. */
export function evidence(patch: Partial<Evidence> = {}): Evidence {
  // Unless a test says otherwise, every trusted pool is balanced: half of its total is real money.
  const listed = patch.pools ?? ok([pool('P1', 50_000, 10)]);
  const balanced = ok((listed.ok ? listed.data : []).filter((p: any) => p.relationships.quote_token.data.id === `solana_${SOL}` || p.relationships.quote_token.data.id.includes('EPjF'))
    .map((p: any) => reserves(p.attributes.address, Number(p.attributes.reserve_in_usd) / 2)));
  return {
    mint: MINT, amountUsd: 100,
    info: ok({ coingecko_coin_id: 'synthetic', decimals: 6, mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'unknown' }),
    pools: ok([pool('P1', 50_000, 10)]),
    holders: ok({ holders: [{ address: 'A', percentage: '12', label: null }] }),
    coinPrice: ok({ synthetic: { usd: 1, last_updated_at: NOW / 1000 - 30 } }),
    trades: { P1: ok([{ attributes: { block_timestamp: iso(20_000), is_anomalous: false, to_token_address: MINT, price_to_in_usd: '1' } }]) },
    liquidity: { P1: ok([]) },
    composition: balanced,
    quoteSmall: ok({ inAmount: '1000000', outAmount: '1000000' }),
    quote: ok({ inAmount: '100000000', outAmount: '99500000' }),
    sellQuote: ok({ outAmount: '990000' }),
    stakePool: ok(null),
    ...patch,
  };
}
export const established = (patch: Partial<Evidence> = {}) => evidence({ pools: ok([pool('P1', 500_000, 400)]), ...patch });

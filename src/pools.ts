import { TRUSTED_QUOTES } from './config.ts';

export interface Pool { address: string; dex: string; reserve: number; created: number | null; side: 'base' | 'quote'; other: string; sellers?: number; traders?: number }

const id = (p: any, k: string): string => String(p.relationships?.[k]?.data?.id ?? '').replace('solana_', '');

/** Every pool the token is in, from its side. */
export function allPools(data: any[], mint: string): Pool[] {
  return (data ?? []).flatMap((p): Pool[] => {
    const base = id(p, 'base_token'), quote = id(p, 'quote_token');
    if (base !== mint && quote !== mint) return [];
    const reserve = Number(p.attributes.reserve_in_usd);
    const created = Date.parse(p.attributes.pool_created_at ?? '');
    return [{
      address: p.attributes.address, dex: id(p, 'dex'), reserve: Number.isFinite(reserve) ? reserve : 0,
      created: Number.isNaN(created) ? null : created,
      side: base === mint ? 'base' : 'quote', other: base === mint ? quote : base,
      // Who sold the pool's base token; only meaningful when that is this token.
      ...(base === mint ? { sellers: p.attributes.transactions?.h24?.sellers, traders: p.attributes.transactions?.h24?.unique_traders } : {}),
    }];
  });
}

/** Pools paired with a trusted token, deepest first, without duplicates. */
export function trustedPools(data: any[], mint: string): Pool[] {
  const seen = new Set<string>();
  return allPools(data, mint)
    .filter(p => TRUSTED_QUOTES.has(p.other) && !seen.has(p.address) && !!seen.add(p.address))
    .sort((a, b) => b.reserve - a.reserve);
}

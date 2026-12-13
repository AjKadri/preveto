import { readFileSync } from 'node:fs';
const { mints } = JSON.parse(readFileSync(new URL('./issuers.json', import.meta.url), 'utf8'));
const entry = (mint: string): { issuer: string; source: string } | null => (Object.hasOwn(mints, mint) ? mints[mint] : null);
export const issuerOf = (mint: string): string | null => entry(mint)?.issuer ?? null;

/** How we know, in the words a verdict uses. */
export function issuerNote(mint: string): string | null {
  const e = entry(mint);
  if (!e) return null;
  if (e.source.startsWith('CoinGecko /rwas/')) return `known issuer (per CoinGecko RWA data): ${e.issuer}`;
  return `known issuer: ${e.issuer}, ${e.source.startsWith('CoinGecko') ? 'address per CoinGecko listing' : 'address published by the issuer'}`;
}

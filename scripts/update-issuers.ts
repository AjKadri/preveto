// Rebuilds src/issuers.json: mints whose mint/freeze authority is expected. Matched by address, never by symbol.
import { writeFileSync } from 'node:fs';
import { coingecko } from '../src/upstream.ts';

const STABLES = [
  ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Circle (USDC)', 'usd-coin', 'developers.circle.com/stablecoins/usdc-contract-addresses'],
  ['HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr', 'Circle (EURC)', 'euro-coin', 'developers.circle.com/stablecoins/eurc-contract-addresses'],
  ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'Tether (USDT)', 'tether', 'tether.to/en/supported-protocols'],
  ['2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', 'Paxos (PYUSD)', 'paypal-usd', 'CoinGecko platform listing; Paxos docs page not readable by us'],
];
// Tokenized-asset issuers accepted as regulated. CoinGecko lists many more; only these are trusted.
const ISSUERS = ['paxos-ecosystem', 'securitize-ecosystem', 'xstocks-ecosystem', 'ondo-tokenized-assets', 'backpack-securities-ecosystem'];

const out: Record<string, { issuer: string; source: string }> = {};
for (const [mint, issuer, coin, source] of STABLES) {
  const f = await coingecko(`/coins/${coin}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`, b => b);
  if (f.data?.platforms?.solana !== mint) throw new Error(`${coin}: CoinGecko address does not match`);
  out[mint] = { issuer, source };
}
for (const id of ISSUERS) {
  const f = await coingecko(`/rwas/issuers/${id}`, b => b);
  if (!f.ok) throw new Error(`${id}: ${f.status}`);
  for (const t of f.data.tokens ?? []) if (t.platforms?.solana) out[t.platforms.solana] ??= { issuer: f.data.name, source: `CoinGecko /rwas/issuers/${id}` };
}
writeFileSync('src/issuers.json', JSON.stringify({ updatedAt: new Date().toISOString(), mints: out }, null, 1) + '\n');
console.log(Object.keys(out).length, 'mints');

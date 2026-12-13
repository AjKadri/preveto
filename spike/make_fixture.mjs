// Turns the raw scan responses for one pool into a test fixture. Recorded data, not live.
import { readFileSync, writeFileSync } from 'node:fs';
const mint = 'JjrgcvDJffz45qBN7vqgMZukkstqzzNDh6XsS7NP9Yu';
const c = JSON.parse(readFileSync(`data/raw_${mint}.json`));
const f = (r, data) => ({ ok: r.ok, status: r.status, data, source: r.url.replace('https://pro-api.coingecko.com/api/v3', '').split('?')[0], fetched_at: r.fetched_at });
const a = c.r.info.body.data.attributes;
const evidence = {
  mint, amountUsd: 100,
  info: f(c.r.info, { decimals: a.decimals, mint_authority: a.mint_authority, freeze_authority: a.freeze_authority, is_honeypot: a.is_honeypot, coingecko_coin_id: a.coingecko_coin_id }),
  pools: f(c.r.pools, c.r.pools.body.data.map(p => ({ attributes: { address: p.attributes.address, reserve_in_usd: p.attributes.reserve_in_usd, pool_created_at: p.attributes.pool_created_at }, relationships: p.relationships }))),
  holders: f(c.r.holders, c.r.holders.body?.data?.attributes ?? null),
  trades: { [c.pool]: f(c.r.trades, c.r.trades.body.data.slice(0, 20).map(t => ({ attributes: t.attributes }))) },
  liquidity: { [c.pool]: f(c.r.liquidity, c.r.liquidity.body.data) },
  quote: f(c.r.quote, c.r.quote.body),
  quoteSmall: { ok: false, status: 0, data: { errorCode: 'NOT_RECORDED' }, source: 'not recorded', fetched_at: c.r.quote.fetched_at },
};
writeFileSync('test/fixtures/ordilink-recorded.json', JSON.stringify({ label: 'RECORDED mainnet data, 13 Dec 2026 spike scan. Not live.', recordedAt: c.r.liquidity.fetched_at, evidence }, null, 1));

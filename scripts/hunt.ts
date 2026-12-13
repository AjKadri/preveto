// Looks for real examples of one failure at a time on otherwise healthy pools.
import { writeFileSync } from 'node:fs';
import { collect } from '../src/collect.ts';
import { evaluate } from '../src/rules.ts';
import { coingecko } from '../src/upstream.ts';
import { TRUSTED_QUOTES } from '../src/config.ts';

const urls = [1, 2, 3, 4].flatMap(p => [
  `/onchain/networks/solana/new_pools?page=${p}`,
  `/onchain/pools/megafilter?networks=solana&reserve_in_usd_min=20000&pool_created_hour_max=72&sort=h24_volume_usd_desc&page=${p}`,
  `/onchain/pools/megafilter?networks=solana&reserve_in_usd_min=20000&sort=h1_trending&page=${p}`,
]);
const mints = new Set<string>();
for (const u of urls) for (const p of (await coingecko(u, b => b?.data)).data ?? []) {
  const [b, q] = ['base_token', 'quote_token'].map(k => p.relationships[k].data.id.replace('solana_', ''));
  const m = TRUSTED_QUOTES.has(b) ? q : b;
  if (!TRUSTED_QUOTES.has(m)) mints.add(m);
}
const found: Record<string, any[]> = { cannot_sell: [], active_authority: [], quote_above_market: [] };
let n = 0;
for (const mint of mints) {
  if (n >= 220 || Object.values(found).every(v => v.length >= 2)) break;
  n++;
  const v = evaluate(await collect(mint, 100), Date.now());
  const st = (id: string) => v.checks.find(c => c.id === id)!;
  const healthy = st('depth_floor').status === 'pass';
  const hit = (k: string, ids: string[]) => {
    const c = ids.map(st).find(c => c.status === 'decline');
    if (c && healthy && found[k].length < 2) { found[k].push({ mint, message: c.message, depthUsd: v.established.depthUsd, others: v.reasons }); console.log(k, mint, c.message, `depth ${v.established.depthUsd}`, v.reasons.join()); }
  };
  hit('cannot_sell', ['sell_route']); hit('active_authority', ['mint_authority']); hit('quote_above_market', ['market_quote']);
}
writeFileSync('data/hunt.json', JSON.stringify({ ranAt: new Date().toISOString(), checked: n, found }, null, 1));
console.log('checked', n, Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])));

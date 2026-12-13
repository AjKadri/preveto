// Waits for a real quote-above-market moment and records the full evidence, since it does not last.
import { writeFileSync } from 'node:fs';
import { collect } from '../src/collect.ts';
import { evaluate } from '../src/rules.ts';
import { coingecko } from '../src/upstream.ts';
import { TRUSTED_QUOTES } from '../src/config.ts';

const tried = new Set<string>();
for (let round = 0; round < 6 && tried.size < 200; round++) {
  for (const u of ['/onchain/networks/solana/new_pools?page=1', '/onchain/pools/megafilter?networks=solana&reserve_in_usd_min=2000&sort=m5_trending&page=1']) {
    for (const p of (await coingecko(u, b => b?.data)).data ?? []) {
      const [b, q] = ['base_token', 'quote_token'].map(k => p.relationships[k].data.id.replace('solana_', ''));
      const mint = TRUSTED_QUOTES.has(b) ? q : b;
      if (TRUSTED_QUOTES.has(mint) || tried.has(mint)) continue;
      tried.add(mint);
      const evidence = await collect(mint, 100), now = Date.now(), v = evaluate(evidence, now);
      const c = v.checks.find(c => c.id === 'market_quote')!;
      if (c.status !== 'decline' || v.checks.find(c => c.id === 'depth_floor')!.status !== 'pass') continue;
      writeFileSync('test/fixtures/quote-high-recorded.json', JSON.stringify({ label: `RECORDED mainnet data, ${new Date(now).toISOString()}. Not live.`, recordedAt: new Date(now).toISOString(), evidence }));
      console.log(mint, c.message, '| depth', v.established.depthUsd, '|', v.checks.find(c => c.id === 'market_price')!.message, '| tried', tried.size);
      process.exit(0);
    }
  }
}
console.log('no case found after', tried.size);

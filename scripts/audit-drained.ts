// Re-tests every active drained_pool flag with the live-quote test: a $100 buy under the impact limit and a $1 sell-back.
// A flag that passes is cleared with a record saying why; history is kept. Anything that cannot be read is kept.
//   node scripts/audit-drained.ts          decide and save (safe while the server runs)
//   node scripts/audit-drained.ts --apply  write the clear records (stop the server first, it owns the store)
import { readFileSync, writeFileSync } from 'node:fs';
import { T } from '../src/config.ts';
import { FlagStore } from '../src/flags.ts';
import { quotesAgree } from '../src/refresh.ts';
import { jupiter } from '../src/upstream.ts';
import type { Check } from '../src/types.ts';

const FILE = 'data/audit-drained.json';
const store = new FlagStore();
const open = () => store.active(Date.now()).filter(f => f.type === 'drained_pool');
type Decision = { id: string; mint: string; clear: boolean; check?: Check };

if (process.argv.includes('--apply')) {
  const decisions: Decision[] = JSON.parse(readFileSync(FILE, 'utf8'));
  const flags = new Map(open().map(f => [f.id, f]));
  let cleared = 0;
  for (const d of decisions) if (d.clear && flags.has(d.id)) { store.clear(flags.get(d.id)!, [d.check!], Date.now()); cleared++; }
  console.log(`cleared ${cleared}; active drained_pool flags now ${open().length}`);
} else {
  const flags = open(), decisions: Decision[] = [];
  for (const f of flags) {
    let q = null;
    for (let tries = 0; tries < 3 && !q; tries++) { q = await quotesAgree({ quote: jupiter }, f.mint).catch(() => null); if (!q) await new Promise(r => setTimeout(r, 1500)); }
    decisions.push(q ? { id: f.id, mint: f.mint, clear: true, check: { id: 'depth_floor', status: 'pass', message: `re-checked: CoinGecko pool data disagrees with live quotes; a $100 buy has ${q.impactPct}% price impact and a $1 position sells back at ${q.sellBackPct}%`, value: q.impactPct, threshold: T.maxImpactPct, source: q.fetched.source.split('?')[0], fetched_at: q.fetched.fetched_at } } : { id: f.id, mint: f.mint, clear: false });
    await new Promise(r => setTimeout(r, 600));
    if (decisions.length % 25 === 0) console.log(`tested ${decisions.length} of ${flags.length}`);
  }
  writeFileSync(FILE, JSON.stringify(decisions));
  console.log(`active drained_pool flags ${flags.length}; pass the quote test (to clear) ${decisions.filter(d => d.clear).length}; keep ${decisions.filter(d => !d.clear).length}`);
}

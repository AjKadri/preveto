// Re-checks every active pull flag against the current rule: SOL and stablecoins removed, against SOL and
// stablecoins still held. History is kept: a flag that no longer qualifies gets a "clear" record after it.
//   node scripts/recheck-pulls.ts          decide, and save the decisions (safe while the server runs)
//   node scripts/recheck-pulls.ts --apply  write the clear records (stop the server first, it owns the store)
// A flag is cleared only on evidence. Anything that cannot be read is kept.
import { readFileSync, writeFileSync } from 'node:fs';
import { T } from '../src/config.ts';
import { FlagStore, type FlagEvent } from '../src/flags.ts';
import { trustedPools } from '../src/pools.ts';
import { MIN_PULL_USD, composition, netTrustedRemoved, pulledPct, trustedHeld } from '../src/pull.ts';
import { coingecko } from '../src/upstream.ts';
import type { Check } from '../src/types.ts';

const FILE = 'data/recheck-pulls.json';
type Decision = { id: string; clear: boolean; why: string; check?: Check };
const store = new FlagStore();
const open = () => store.active(Date.now()).filter(f => f.type === 'liquidity_pulled');

async function judge(f: FlagEvent): Promise<Decision> {
  const keep = (why: string): Decision => ({ id: f.id, clear: false, why });
  const pool = f.checks.flatMap(c => [c.message.match(/from pool (\S+)$/)?.[1], c.source?.match(/pools\/(\w+)\/liquidity_events/)?.[1]]).find(Boolean);
  if (!pool) return keep('unknown: no pool recorded');
  let removed = f.trustedUsd;
  if (removed === undefined) {
    const events = await coingecko(`/onchain/networks/solana/pools/${pool}/liquidity_events?per_page=50`, b => b?.data);
    const at = Date.parse(f.at);
    // Only trust the answer if the events still reach back to the time of the catch.
    if (!events.ok || !events.data.some((e: any) => Date.parse(e.attributes.block_timestamp) <= at)) return keep('unknown: the events of that hour are gone');
    removed = netTrustedRemoved(events.data, at, f.mint);
  }
  const pools = await coingecko(`/onchain/networks/solana/tokens/${f.mint}/pools`, b => b?.data);
  if (!pools.ok && pools.status !== 404) return keep('unknown: pools unavailable');
  const others = (pools.ok ? trustedPools(pools.data, f.mint) : []).map(p => p.address).filter(a => a !== pool);
  const reserves = await composition([pool, ...others]);
  const held = reserves.ok ? trustedHeld(reserves.data, f.mint, others) : null;
  if (held === null) return keep('unknown: reserves unavailable');
  const pct = Number(pulledPct(removed, held).toFixed(1));
  if (removed >= MIN_PULL_USD && pct > T.maxPullPct) return keep('still qualifies');
  const message = `re-checked on SOL and stablecoins only: $${removed.toLocaleString('en-US')} removed is ${pct}% of what the token's pools held`;
  return { id: f.id, clear: true, why: removed < MIN_PULL_USD ? `under $${MIN_PULL_USD} of real money removed` : 'share of pools under the limit', check: { id: 'liquidity_pull', status: 'pass', message, value: pct, threshold: T.maxPullPct, source: reserves.source.split('?')[0], fetched_at: reserves.fetched_at } };
}

const tally = (decisions: Decision[]) => decisions.reduce<Record<string, number>>((m, d) => ((m[d.why] = (m[d.why] ?? 0) + 1), m), {});

if (process.argv.includes('--apply')) {
  const decisions: Decision[] = JSON.parse(readFileSync(FILE, 'utf8'));
  const flags = new Map(open().map(f => [f.id, f]));
  let cleared = 0;
  for (const d of decisions) if (d.clear && flags.has(d.id)) { store.clear(flags.get(d.id)!, [d.check!], Date.now()); cleared++; }
  console.log(`cleared ${cleared}; active pull flags now ${open().length}`);
} else {
  const flags = open(), decisions: Decision[] = [];
  for (let i = 0; i < flags.length; i += 5) {
    decisions.push(...await Promise.all(flags.slice(i, i + 5).map(judge)));
    if (i % 100 === 0) console.log(`checked ${decisions.length} of ${flags.length}`);
  }
  writeFileSync(FILE, JSON.stringify(decisions));
  console.log(`active pull flags ${flags.length}; to clear ${decisions.filter(d => d.clear).length}`, tally(decisions));
}

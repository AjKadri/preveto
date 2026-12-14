// What happened afterwards to every token the demo agent bought or refused. Each snapshot measures all of them the
// same way, at the same time: nothing is picked out. Paper trading: only quotes are asked for, nothing is signed.
//   node scripts/outcomes.ts <agent log.jsonl> <out dir> <name=ISO time> ...
// Takes each snapshot when its time comes (at once if it has passed), saves it, and exits after the last.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { USDC } from '../src/config.ts';
import { trustedPools } from '../src/pools.ts';
import { composition, trustedHeld } from '../src/pull.ts';
import { coingecko, jupiter } from '../src/upstream.ts';

const NO_ROUTE = /NOT_TRADABLE|NO_ROUTE|COULD_NOT_FIND_ANY_ROUTE/;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const [logPath, dir, ...times] = process.argv.slice(2);

interface Decision { at: string; mint: string; name: string; action: string; verdict: string | null; quotedOutAmount: string | null }
export interface Row { mint: string; name: string; action: string; verdict: string | null; decidedAt: string; hoursSince: number; realUsd: number | null; sellable: boolean | null; exitUsd: number | null; priceChangePct: number | null }

const route = (q: Awaited<ReturnType<typeof jupiter>>) => (q.ok && Number(q.data.outAmount) > 0 ? String(q.data.outAmount) : NO_ROUTE.test(String(q.data?.errorCode ?? '')) ? null : undefined);

async function measure(d: Decision): Promise<Row> {
  const pools = await coingecko(`/onchain/networks/solana/tokens/${d.mint}/pools`, b => b?.data);
  let realUsd: number | null = null;
  if (pools.ok || pools.status === 404) {
    const addresses = pools.ok ? trustedPools(pools.data, d.mint).map(p => p.address) : [];
    const reserves = addresses.length ? await composition(addresses) : null;
    const held = !reserves ? 0 : reserves.ok ? trustedHeld(reserves.data, d.mint) : null;
    realUsd = held === null ? null : Math.round(held);
  }
  // Without a quote at the time of the decision there is no $100 position to value, only whether a route exists.
  let amount = d.quotedOutAmount;
  const now = await jupiter(USDC, d.mint, '100000000');
  const outNow = route(now);
  if (!amount) { const small = route(await jupiter(USDC, d.mint, '1000000')); amount = small ?? null; }
  const sell = amount ? route(await jupiter(d.mint, USDC, amount)) : outNow === null ? null : undefined;
  return {
    mint: d.mint, name: d.name, action: d.action, verdict: d.verdict, decidedAt: d.at,
    hoursSince: Number(((Date.now() - Date.parse(d.at)) / 3_600_000).toFixed(1)), realUsd,
    sellable: sell === undefined ? null : sell !== null,
    exitUsd: d.quotedOutAmount && sell !== undefined ? Number((Number(sell ?? 0) / 1e6).toFixed(2)) : null,
    priceChangePct: d.quotedOutAmount && outNow ? Number(((Number(d.quotedOutAmount) / Number(outNow) - 1) * 100).toFixed(1)) : null,
  };
}

const GROUPS: [string, (r: Row) => boolean][] = [
  ['paper bought (APPROVE)', r => r.action === 'paper_buy'], ['refused: DECLINE', r => r.action !== 'paper_buy' && r.verdict === 'DECLINE'],
  ['refused: REVIEW', r => r.action !== 'paper_buy' && r.verdict === 'REVIEW'],
];
/** Counts only, each with the number that could be measured. */
export function summarise(rows: Row[]) {
  return GROUPS.map(([group, is]) => {
    const g = rows.filter(is);
    const count = <K extends keyof Row>(key: K, test: (v: number) => boolean) => `${g.filter(r => r[key] !== null && test(Number(r[key]))).length} of ${g.filter(r => r[key] !== null).length}`;
    return {
      group, tokens: g.length,
      cannotSellBack: count('sellable', v => v === 0), realLiquidityUnder1000: count('realUsd', v => v < 1000),
      hundredDollarsNowWorthUnder50: count('exitUsd', v => v < 50), hundredDollarsNowWorth90OrMore: count('exitUsd', v => v >= 90),
      priceDownOverHalf: count('priceChangePct', v => v < -50), priceUpOverHalf: count('priceChangePct', v => v > 50),
    };
  });
}

if (import.meta.main) {
  const decisions: Decision[] = readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.type === 'decision');
  mkdirSync(dir, { recursive: true });
  for (const [name, at] of times.map(t => t.split('='))) {
    const file = join(dir, `${name}.json`);
    if (existsSync(file)) continue;
    while (Date.now() < Date.parse(at)) await sleep(Math.min(60_000, Date.parse(at) - Date.now()));
    const rows: Row[] = [];
    // One token at a time: the quote service is shared with the live checks.
    for (const d of decisions) {
      try { rows.push(await measure(d)); } catch (err) { console.error(d.mint, (err as Error).message); }
      await sleep(700);
    }
    const snapshot = { name, takenAt: new Date().toISOString(), tokens: decisions.length, measured: rows.length, summary: summarise(rows), rows };
    writeFileSync(file, JSON.stringify(snapshot));
    console.log(JSON.stringify({ name, takenAt: snapshot.takenAt, measured: rows.length, summary: snapshot.summary }, null, 1));
  }
}

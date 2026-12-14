// Demo agent. PAPER TRADING: it quotes real trades on live mainnet data and records what it would have bought.
// It holds no wallet and signs nothing. It asks Preveto before every buy and acts only on a signed APPROVE.
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { PUBLIC_URL, SOL, TRUSTED_QUOTES, USDC } from './config.ts';
import { canonical } from './sign.ts';
import { coingecko, jupiter } from './upstream.ts';
import type { SignedVerdict } from './types.ts';

const MAX_VERDICT_AGE_MS = 60_000;

export interface Decision { action: 'paper_buy' | 'refused' | 'skipped'; why: string[] }
export interface Planned { mint: string; amountUsd: number; outAmount: string | null; cashUsd: number }

export function signedBy(v: SignedVerdict, key: KeyObject): boolean {
  if (typeof v?.signature?.value !== 'string') return false;
  const { signature, ...body } = v;
  return verify(null, Buffer.from(canonical(body)), key, Buffer.from(signature.value, 'base64'));
}

/** Anything other than a fresh, signed APPROVE for exactly this trade means no trade. */
export function decide(plan: Planned, v: SignedVerdict | null, key: KeyObject, now: number): Decision {
  const refuse = (...why: string[]): Decision => ({ action: 'refused', why });
  if (!v) return refuse('no verdict from the service');
  if (!signedBy(v, key)) return refuse('signature does not match the service key');
  if (v.mint !== plan.mint || v.amountUsd !== plan.amountUsd) return refuse('verdict is for a different trade');
  if (!(now - Date.parse(v.checkedAt) <= MAX_VERDICT_AGE_MS)) return refuse('verdict is too old');
  if (v.verdict !== 'APPROVE') {
    const reasons = v.checks.filter(c => c.status === 'decline' || c.status === 'review').map(c => c.message);
    return refuse(...(reasons.length ? reasons : [`${v.verdict} without a stated reason`]));
  }
  if (!plan.outAmount) return { action: 'skipped', why: ['no quote to fill'] };
  if (plan.cashUsd < plan.amountUsd) return { action: 'skipped', why: ['paper budget used up'] };
  return { action: 'paper_buy', why: [] };
}

interface Candidate { mint: string; pool: string; name: string; list: string }
const LISTS: [string, string][] = [
  ['trending', '/onchain/networks/solana/trending_pools?page=1'],
  ['new', '/onchain/networks/solana/new_pools?page=1'],
  ['top volume', '/onchain/networks/solana/pools?sort=h24_volume_usd_desc&page=1'],
];

/** What an agent might want to buy: the token of each listed pool, taking one from each list in turn. */
export function candidates(lists: { list: string; pools: any[] }[], seen: Set<string>): Candidate[] {
  const perList = lists.map(({ list, pools }) => pools.flatMap((p): Candidate[] => {
    const [b, q] = ['base_token', 'quote_token'].map(k => String(p.relationships?.[k]?.data?.id ?? '').replace('solana_', ''));
    const mint = TRUSTED_QUOTES.has(b) ? q : b;
    return mint && !TRUSTED_QUOTES.has(mint) && mint !== SOL ? [{ mint, pool: p.attributes.address, name: p.attributes.name, list }] : [];
  }));
  const out: Candidate[] = [], taken = new Set(seen);
  for (let i = 0; perList.some(l => i < l.length); i++) for (const l of perList) {
    const c = l[i];
    if (c && !taken.has(c.mint)) { taken.add(c.mint); out.push(c); }
  }
  return out;
}

async function run() {
  const service = (process.env.SERVICE_URL || PUBLIC_URL).replace(/\/$/, '');
  const minutes = Number(process.env.AGENT_MINUTES || 60), everySec = Number(process.env.AGENT_EVERY_SEC || 20);
  const tradeUsd = Number(process.env.TRADE_USD || 100), budgetUsd = Number(process.env.BUDGET_USD || 2_000);
  const started = Date.now(), until = started + minutes * 60_000;
  const file = `data/agent/run-${new Date(started).toISOString().replace(/[:.]/g, '-')}.jsonl`;
  mkdirSync('data/agent', { recursive: true });
  const log = (entry: object) => appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');

  const { publicKey } = await (await fetch(`${service}/pubkey`)).json() as { publicKey: string };
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  const seen = new Set<string>(), count = { considered: 0, paper_buy: 0, refused: 0, skipped: 0 };
  let cashUsd = budgetUsd, queue: Candidate[] = [], listedAt = 0;
  const summary = () => ({ type: 'summary', mode: 'paper trading', startedAt: new Date(started).toISOString(), minutes: Number(((Date.now() - started) / 60_000).toFixed(1)), ...count, budgetUsd, spentUsd: budgetUsd - cashUsd });

  log({ type: 'start', mode: 'paper trading', service, publicKey, minutes, everySec, tradeUsd, budgetUsd });
  console.log(`PAPER TRADING demo agent: ${minutes} min, $${tradeUsd} per trade, log ${file}`);
  const stop = () => { log(summary()); console.log(JSON.stringify(summary())); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  while (Date.now() < until) {
    const turn = Date.now();
    try {
      if (!queue.length || turn - listedAt > 5 * 60_000) {
        const lists = await Promise.all(LISTS.map(async ([list, path]) => {
          const f = await coingecko(path, b => b?.data);
          if (!f.ok) log({ type: 'error', what: `list ${list} unavailable (HTTP ${f.status})` });
          return { list, pools: f.ok ? f.data : [] };
        }));
        queue = candidates(lists, seen);
        listedAt = turn;
      }
      const c = queue.shift();
      if (c) {
        seen.add(c.mint);
        const quote = await jupiter(USDC, c.mint, String(tradeUsd * 1e6));
        const outAmount: string | null = quote.ok && quote.data.outAmount && quote.data.outAmount !== '0' ? quote.data.outAmount : null;
        const asked = performance.now();
        let verdict: SignedVerdict | null = null, error: string | undefined;
        try {
          const r = await fetch(`${service}/check`, { method: 'POST', body: JSON.stringify({ mint: c.mint, amountUsd: tradeUsd, ...(outAmount ? { quoteOutAmount: outAmount } : {}) }), signal: AbortSignal.timeout(30_000) });
          if (r.ok) verdict = await r.json() as SignedVerdict; else error = `HTTP ${r.status}`;
        } catch (err) { error = (err as Error).name; }
        const d = decide({ mint: c.mint, amountUsd: tradeUsd, outAmount, cashUsd }, verdict, key, Date.now());
        if (d.action === 'paper_buy') cashUsd -= tradeUsd;
        count.considered++; count[d.action]++;
        log({ type: 'decision', ...c, action: d.action, why: d.why, verdict: verdict?.verdict ?? null, verdictId: verdict?.id ?? null, link: verdict?.id ? `${PUBLIC_URL}/app/v/${verdict.id}` : null, fromNetwork: !!verdict?.network, ms: Math.round(performance.now() - asked), amountUsd: tradeUsd, quotedOutAmount: outAmount, cashUsd, error });
        console.log(`${d.action.toUpperCase()} ${c.name} ${c.mint}${verdict ? ` [${verdict.verdict}${verdict.network ? ', from network' : ''}]` : ''}${d.why.length ? `: ${d.why.join('; ')}` : ''}`);
      }
    } catch (err) {
      log({ type: 'error', what: (err as Error).message });
      console.error('agent:', (err as Error).message);
    }
    await new Promise(r => setTimeout(r, Math.max(0, everySec * 1000 - (Date.now() - turn))));
  }
  log(summary());
  console.log(JSON.stringify(summary()));
}

if (import.meta.main) await run();

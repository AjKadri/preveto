import { createHash, randomBytes, type KeyObject } from 'node:crypto';
import { createVerdictStore } from './verdicts.ts';
import { ATTRIBUTION, DEFAULT_AMOUNT_USD, FRESHNESS_MS, SERVICE_NAME } from './config.ts';
import { collect } from './collect.ts';
import { CHECK_IDS, TX_CHECK_IDS, evaluate } from './rules.ts';
import { simulate } from './simulate.ts';
import { canonical, signVerdict } from './sign.ts';
import { FlagStore, shownChecks, type FlagEvent } from './flags.ts';
import type { Check, SignedVerdict, Verdict } from './types.ts';

export const REVIEW_NOTICE = 'Preveto can’t confirm this trade is safe to make automatically. It doesn’t mean the token has rugged. Each reason says what is missing.';
export const DECLINE_NOTICE = 'Preveto advises against making this trade now. It doesn’t mean the token has rugged.';
export class BadRequest extends Error {}
export interface CheckRequest { mint: string; amountUsd: number; quoteOutAmount?: string; fresh?: boolean; transaction?: string; owner?: string }

export function parseRequest(body: any): CheckRequest {
  const { mint, amountUsd = DEFAULT_AMOUNT_USD, quoteOutAmount, fresh, transaction, owner } = body ?? {};
  if (typeof mint !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new BadRequest('mint must be a Solana token address');
  if (typeof amountUsd !== 'number' || !(amountUsd >= 1 && amountUsd <= 10_000_000)) throw new BadRequest('amountUsd must be a number from 1 to 10000000');
  if (quoteOutAmount !== undefined && !(typeof quoteOutAmount === 'string' && /^[1-9]\d{0,29}$/.test(quoteOutAmount))) throw new BadRequest('quoteOutAmount must be a positive integer string in token base units');
  if (fresh !== undefined && typeof fresh !== 'boolean') throw new BadRequest('fresh must be true or false');
  if (transaction !== undefined && !(typeof transaction === 'string' && transaction.length <= 2_200 && /^[A-Za-z0-9+/]+={0,2}$/.test(transaction))) throw new BadRequest('transaction must be a base64 Solana transaction (up to 1,232 bytes)');
  if (owner !== undefined && !(typeof owner === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(owner))) throw new BadRequest('owner must be a Solana wallet address');
  if ((transaction === undefined) !== (owner === undefined)) throw new BadRequest('send transaction and owner together');
  return { mint, amountUsd, quoteOutAmount, ...(fresh ? { fresh: true } : {}), ...(transaction ? { transaction, owner } : {}) };
}

export function createChecker(key: KeyObject, gather = collect, clock = Date.now, store = new FlagStore(null), onServed: (fromNetwork: boolean, ms: number) => void = () => {}, verdicts = createVerdictStore(), onFlagsServed: (flags: FlagEvent[]) => void = () => {}, simulator: typeof simulate = simulate) {
  const issue = (body: Omit<Verdict, 'id'>): SignedVerdict => {
    const signed = signVerdict({ ...body, ...(body.verdict === 'DECLINE' ? { notice: DECLINE_NOTICE } : body.verdict === 'REVIEW' ? { notice: REVIEW_NOTICE } : {}), id: randomBytes(9).toString('base64url') }, key);
    verdicts.save(signed);
    return signed;
  };
  const recent = new Map<string, { at: number; mint: string; result: Promise<SignedVerdict> }>();

  /** Answer straight from the network: no upstream calls, the original evidence. */
  function fromFlags(req: CheckRequest, requestHash: string, flags: FlagEvent[]): SignedVerdict {
    const shown = flags.flatMap(shownChecks);
    // The answer stops at the declined checks; the rest are listed, so nothing looks skipped by accident.
    const ran = new Set(shown.map(c => c.id));
    const skipped: Check[] = [...CHECK_IDS, ...(req.transaction ? TX_CHECK_IDS : [])].filter(id => !ran.has(id)).map(id => ({ id, status: 'not_run', message: 'not run: already declined', value: null, threshold: null, source: null, fetched_at: null }));
    const checks = [...shown, ...skipped];
    return issue({
      service: SERVICE_NAME, version: 1, source: 'network', requestHash, attribution: ATTRIBUTION,
      verdict: 'DECLINE', mint: req.mint, amountUsd: req.amountUsd, checkedAt: new Date(clock()).toISOString(),
      established: { is: false, depthUsd: null, ageDays: null, dex: null, pool: null },
      reasons: [...new Set(shown.map(c => c.id))], checks, network: { flags: flags.map(f => store.describe(f)) },
    });
  }

  async function run(req: CheckRequest, requestHash: string, record = true): Promise<SignedVerdict> {
    let body: Omit<Verdict, 'id' | 'service' | 'version' | 'requestHash' | 'attribution' | 'source'>;
    try {
      const before = req.fresh ? store.active(clock(), req.mint) : [];
      const evidence = await gather(req.mint, req.amountUsd, req.quoteOutAmount);
      body = evaluate(evidence, clock(), req.transaction ? await simulator(req.transaction, req.owner!) : undefined);
      if (record) {
        // A warning of this type that had expired, raised again by this check, is said to be re-raised.
        const everFlagged = new Set(store.events.filter(e => e.kind === 'flag' && e.mint === req.mint).map(e => e.type));
        const open = new Set(store.active(clock(), req.mint).map(f => f.type));
        const before = store.events.length;
        const raised = store.record({ ...body, requestHash }, clock()).filter(f => f.seq > before && everFlagged.has(f.type) && !open.has(f.type));
        if (raised.length) {
          body.reraised = [...new Set(raised.map(f => f.type))];
          body.checks.push({ id: 'flag_reraised', status: 'info', message: `re-raised: a ${body.reraised.map(t => t.replaceAll('_', ' ')).join(', ')} warning on this token had expired, and this check found the problem again`, value: body.reraised.length, threshold: null, source: null, fetched_at: null });
        }
      }
      if (before.length) {
        // The caller asked past the network. Warnings this check disproves are cleared; the rest are named.
        const { kept } = store.recheck(body, clock());
        const open = kept.filter(f => before.some(b => b.id === f.id));
        if (open.length) body.checks.push({ id: 'network_flags', status: 'info', message: `${open.length} network warning${open.length > 1 ? 's' : ''} still open on this token: ${open.map(f => `${f.type.replaceAll('_', ' ')}, raised ${f.at}`).join('; ')}`, value: open.length, threshold: null, source: null, fetched_at: null });
      }
    } catch (err) {
      console.error('check failed:', (err as Error).message);
      body = {
        verdict: 'REVIEW', mint: req.mint, amountUsd: req.amountUsd, checkedAt: new Date(clock()).toISOString(),
        established: { is: false, depthUsd: null, ageDays: null, dex: null, pool: null },
        reasons: ['internal_error'],
        checks: [{ id: 'internal_error', status: 'review', message: 'the check could not be completed', value: null, threshold: null, source: null, fetched_at: null }],
      };
      recent.delete(requestHash);
    }
    return issue({ service: SERVICE_NAME, version: 1, source: 'fresh', requestHash, attribution: ATTRIBUTION, ...body });
  }

  const rechecked = new Map<string, number>();

  /** Fresh look that may end flags. At most once a minute per token. */
  async function recheck(input: unknown) {
    const { mint } = parseRequest(input);
    const now = clock();
    if (now - (rechecked.get(mint) ?? -Infinity) < 60_000) throw new BadRequest('this token was re-checked less than a minute ago');
    rechecked.set(mint, now);
    const verdict = await run({ mint, amountUsd: DEFAULT_AMOUNT_USD }, createHash('sha256').update(`recheck:${mint}:${now}`).digest('hex'), false);
    const { cleared, kept } = store.recheck(verdict, clock());
    store.record(verdict, clock());
    for (const [k, v] of recent) if (v.mint === mint) recent.delete(k);
    return { cleared: cleared.map(f => store.describe(f)), stillFlagged: store.active(clock(), mint).map(f => store.describe(f)), keptCount: kept.length, verdict };
  }

  /** Flags answer first. Otherwise the same request within the freshness window returns the same verdict. */
  const check = (input: unknown): Promise<SignedVerdict> => {
    const req = parseRequest(input);
    const requestHash = createHash('sha256').update(canonical(req)).digest('hex');
    const now = clock();
    const flags = req.fresh ? [] : store.active(now, req.mint);
    const started = performance.now();
    if (flags.length) {
      const answer = fromFlags(req, requestHash, flags);
      onServed(true, performance.now() - started);
      queueMicrotask(() => onFlagsServed(flags));
      return Promise.resolve(answer);
    }
    for (const [k, v] of recent) if (now - v.at > FRESHNESS_MS) recent.delete(k);
    const hit = recent.get(requestHash);
    if (hit) return hit.result;
    void Promise.resolve().then(() => onServed(false, 0));
    const result = run(req, requestHash);
    recent.set(requestHash, { at: now, mint: req.mint, result });
    return result;
  };

  /** A paid check's verdict: the answer for this request, signed again with the payment inside it. */
  const paid = async (input: unknown, payment: NonNullable<Verdict['payment']>): Promise<SignedVerdict> => {
    const { signature: _s, id: _i, ...body } = await check(input);
    return issue({ ...body, payment });
  };

  return Object.assign(check, { recheck, paid, store, verdicts });
}

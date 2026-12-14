import { createHash, randomBytes, type KeyObject } from 'node:crypto';
import { createVerdictStore } from './verdicts.ts';
import { ATTRIBUTION, DEFAULT_AMOUNT_USD, FRESHNESS_MS, SERVICE_NAME } from './config.ts';
import { collect } from './collect.ts';
import { evaluate } from './rules.ts';
import { canonical, signVerdict } from './sign.ts';
import { FlagStore, publicFlag, shownChecks, type FlagEvent } from './flags.ts';
import type { SignedVerdict, Verdict } from './types.ts';

export class BadRequest extends Error {}
export interface CheckRequest { mint: string; amountUsd: number; quoteOutAmount?: string }

export function parseRequest(body: any): CheckRequest {
  const { mint, amountUsd = DEFAULT_AMOUNT_USD, quoteOutAmount } = body ?? {};
  if (typeof mint !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new BadRequest('mint must be a Solana token address');
  if (typeof amountUsd !== 'number' || !(amountUsd >= 1 && amountUsd <= 10_000_000)) throw new BadRequest('amountUsd must be a number from 1 to 10000000');
  if (quoteOutAmount !== undefined && !(typeof quoteOutAmount === 'string' && /^[1-9]\d{0,29}$/.test(quoteOutAmount))) throw new BadRequest('quoteOutAmount must be a positive integer string in token base units');
  return { mint, amountUsd, quoteOutAmount };
}

export function createChecker(key: KeyObject, gather = collect, clock = Date.now, store = new FlagStore(null), onServed: (fromNetwork: boolean, ms: number) => void = () => {}, verdicts = createVerdictStore()) {
  const issue = (body: Omit<Verdict, 'id'>): SignedVerdict => {
    const signed = signVerdict({ ...body, id: randomBytes(9).toString('base64url') }, key);
    verdicts.save(signed);
    return signed;
  };
  const recent = new Map<string, { at: number; mint: string; result: Promise<SignedVerdict> }>();

  /** Answer straight from the network: no upstream calls, the original evidence. */
  function fromFlags(req: CheckRequest, requestHash: string, flags: FlagEvent[]): SignedVerdict {
    const checks = flags.flatMap(shownChecks);
    return issue({
      service: SERVICE_NAME, version: 1, requestHash, attribution: ATTRIBUTION,
      verdict: 'DECLINE', mint: req.mint, amountUsd: req.amountUsd, checkedAt: new Date(clock()).toISOString(),
      established: { is: false, depthUsd: null, ageDays: null, dex: null, pool: null },
      reasons: [...new Set(checks.map(c => c.id))], checks, network: { flags: flags.map(publicFlag) },
    });
  }

  async function run(req: CheckRequest, requestHash: string, record = true): Promise<SignedVerdict> {
    let body: Omit<Verdict, 'id' | 'service' | 'version' | 'requestHash' | 'attribution'>;
    try {
      body = evaluate(await gather(req.mint, req.amountUsd, req.quoteOutAmount), clock());
      if (record) store.record({ ...body, requestHash }, clock());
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
    return issue({ service: SERVICE_NAME, version: 1, requestHash, attribution: ATTRIBUTION, ...body });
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
    return { cleared: cleared.map(publicFlag), stillFlagged: store.active(clock(), mint).map(publicFlag), keptCount: kept.length, verdict };
  }

  /** Flags answer first. Otherwise the same request within the freshness window returns the same verdict. */
  const check = (input: unknown): Promise<SignedVerdict> => {
    const req = parseRequest(input);
    const requestHash = createHash('sha256').update(canonical(req)).digest('hex');
    const now = clock();
    const flags = store.active(now, req.mint);
    const started = performance.now();
    if (flags.length) {
      const answer = fromFlags(req, requestHash, flags);
      onServed(true, performance.now() - started);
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

  return Object.assign(check, { recheck, store, verdicts });
}

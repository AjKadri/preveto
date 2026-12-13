import { createHash, type KeyObject } from 'node:crypto';
import { ATTRIBUTION, DEFAULT_AMOUNT_USD, FRESHNESS_MS, SERVICE_NAME } from './config.ts';
import { collect } from './collect.ts';
import { evaluate } from './rules.ts';
import { canonical, signVerdict } from './sign.ts';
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

export function createChecker(key: KeyObject, gather = collect, clock = Date.now) {
  const recent = new Map<string, { at: number; result: Promise<SignedVerdict> }>();

  async function run(req: CheckRequest, requestHash: string): Promise<SignedVerdict> {
    let body: Omit<Verdict, 'service' | 'version' | 'requestHash' | 'attribution'>;
    try {
      body = evaluate(await gather(req.mint, req.amountUsd, req.quoteOutAmount), clock());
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
    return signVerdict({ service: SERVICE_NAME, version: 1, requestHash, attribution: ATTRIBUTION, ...body }, key);
  }

  /** Same request within the freshness window returns the same stored verdict. */
  return (input: unknown): Promise<SignedVerdict> => {
    const req = parseRequest(input);
    const requestHash = createHash('sha256').update(canonical(req)).digest('hex');
    const now = clock();
    for (const [k, v] of recent) if (now - v.at > FRESHNESS_MS) recent.delete(k);
    const hit = recent.get(requestHash);
    if (hit) return hit.result;
    const result = run(req, requestHash);
    recent.set(requestHash, { at: now, result });
    return result;
  };
}

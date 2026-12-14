// The shared network: an append-only log of typed flags. Each record is hashed, so history can be anchored.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonical } from './sign.ts';
import { T } from './config.ts';
import type { Check, Verdict } from './types.ts';

export type FlagType = 'liquidity_pulled' | 'drained_pool' | 'cannot_sell' | 'active_authority' | 'quote_above_market';
const MIN = 60_000, HOUR = 3_600_000;

export interface FlagEvent {
  seq: number; kind: 'flag' | 'clear'; id: string; mint: string; type: FlagType; at: string;
  expiresAt?: string; detectedBy?: 'check' | 'scanner'; checks: Check[]; requestHash?: string; hash: string;
  trustedUsd?: number; // liquidity pulls: value of the SOL or stablecoins removed
}

// Which decline checks become which flag. Anything that depends on the caller's trade size or quote is not here.
const FLAGGED: Record<string, FlagType> = {
  liquidity_pull: 'liquidity_pulled', depth_floor: 'drained_pool', sell_route: 'cannot_sell',
  mint_authority: 'active_authority', freeze_authority: 'active_authority', market_quote: 'quote_above_market', honeypot: 'cannot_sell',
};

export function lifetime(type: FlagType, youngToken: boolean): number {
  switch (type) {
    case 'liquidity_pulled': return 24 * HOUR;
    case 'drained_pool': return youngToken ? 30 * MIN : 24 * HOUR;
    case 'cannot_sell': return 3 * HOUR; // re-checked every 15 minutes while open
    case 'active_authority': return 7 * 24 * HOUR;
    case 'quote_above_market': return 10 * MIN;
  }
}

export const recordHash = ({ hash: _, ...record }: FlagEvent): string => createHash('sha256').update(canonical(record)).digest('hex');

export class FlagStore {
  events: FlagEvent[] = [];
  private path: string | null;
  /** When each open flag's condition was last confirmed. Kept beside the log, not in it: it is not history. */
  private checkedAt: Record<string, string> = {};
  constructor(path: string | null = 'data/flags.jsonl') {
    this.path = path;
    if (path && existsSync(path)) this.events = readFileSync(path, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    if (this.checkedPath && existsSync(this.checkedPath)) this.checkedAt = JSON.parse(readFileSync(this.checkedPath, 'utf8'));
  }

  private get checkedPath() { return this.path ? `${this.path}.checked.json` : null; }
  lastChecked(f: FlagEvent): string { return this.checkedAt[f.id] ?? f.at; }
  markChecked(ids: string[], now: number) {
    if (!ids.length) return;
    for (const id of ids) this.checkedAt[id] = new Date(now).toISOString();
    if (this.checkedPath) try { mkdirSync(dirname(this.checkedPath), { recursive: true }); writeFileSync(this.checkedPath, JSON.stringify(this.checkedAt)); } catch (err) { console.error('check times not saved:', (err as Error).message); }
  }
  /** A flag as callers see it. */
  describe(f: FlagEvent) { return { ...publicFlag(f), lastCheckedAt: this.lastChecked(f) }; }

  private append(e: Omit<FlagEvent, 'seq' | 'hash'>): FlagEvent {
    const record = JSON.parse(JSON.stringify({ ...e, seq: this.events.length + 1, hash: '' })) as FlagEvent;
    record.hash = recordHash(record);
    if (this.path) { mkdirSync(dirname(this.path), { recursive: true }); appendFileSync(this.path, JSON.stringify(record) + '\n'); }
    this.events.push(record);
    return record;
  }

  /** Flags that are neither expired nor cleared. */
  active(now: number, mint?: string): FlagEvent[] {
    const open = new Map<string, FlagEvent>();
    for (const e of this.events) {
      if (mint && e.mint !== mint) continue;
      if (e.kind === 'flag') open.set(e.id, e); else open.delete(e.id);
    }
    return [...open.values()].filter(e => Date.parse(e.expiresAt!) > now);
  }

  /** One open flag per token and type. */
  raise(f: { mint: string; type: FlagType; detectedBy: 'check' | 'scanner'; checks: Check[]; young: boolean; requestHash?: string; trustedUsd?: number }, now: number): FlagEvent {
    const existing = this.active(now, f.mint).find(e => e.type === f.type);
    if (existing) return existing;
    return this.append({
      kind: 'flag', id: `${f.type}:${f.mint}:${now}`, mint: f.mint, type: f.type, at: new Date(now).toISOString(),
      expiresAt: new Date(now + lifetime(f.type, f.young)).toISOString(), detectedBy: f.detectedBy, checks: f.checks, requestHash: f.requestHash, trustedUsd: f.trustedUsd,
    });
  }

  clear(flag: FlagEvent, checks: Check[], now: number): FlagEvent {
    return this.append({ kind: 'clear', id: flag.id, mint: flag.mint, type: flag.type, at: new Date(now).toISOString(), checks });
  }

  /** Flags every persistent or short-lived fact a fresh verdict found. */
  record(v: Pick<Verdict, 'mint' | 'checks' | 'requestHash'>, now: number): FlagEvent[] {
    const byType = new Map<FlagType, Check[]>();
    for (const c of v.checks) if (c.status === 'decline' && FLAGGED[c.id]) byType.set(FLAGGED[c.id], [...(byType.get(FLAGGED[c.id]) ?? []), c]);
    const age = v.checks.find(c => c.id === 'token_age')?.value;
    const young = typeof age !== 'number' || age < 24;
    return [...byType].map(([type, checks]) => this.raise({ mint: v.mint, type, checks, young, detectedBy: 'check', requestHash: v.requestHash, trustedUsd: type === 'liquidity_pulled' ? removedUsd({ checks }) : undefined }, now));
  }

  /** A fresh verdict ends a flag only on positive evidence: the checks behind it now pass. */
  recheck(v: Pick<Verdict, 'mint' | 'checks'> & { established?: Verdict['established'] }, now: number): { cleared: FlagEvent[]; kept: FlagEvent[] } {
    const cleared: FlagEvent[] = [], kept: FlagEvent[] = [];
    const status = (id: string) => v.checks.find(c => c.id === id)?.status;
    for (const f of this.active(now, v.mint)) {
      const need = f.checks.map(c => c.id);
      if (f.type === 'liquidity_pulled') need.push('depth_floor');
      const tooSoon = f.type === 'liquidity_pulled' && now - Date.parse(f.at) < HOUR;
      // A quiet hour is not enough for a pull: the money has to be back, so that what left is a small share again.
      const removed = f.type === 'liquidity_pulled' ? removedUsd(f) : undefined;
      const stillGone = f.type === 'liquidity_pulled' && (removed === undefined || !v.established?.depthUsd || (removed / (v.established.depthUsd + removed)) * 100 > T.maxPullPct);
      const ok = !tooSoon && !stillGone && need.every(id => status(id) === 'pass' || (f.type === 'active_authority' && status(id) === 'info'));
      if (ok) { this.clear(f, v.checks.filter(c => need.includes(c.id)), now); cleared.push(f); } else kept.push(f);
    }
    // Only checks that reached an answer count as a re-check.
    this.markChecked(kept.filter(f => f.checks.every(c => ['pass', 'decline', 'info'].includes(status(c.id) ?? ''))).map(f => f.id), now);
    return { cleared, kept };
  }
}

/** The SOL and stablecoins a pull flag says left, when it says so. */
export const removedUsd = (f: { checks: Check[]; trustedUsd?: number }): number | undefined => {
  if (f.trustedUsd !== undefined) return f.trustedUsd;
  const found = f.checks.map(c => c.message.match(/^\$([\d,]+) in SOL and stablecoins removed/)?.[1]).find(Boolean);
  return found ? Number(found.replace(/,/g, '')) : undefined;
};

/** What a liquidity pull says to a reader. */
export const pullMessage = (trustedUsd: number | undefined, pool: string | undefined) =>
  (trustedUsd ? '$' + Math.round(trustedUsd).toLocaleString('en-US') + ' in SOL and stablecoins' : 'Liquidity') +
  ' removed within an hour' + (pool ? ' from pool ' + pool : '');

/**
 * A flag's checks as shown to people and agents. Early records quote the whole withdrawal at the pool's own price,
 * which a token can inflate without limit, so only the SOL and stablecoin side is stated. Stored records are not changed.
 */
export const shownChecks = (f: FlagEvent): Check[] =>
  f.checks.map(c => (c.id !== 'liquidity_pull' || !/ of liquidity removed /.test(c.message) ? c : { ...c, message: pullMessage(f.trustedUsd, c.message.match(/from pool (\S+)$/)?.[1]) }));

export const publicFlag = (f: FlagEvent) => ({ id: f.id, type: f.type, detectedBy: f.detectedBy!, flaggedAt: f.at, expiresAt: f.expiresAt!, recordHash: f.hash });

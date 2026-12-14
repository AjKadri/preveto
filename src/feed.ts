// Read-only views of the network for the public feed and proof pages.
import { existsSync, readFileSync } from 'node:fs';
import { readAnchors, type Anchor } from './anchor.ts';
import { ATTRIBUTION } from './config.ts';
import { recordHash, shownChecks, type FlagEvent } from './flags.ts';
import type { SignedVerdict } from './types.ts';

const explorer = (signature: string) => `https://solscan.io/tx/${signature}`;
const anchorFor = (seq: number, anchors: Anchor[]) => {
  const a = anchors.find(a => seq >= a.fromSeq && seq <= a.toSeq);
  return a ? { batch: a.batch, anchoredAt: a.anchoredAt, transaction: a.signature, url: explorer(a.signature) } : null;
};

function describe(flag: FlagEvent, events: FlagEvent[], anchors: Anchor[], now: number) {
  const cleared = events.find(e => e.kind === 'clear' && e.id === flag.id);
  return {
    seq: flag.seq, id: flag.id, mint: flag.mint, type: flag.type, detectedBy: flag.detectedBy,
    status: cleared ? 'cleared' : Date.parse(flag.expiresAt!) > now ? 'active' : 'expired',
    flaggedAt: flag.at, expiresAt: flag.expiresAt, clearedAt: cleared?.at ?? null,
    checks: shownChecks(flag), recordHash: flag.hash, anchor: anchorFor(flag.seq, anchors),
  };
}

export function scannerStats(path = 'data/scanner-stats.json'): unknown {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null; } catch { return null; }
}

export function networkStats(events: FlagEvent[], now: number) {
  const flags = events.filter(e => e.kind === 'flag');
  // A pull that a re-check cleared did not qualify, so it is not counted as a catch.
  const pulls = flags.filter(e => e.type === 'liquidity_pulled' && !events.some(c => c.kind === 'clear' && c.id === e.id));
  const valued = pulls.filter(e => typeof e.trustedUsd === 'number');
  return {
    pulls: pulls.length, pullsSince: pulls[0]?.at ?? null,
    // Only SOL and stablecoins that left the pool: the other side is priced by the pool itself and can be inflated.
    pulledTrustedUsd: valued.length ? Math.round(valued.reduce((s, e) => s + e.trustedUsd!, 0)) : null, pulledTrustedSince: valued[0]?.at ?? null,
    flaggedTokens: new Set(flags.map(e => e.mint)).size,
    activeFlags: flags.filter(f => Date.parse(f.expiresAt!) > now && !events.some(e => e.kind === 'clear' && e.id === f.id)).length,
  };
}

/** Newest first. `before` is the seq of the last item already shown. */
export function feed(events: FlagEvent[], query: { limit?: number; before?: number; mint?: string; status?: string; type?: string }, now: number, anchors = readAnchors()) {
  const limit = Math.min(Math.max(Math.trunc(query.limit || 50), 1), 200);
  const all = events.filter(e => e.kind === 'flag').map(f => describe(f, events, anchors, now));
  const items = all.filter(i => (!query.before || i.seq < query.before) && (!query.mint || i.mint === query.mint) && (!query.status || i.status === query.status) && (!query.type || i.type === query.type))
    .reverse().slice(0, limit);
  const count = (key: 'type' | 'status' | 'detectedBy') => all.reduce<Record<string, number>>((m, i) => ((m[i[key]!] = (m[i[key]!] ?? 0) + 1), m), {});
  return {
    items, next: items.length === limit ? items.at(-1)!.seq : null,
    totals: { flags: all.length, byStatus: count('status'), byType: count('type'), byDetector: count('detectedBy'), anchoredBatches: anchors.length },
    scanner: scannerStats(), attribution: ATTRIBUTION,
  };
}

/** A stored verdict with what can be said about it now: the signature, and the flag records on Solana. */
export function related(v: SignedVerdict, events: FlagEvent[], anchors = readAnchors()) {
  const at = Date.parse(v.checkedAt);
  const hashes = new Set((v.network?.flags ?? []).map(f => f.recordHash));
  const flags = events.filter(e => e.kind === 'flag' && (hashes.size ? hashes.has(e.hash)
    // A fresh decline raises its flags moments after it is signed, or meets ones already open.
    : v.verdict === 'DECLINE' && e.mint === v.mint && Date.parse(e.at) <= at + 5_000 && Date.parse(e.expiresAt!) > at));
  return flags.map(e => ({ seq: e.seq, type: e.type, flaggedAt: e.at, anchor: anchorFor(e.seq, anchors) }));
}

/** Everything needed to recompute the batch hash that was written to Solana. */
export function proof(events: FlagEvent[], seq: number, anchors = readAnchors()) {
  const record = events.find(e => e.seq === seq);
  if (!record) return null;
  const a = anchors.find(a => seq >= a.fromSeq && seq <= a.toSeq);
  const batch = a ? events.filter(e => e.seq >= a.fromSeq && e.seq <= a.toSeq) : [];
  return {
    record, recordHashMatches: recordHash(record) === record.hash,
    anchor: a ? { ...a, url: explorer(a.signature), recordHashes: batch.map(recordHash), howToRecompute: 'sha256 of prevHash and recordHashes joined with newlines equals hash; the same hash is in the memo of the transaction' } : null,
    attribution: ATTRIBUTION,
  };
}

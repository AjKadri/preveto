// Writes a fingerprint of new flag records to Solana. Each batch includes the previous one, so none can be dropped.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SERVICE_ID } from './config.ts';
import { base58, loadKeypair, memoMessage, rpc, signMessage, transaction } from './solana.ts';
import { recordHash, type FlagEvent, type FlagStore } from './flags.ts';

export interface Anchor { batch: number; fromSeq: number; toSeq: number; prevHash: string; hash: string; memo: string; signature: string; anchoredAt: string }
const GENESIS = '0'.repeat(64);

export const batchHash = (prevHash: string, events: FlagEvent[]) => createHash('sha256').update([prevHash, ...events.map(recordHash)].join('\n')).digest('hex');
export const memoFor = (batch: number, fromSeq: number, toSeq: number, hash: string) => `${SERVICE_ID}:v1:${batch}:${fromSeq}-${toSeq}:${hash}`;
export const readAnchors = (path = 'data/anchors.jsonl'): Anchor[] => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);

export function nextBatch(events: FlagEvent[], anchors: Anchor[]) {
  const last = anchors.at(-1);
  const fresh = events.filter(e => e.seq > (last?.toSeq ?? 0));
  if (!fresh.length) return null;
  const batch = (last?.batch ?? 0) + 1, prevHash = last?.hash ?? GENESIS;
  const fromSeq = fresh[0].seq, toSeq = fresh.at(-1)!.seq, hash = batchHash(prevHash, fresh);
  return { batch, fromSeq, toSeq, prevHash, hash, memo: memoFor(batch, fromSeq, toSeq, hash) };
}

/** Sends one batch and waits for confirmation. Throws if it did not land; the next run retries. */
export async function anchorOnce(store: FlagStore, keypairPath: string, path = 'data/anchors.jsonl'): Promise<Anchor | null> {
  const next = nextBatch(store.events, readAnchors(path));
  if (!next) return null;
  const { key, publicKey } = loadKeypair(keypairPath);
  const { value } = await rpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
  const message = memoMessage(publicKey, value.blockhash, next.memo);
  const sig = signMessage(message, key);
  const signature = base58(sig);
  await rpc('sendTransaction', [transaction(sig, message).toString('base64'), { encoding: 'base64' }]);
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const status = (await rpc('getSignatureStatuses', [[signature]])).value[0];
    if (status?.err) throw new Error(`memo transaction failed: ${JSON.stringify(status.err)}`);
    if (status && status.confirmationStatus !== 'processed') {
      const anchor = { ...next, signature, anchoredAt: new Date().toISOString() };
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, JSON.stringify(anchor) + '\n');
      return anchor;
    }
  }
  throw new Error('memo transaction not confirmed');
}

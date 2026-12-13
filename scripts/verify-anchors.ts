// Recomputes every batch hash from the stored flags and compares it with the memo on Solana.
import { batchHash, readAnchors } from '../src/anchor.ts';
import { FlagStore } from '../src/flags.ts';
import { rpc } from '../src/solana.ts';
const { events } = new FlagStore();
let prev = '0'.repeat(64), bad = 0;
for (const a of readAnchors()) {
  const hash = batchHash(prev, events.filter(e => e.seq >= a.fromSeq && e.seq <= a.toSeq));
  const tx = await rpc('getTransaction', [a.signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
  const onChain = !!tx?.meta?.logMessages?.some((l: string) => l.includes(hash));
  if (hash !== a.hash || !onChain) bad++;
  console.log(`batch ${a.batch}: recomputed ${hash === a.hash ? 'matches' : 'DIFFERS'}, on chain ${onChain ? 'matches' : 'MISSING'} https://solscan.io/tx/${a.signature}`);
  prev = a.hash;
}
console.log(bad ? `${bad} batch(es) failed` : 'all batches verified');
process.exit(bad ? 1 : 0);

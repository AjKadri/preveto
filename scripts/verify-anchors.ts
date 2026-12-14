// Recomputes every batch hash from the stored flags and compares it with the memo on Solana.
import { batchHash, readAnchors } from '../src/anchor.ts';
import { FlagStore } from '../src/flags.ts';
import { rpc } from '../src/solana.ts';
const { events } = new FlagStore();

/** Public RPC endpoints limit this call, so ask gently and wait longer each time it says no. */
async function transaction(signature: string) {
  for (let attempt = 0; ; attempt++) {
    await new Promise(r => setTimeout(r, 400));
    try {
      return await rpc('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
    } catch (err) {
      if (attempt >= 6 || !/too many requests|429/i.test((err as Error).message)) throw err;
      await new Promise(r => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
}
let prev = '0'.repeat(64), bad = 0;
for (const a of readAnchors()) {
  const hash = batchHash(prev, events.filter(e => e.seq >= a.fromSeq && e.seq <= a.toSeq));
  const tx = await transaction(a.signature);
  const onChain = !!tx?.meta?.logMessages?.some((l: string) => l.includes(hash));
  if (hash !== a.hash || !onChain) bad++;
  console.log(`batch ${a.batch}: recomputed ${hash === a.hash ? 'matches' : 'DIFFERS'}, on chain ${onChain ? 'matches' : 'MISSING'} https://solscan.io/tx/${a.signature}`);
  prev = a.hash;
}
console.log(bad ? `${bad} batch(es) failed` : 'all batches verified');
process.exit(bad ? 1 : 0);

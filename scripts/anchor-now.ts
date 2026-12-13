// Writes any unanchored flag records to Solana now. Prints the public address and balance, never the key.
import { anchorOnce } from '../src/anchor.ts';
import { FlagStore } from '../src/flags.ts';
import { base58, loadKeypair, rpc } from '../src/solana.ts';

const path = process.env.SOLANA_KEYPAIR_PATH;
if (!path) throw new Error('SOLANA_KEYPAIR_PATH is not set');
const address = base58(loadKeypair(path).publicKey);
const balance = async () => (await rpc('getBalance', [address, { commitment: 'confirmed' }])).value / 1e9;
console.log(`wallet ${address}, balance ${await balance()} SOL`);
const a = await anchorOnce(new FlagStore(), path);
console.log(a ? `anchored batch ${a.batch}: records ${a.fromSeq}-${a.toSeq}\nhash ${a.hash}\nhttps://solscan.io/tx/${a.signature}\nbalance ${await balance()} SOL` : 'nothing new to anchor');

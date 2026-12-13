// Proves the memo transaction is well formed. Simulation only: nothing is signed or sent.
import { memoMessage, rpc, transaction, unbase58 } from '../src/solana.ts';
const payer = unbase58(process.argv[2] ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'); // any funded public address
const { value: hash } = await rpc('getLatestBlockhash', []);
const tx = transaction(Buffer.alloc(64), memoMessage(payer, hash.blockhash, `second-opinion:v1:1:1-3:${'ab'.repeat(32)}`));
const { value } = await rpc('simulateTransaction', [tx.toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }]);
console.log('error:', JSON.stringify(value.err), '\nunits:', value.unitsConsumed, '\n' + value.logs?.join('\n'));

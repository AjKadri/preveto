// Records a real Jupiter swap transaction (USDC to JUP, $100) and what Solana's simulator says it does to the wallet
// that would sign it, so the simulation checks can be tested against real data.
//   node scripts/capture-swap.ts
import { writeFileSync } from 'node:fs';
import { rpc } from '../src/solana.ts';
import { simulate } from '../src/simulate.ts';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
// A public wallet that holds USDC. Nothing is signed or sent: the transaction is only simulated.
const owner = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const quote: any = await (await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=${JUP}&amount=100000000&slippageBps=100`)).json();
const swap: any = await (await fetch('https://api.jup.ag/swap/v1/swap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: quote, userPublicKey: owner, wrapAndUnwrapSol: true }) })).json();
const rpcLog: Record<string, unknown> = {};
const result = await simulate(swap.swapTransaction, owner, async (m, p) => (rpcLog[m] = await rpc(m, p)));
console.log(JSON.stringify(result));
writeFileSync('test/fixtures/jupiter-swap-recorded.json', JSON.stringify({ recordedAt: new Date().toISOString(), owner, mint: JUP, inputMint: USDC, quoteOutAmount: quote.outAmount, transaction: swap.swapTransaction, rpc: rpcLog }) + '\n');

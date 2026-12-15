// Creates the service wallet's USDC token account, which must exist before the first payment.
// Dry run unless --send. Usage: node --env-file=.env scripts/x402-setup.ts [--send]
import { base58, loadKeypair, rpc, signMessage } from '../src/solana.ts';
import { compile, createTokenAccountIdempotent, tokenAccount } from '../src/svm.ts';

const { key, publicKey } = loadKeypair(process.env.SOLANA_KEYPAIR_PATH!);
const owner = base58(publicKey), account = tokenAccount(owner);
const info = (await rpc('getAccountInfo', [account, { encoding: 'base64' }])).value;
const rent = await rpc('getMinimumBalanceForRentExemption', [165]);
console.log(`service wallet ${owner}\nUSDC token account ${account}\nexists: ${!!info}`);
if (info) process.exit(0);
console.log(`creating it costs the rent deposit of ${rent / 1e9} SOL plus a ~0.000005 SOL network fee`);
if (!process.argv.includes('--send')) { console.log('dry run; pass --send to create it'); process.exit(0); }
const { blockhash } = (await rpc('getLatestBlockhash', [{ commitment: 'finalized' }])).value;
const { message } = compile([createTokenAccountIdempotent(owner, owner)], owner, blockhash, false);
const tx = Buffer.concat([Buffer.from([1]), signMessage(message, key), message]);
const sig = await rpc('sendTransaction', [tx.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
console.log(`sent: https://solscan.io/tx/${sig}`);

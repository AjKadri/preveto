// Demo: pay per check with x402. One call with no payment shows the price; one paid call returns the verdict
// and the Solana payment. The test payer's key stays in data/x402-test-payer.json and is never printed.
//   node scripts/demo-x402.ts [base url]          needs the test payer funded (see scripts/x402-pay.ts)
//   node scripts/demo-x402.ts [base url] --unpaid  stop after the 402
import { existsSync } from 'node:fs';
import { base58, loadKeypair, rpc, signMessage } from '../src/solana.ts';
import { compile, computeLimit, computePrice, tokenAccount, transferChecked, USDC_MINT } from '../src/svm.ts';

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const BASE = (args[0] ?? 'https://preveto.ajkadri.dev').replace(/\/$/, '');
const URL_ = `${BASE}/x402/check`, MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const body = JSON.stringify({ mint: MINT, amountUsd: 100 });

const c = (code: number, s: string) => `\x1b[${code}m${s}\x1b[0m`;
const bold = (s: string) => c(1, s), dim = (s: string) => c(2, s), red = (s: string) => c(31, s), green = (s: string) => c(32, s), amber = (s: string) => c(33, s);
const pause = (ms = 1200) => new Promise(r => setTimeout(r, ms));
const rule = () => console.log(dim('─'.repeat(78)));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

console.log('\n' + bold('  PREVETO  ·  pay per check with x402, no key and no account') + '\n');
rule();
console.log(`\n  ${bold('1. Call without paying')}`);
console.log(dim(`     POST ${URL_}   mint=JUP   amountUsd=100\n`));
const first = await fetch(URL_, { method: 'POST', body });
const required = JSON.parse(Buffer.from(first.headers.get('payment-required') ?? '', 'base64').toString() || 'null');
if (first.status !== 402 || !required) { console.log(red(`  expected 402, got ${first.status}`)); process.exit(1); }
const want = required.accepts[0];
console.log(`  ${amber(bold('  HTTP 402  Payment Required  '))}\n`);
console.log(`     price     ${bold(`${Number(want.amount) / 1e6} USDC`)} per check`);
console.log(`     network   Solana mainnet`);
console.log(`     pay to    ${short(want.payTo)} ${dim('(the service wallet)')}\n`);
if (process.argv.includes('--unpaid')) process.exit(0);

await pause();
rule();
const path = 'data/x402-test-payer.json';
if (!existsSync(path)) { console.log(red('\n  No test payer found. Run scripts/x402-pay.ts once to create it, then fund it with USDC.\n')); process.exit(1); }
const { key, publicKey } = loadKeypair(path);
const me = base58(publicKey), mine = tokenAccount(me);
console.log(`\n  ${bold('2. Pay and call again')}   ${dim(`buyer ${short(me)}`)}`);
console.log(dim('     sign a 0.005 USDC transfer, send it in the PAYMENT-SIGNATURE header\n'));
// Sign and send in one go: a blockhash lasts about 90 seconds. Version 0 transaction.
const { blockhash } = (await rpc('getLatestBlockhash', [{ commitment: 'finalized' }])).value;
const ixs = [computeLimit(20_000), computePrice(1n), transferChecked(mine, tokenAccount(want.payTo), USDC_MINT, me, BigInt(want.amount), 6)];
const { message, signers } = compile(ixs, want.extra.feePayer, blockhash, true);
const sig = signMessage(message, key);
const tx = Buffer.concat([Buffer.from([signers.length]), ...signers.map(k => (k === me ? sig : Buffer.alloc(64))), message]).toString('base64');
const header = Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: want, payload: { transaction: tx } })).toString('base64');
const t0 = Date.now();
const paid = await fetch(URL_, { method: 'POST', headers: { 'payment-signature': header }, body });
const v: any = await paid.json();
if (paid.status !== 200) { console.log(red(`  HTTP ${paid.status}: ${v.message ?? v.error}\n`)); process.exit(1); }
console.log(`  ${green(bold('  HTTP 200  '))} ${dim(`paid and checked in ${((Date.now() - t0) / 1000).toFixed(1)} s`)}\n`);
console.log(`     verdict   ${(v.verdict === 'APPROVE' ? green : v.verdict === 'DECLINE' ? red : amber)(bold(v.verdict))}   ${dim(`${v.source} check of JUP`)}`);
console.log(`     paid      ${bold(`${v.payment.amountUsdc} USDC`)} from ${short(v.payment.payer)}`);
console.log(`     payment   ${bold(`https://solscan.io/tx/${v.payment.signature}`)}`);
console.log(`     verdict   ${BASE}/app/v/${v.id} ${dim('(signed, shows the payment)')}\n`);
rule();
console.log(dim('\n  Powered by CoinGecko API · https://www.coingecko.com/en/api\n'));

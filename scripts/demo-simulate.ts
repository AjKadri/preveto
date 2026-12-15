// Demo: check a real Jupiter swap transaction before signing it. No keys: the transaction is built unsigned for a public
// wallet address, and only simulated. It is checked as JUP (the token it really buys), then as BONK (it is not).
//   node scripts/demo-simulate.ts [base url]
const BASE = (process.argv[2] ?? 'https://preveto.ajkadri.dev').replace(/\/$/, '');
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'; // a public address that holds USDC; nothing is signed or sent

const c = (code: number, s: string) => `\x1b[${code}m${s}\x1b[0m`;
const bold = (s: string) => c(1, s), dim = (s: string) => c(2, s), red = (s: string) => c(31, s), green = (s: string) => c(32, s), amber = (s: string) => c(33, s);
const pause = (ms = 1200) => new Promise(r => setTimeout(r, ms));
const rule = () => console.log(dim('─'.repeat(78)));
const colour = (status: string) => (status === 'pass' ? green : status === 'decline' ? red : status === 'review' ? amber : dim)(status.toUpperCase().replace('_', ' ').padEnd(8));
const verdictLine = (v: string) => (v === 'APPROVE' ? green : v === 'DECLINE' ? red : amber)(bold(`   ${v}   `));
const NAMES: Record<string, string> = { tx_simulation: 'Transaction simulation', tx_receives_token: 'Token received', tx_amount_vs_quote: 'Amount vs quote', tx_outflow: 'Assets leaving wallet' };

console.log('\n' + bold('  PREVETO  ·  check the transaction before the agent signs it') + '\n');
console.log(`  1. Build a real Jupiter swap: ${bold('$100 USDC → JUP')}, for wallet ${dim(WALLET.slice(0, 6) + '…' + WALLET.slice(-4))}`);
const quote: any = await (await fetch(`https://api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=${JUP}&amount=100000000&slippageBps=100`)).json();
const swap: any = await (await fetch('https://api.jup.ag/swap/v1/swap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: quote, userPublicKey: WALLET, wrapAndUnwrapSol: true }) })).json();
const tx: string = swap.swapTransaction;
console.log(`     unsigned transaction, ${Buffer.from(tx, 'base64').length} bytes. ${dim('No key was used and nothing is sent.')}`);
console.log(`     Jupiter quote: ${bold((Number(quote.outAmount) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }))} JUP for $100\n`);

for (const [label, mint, name] of [['A', JUP, 'JUP'], ['B', BONK, 'BONK']] as const) {
  await pause();
  rule();
  console.log(`\n  ${bold(`${label}. Ask Preveto: is this transaction a good buy of ${name}?`)}`);
  console.log(dim(`     POST ${BASE}/check   mint=${name}   amountUsd=100   owner=<wallet>   transaction=<base64>\n`));
  const t0 = Date.now();
  const v: any = await (await fetch(`${BASE}/check`, { method: 'POST', body: JSON.stringify({ mint, amountUsd: 100, owner: WALLET, transaction: tx }) })).json();
  console.log(`  ${verdictLine(v.verdict)}  ${dim(`${v.source} check, ${((Date.now() - t0) / 1000).toFixed(1)} s`)}\n`);
  for (const k of v.checks.filter((k: any) => k.id.startsWith('tx_'))) console.log(`   ${colour(k.status)} ${bold((NAMES[k.id] ?? k.id).padEnd(24))} ${k.message}`);
  const others = v.checks.filter((k: any) => !k.id.startsWith('tx_'));
  console.log(dim(`\n   plus ${others.length} token checks: ${others.filter((k: any) => k.status === 'pass').length} pass, ${others.filter((k: any) => k.status !== 'pass').length} other`));
  if (v.notice) console.log(`\n   ${dim(v.notice)}`);
  console.log(dim(`   signed verdict ${BASE}/app/v/${v.id}`));
  console.log();
}
rule();
console.log(`\n  ${bold('Same transaction, two answers.')} It delivers JUP, so it is fine for JUP, and it is declined for BONK.\n`);
console.log(dim('  Powered by CoinGecko API · https://www.coingecko.com/en/api\n'));

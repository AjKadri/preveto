// Records what the upstream services return for one token whose liquidity sits in a pool paired with WBTC.
//   node --env-file=.env scripts/capture-bcat.ts
import { writeFileSync } from 'node:fs';
import { collect } from '../src/collect.ts';
import { evaluate } from '../src/rules.ts';

const mint = 'BfYb7sdw9kLajKh4iRdtD4LT2bGgjN5k2MV7mPJ1ETCH';
const evidence = await collect(mint, 100);
const recordedAt = new Date().toISOString();
if (evidence.info.ok) evidence.info.data = { ...evidence.info.data, description: undefined, gt_score_details: undefined };
for (const t of Object.values(evidence.trades)) if (t.ok) t.data = t.data.slice(0, 20);
const v = evaluate(evidence, Date.parse(recordedAt));
console.log(v.verdict, v.reasons.join(), v.checks.filter(c => /depth|impact|sell_route|market_quote/.test(c.id)).map(c => `${c.id}:${c.status} ${c.message}`));
writeFileSync(`test/fixtures/${process.argv[2] ?? 'bcat-recorded.json'}`, JSON.stringify({ recordedAt, evidence }) + '\n');

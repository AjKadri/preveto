// Records what the upstream services returned for the major tokens, so the rules can be tested against real data.
//   node --env-file=.env scripts/capture-majors.ts
import { writeFileSync } from 'node:fs';
import { collect } from '../src/collect.ts';
import { evaluate } from '../src/rules.ts';
import { SOL, USDC } from '../src/config.ts';

const MAJORS = {
  SOL, BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', USDC,
};
const out: Record<string, unknown> = {};
for (const [name, mint] of Object.entries(MAJORS)) {
  const evidence = await collect(mint, 100);
  const recordedAt = new Date().toISOString();
  // Long prose and most trades do not affect a verdict; they are left out to keep the file small.
  if (evidence.info.ok) evidence.info.data = { ...evidence.info.data, description: undefined, gt_score_details: undefined };
  for (const t of Object.values(evidence.trades)) if (t.ok) t.data = t.data.slice(0, 20);
  const v = evaluate(evidence, Date.parse(recordedAt));
  console.log(name, v.verdict, v.established.is, v.established.depthUsd, v.reasons.join());
  out[name] = { recordedAt, evidence };
  await new Promise(r => setTimeout(r, 2000));
}
writeFileSync('test/fixtures/majors-recorded.json', JSON.stringify(out) + '\n');

// M2 acceptance: agent A is declined, then agent B is declined from the shared flag. Runs against a live service.
import { writeFileSync } from 'node:fs';
const base = process.env.SECOND_OPINION_URL || 'http://127.0.0.1:8787';
const mint = process.argv[2] ?? '6VWFSyAPdsD2hMEiUQoQbmiR95r5QFakk3Fo6W4ojLh';
const post = async (path: string, body: unknown) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>;
const timed = async (body: unknown) => { const t = performance.now(); const v = await post('/check', body); return { v, ms: Math.round(performance.now() - t) }; };

const a = await timed({ mint, amountUsd: 100 });
console.log(`agent A: ${a.v.verdict} in ${a.ms} ms [${a.v.reasons}]${a.v.network ? ' (already flagged)' : ''}`);
const b = await timed({ mint, amountUsd: 250 });
console.log(`agent B: ${b.v.verdict} in ${b.ms} ms [${b.v.reasons}] from flag: ${b.v.network?.flags.map((f: any) => `${f.type} by ${f.detectedBy}, expires ${f.expiresAt}`).join('; ')}`);
const same = b.v.checks.every((c: any) => a.v.checks.some((x: any) => JSON.stringify(x) === JSON.stringify(c)));
const valid = (await post('/verify', b.v)).valid;
console.log(`same evidence: ${same}, signature valid: ${valid}, under 300 ms: ${b.ms < 300}`);
writeFileSync('data/two-agents.json', JSON.stringify({ ranAt: new Date().toISOString(), a, b }, null, 1));
process.exit(b.v.network && same && valid && b.ms < 300 ? 0 : 1);

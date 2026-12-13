import { createInterface } from 'node:readline';
import { createChecker } from './check.ts';
import { handleRpc } from './mcp.ts';
import { loadKey } from './sign.ts';
import type { SignedVerdict } from './types.ts';

// With SECOND_OPINION_URL set, checks go to the running service and share its network.
const url = process.env.SECOND_OPINION_URL;
const check: (input: unknown) => Promise<SignedVerdict> = url
  ? async input => (await fetch(`${url}/check`, { method: 'POST', body: JSON.stringify(input) })).json() as Promise<SignedVerdict>
  : createChecker(loadKey());
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let msg: unknown;
  try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); continue; }
  handleRpc(msg, check).then(out => out && process.stdout.write(JSON.stringify(out) + '\n'));
}

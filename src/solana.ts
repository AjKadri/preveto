// Just enough Solana to write one memo: base58, a legacy message and a signature.
import { createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const RPC_URL = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58(bytes: Uint8Array): string {
  let n = BigInt('0x' + (Buffer.from(bytes).toString('hex') || '0')), out = '';
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = '1' + out;
  return out;
}
export function unbase58(s: string): Buffer {
  let n = 0n;
  for (const c of s) { const i = ALPHABET.indexOf(c); if (i < 0) throw new Error('bad base58'); n = n * 58n + BigInt(i); }
  const hex = n === 0n ? '' : n.toString(16);
  const zeros = s.length - s.replace(/^1+/, '').length;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex')]);
}

const compact = (n: number) => { const out = []; for (;;) { const b = n & 0x7f; n >>= 7; if (!n) { out.push(b); return Buffer.from(out); } out.push(b | 0x80); } };

export function memoMessage(payer: Buffer, blockhash: string, memo: string): Buffer {
  const data = Buffer.from(memo, 'utf8');
  return Buffer.concat([
    Buffer.from([1, 0, 1]),                                        // 1 signer, 1 read-only unsigned (the program)
    compact(2), payer, unbase58(MEMO_PROGRAM),
    unbase58(blockhash),
    compact(1), Buffer.from([1]), compact(0), compact(data.length), data,
  ]);
}
export const transaction = (signature: Buffer, message: Buffer) => Buffer.concat([compact(1), signature, message]);

/** Reads a Solana CLI keypair file: a JSON array of 64 bytes. */
export function loadKeypair(path: string): { key: KeyObject; publicKey: Buffer } {
  let bytes: Buffer;
  // Parse errors quote the input, which here is a private key, so they are replaced.
  try { bytes = Buffer.from(JSON.parse(readFileSync(path, 'utf8'))); } catch { throw new Error('keypair file could not be read'); }
  if (bytes.length !== 64) throw new Error('keypair file must hold 64 bytes');
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), bytes.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32);
  if (!publicKey.equals(bytes.subarray(32))) throw new Error('keypair file is inconsistent');
  return { key, publicKey };
}
export const signMessage = (message: Buffer, key: KeyObject) => sign(null, message, key);

export async function rpc(method: string, params: unknown[]): Promise<any> {
  const r = await fetch(RPC_URL(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  const body: any = await r.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

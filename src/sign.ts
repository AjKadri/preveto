import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SignedVerdict, Verdict } from './types.ts';

/** JSON with sorted keys, so the same data always signs to the same bytes. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
}

/** Ed25519 service key for verdicts. It holds no funds. Created on first run. */
export function loadKey(path = process.env.VERDICT_KEY_PATH || 'data/verdict-key.pem'): KeyObject {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  }
  return createPrivateKey(readFileSync(path));
}

export const publicKeyOf = (key: KeyObject): string => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');

export function signVerdict(v: Verdict, key: KeyObject): SignedVerdict {
  const value = sign(null, Buffer.from(canonical(v)), key).toString('base64');
  return { ...v, signature: { alg: 'ed25519', publicKey: publicKeyOf(key), value } };
}

/** Checks against our key, never the key written inside the verdict. */
export function verifyVerdict(signed: any, key: KeyObject): boolean {
  if (!signed?.signature?.value || typeof signed.signature.value !== 'string') return false;
  const { signature, ...body } = signed;
  return verify(null, Buffer.from(canonical(body)), createPublicKey(key), Buffer.from(signature.value, 'base64'));
}

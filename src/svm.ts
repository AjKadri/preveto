// The little Solana needed for x402: addresses of token accounts, and v0 and legacy transactions built by hand.
import { createHash } from 'node:crypto';
import { base58, unbase58 } from './solana.ts';

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

const P = 2n ** 255n - 19n;
const modpow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b %= m; for (; e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; } return r; };
const inv = (a: bigint) => modpow(((a % P) + P) % P, P - 2n, P);
const D = (P - (121665n * inv(121666n)) % P) % P;

/** True when 32 bytes are a point on the ed25519 curve. A program address must not be. */
export function onCurve(bytes: Uint8Array): boolean {
  const b = Buffer.from(bytes); b[31] &= 0x7f;
  const y = BigInt('0x' + Buffer.from(b).reverse().toString('hex'));
  if (y >= P) return false;
  const u = (y * y - 1n + P) % P, v = (D * y * y + 1n) % P;
  if (u === 0n) return true;
  const x2 = (u * inv(v)) % P;
  return modpow(x2, (P - 1n) / 2n, P) === 1n;
}

export function findProgramAddress(seeds: Buffer[], program: string): string {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256').update(Buffer.concat([...seeds, Buffer.from([bump]), unbase58(program), Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return base58(h);
  }
  throw new Error('no program address found');
}
/** The token account that holds `mint` for `owner`. */
export const tokenAccount = (owner: string, mint = USDC_MINT) => findProgramAddress([unbase58(owner), unbase58(TOKEN_PROGRAM), unbase58(mint)], ATA_PROGRAM);

const compact = (n: number) => { const out = []; for (;;) { const b = n & 0x7f; n >>= 7; if (!n) { out.push(b); return Buffer.from(out); } out.push(b | 0x80); } };
export interface Instruction { program: string; accounts: { key: string; signer?: boolean; writable?: boolean }[]; data: Buffer }

/** Orders accounts as Solana requires and writes a message. The first account is the fee payer. `version0` adds the v0 prefix. */
export function compile(instructions: Instruction[], feePayer: string, blockhash: string, version0: boolean) {
  const meta = new Map<string, { signer: boolean; writable: boolean }>([[feePayer, { signer: true, writable: true }]]);
  for (const ix of instructions) {
    for (const a of ix.accounts) { const m = meta.get(a.key) ?? { signer: false, writable: false }; meta.set(a.key, { signer: m.signer || !!a.signer, writable: m.writable || !!a.writable }); }
    if (!meta.has(ix.program)) meta.set(ix.program, { signer: false, writable: false });
  }
  const rank = (k: string) => { const m = meta.get(k)!; return k === feePayer ? 0 : m.signer ? (m.writable ? 1 : 2) : m.writable ? 3 : 4; };
  const keys = [...meta.keys()].sort((a, b) => rank(a) - rank(b));
  const signers = keys.filter(k => meta.get(k)!.signer);
  const header = Buffer.from([signers.length, signers.filter(k => !meta.get(k)!.writable).length, keys.filter(k => !meta.get(k)!.signer && !meta.get(k)!.writable).length]);
  const body = Buffer.concat([
    header, compact(keys.length), ...keys.map(unbase58), unbase58(blockhash), compact(instructions.length),
    ...instructions.map(ix => Buffer.concat([Buffer.from([keys.indexOf(ix.program)]), compact(ix.accounts.length), Buffer.from(ix.accounts.map(a => keys.indexOf(a.key))), compact(ix.data.length), ix.data])),
    ...(version0 ? [compact(0)] : []),
  ]);
  return { message: version0 ? Buffer.concat([Buffer.from([0x80]), body]) : body, signers };
}

const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
export const createTokenAccountIdempotent = (payer: string, owner: string, mint = USDC_MINT): Instruction => ({
  program: ATA_PROGRAM, data: Buffer.from([1]),
  accounts: [{ key: payer, signer: true, writable: true }, { key: tokenAccount(owner, mint), writable: true }, { key: owner }, { key: mint }, { key: SYSTEM_PROGRAM }, { key: TOKEN_PROGRAM }],
});
export const transferChecked = (from: string, to: string, mint: string, authority: string, amount: bigint, decimals: number): Instruction => ({
  program: TOKEN_PROGRAM, data: Buffer.concat([Buffer.from([12]), u64(amount), Buffer.from([decimals])]),
  accounts: [{ key: from, writable: true }, { key: mint }, { key: to, writable: true }, { key: authority, signer: true }],
});
export const computeLimit = (units: number): Instruction => ({ program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: Buffer.concat([Buffer.from([2]), Buffer.from(new Uint32Array([units]).buffer)]) });
export const computePrice = (microLamports: bigint): Instruction => ({ program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: Buffer.concat([Buffer.from([3]), u64(microLamports)]) });

/** Reads the fields x402 needs from a base64 transaction: who signs, and the first transferChecked it holds. */
export function readTransfer(base64: string) {
  const raw = Buffer.from(base64, 'base64');
  let o = 0;
  const cu = () => { let n = 0, s = 0; for (;;) { const b = raw[o++]; n |= (b & 0x7f) << s; if (!(b & 0x80)) return n; s += 7; } };
  const sigCount = cu(); o += sigCount * 64;
  if (raw[o] === 0x80) o++;
  const need = raw[o]; o += 3;
  const nkeys = cu(); const keys: string[] = [];
  for (let i = 0; i < nkeys; i++) { keys.push(base58(raw.subarray(o, o + 32))); o += 32; }
  o += 32;
  const ninstr = cu(); const found: { program: string; accounts: string[]; data: Buffer }[] = [];
  for (let i = 0; i < ninstr; i++) { const program = keys[raw[o++]]; const na = cu(); const accounts = [...raw.subarray(o, o + na)].map(x => keys[x]); o += na; const nd = cu(); found.push({ program, accounts, data: raw.subarray(o, o + nd) }); o += nd; }
  return { requiredSignatures: need, feePayer: keys[0], instructions: found };
}

/** The account addresses written into a transaction (not those loaded from lookup tables). */
export function staticKeys(base64: string): string[] {
  const raw = Buffer.from(base64, 'base64');
  let o = 0;
  const cu = () => { let n = 0, s = 0; for (;;) { const b = raw[o++]; if (b === undefined) throw new Error('truncated'); n |= (b & 0x7f) << s; if (!(b & 0x80)) return n; s += 7; } };
  const signatures = cu();
  o += signatures * 64;
  if (raw[o] & 0x80) o++;
  o += 3;
  const n = cu(), keys: string[] = [];
  if (n < 1 || n > 256 || o + n * 32 > raw.length) throw new Error('not a transaction');
  for (let i = 0; i < n; i++) { keys.push(base58(raw.subarray(o, o + 32))); o += 32; }
  return keys;
}

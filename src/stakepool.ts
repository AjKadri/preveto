// Who controls a mint: is its authority held by a known stake pool program? Read from Solana, not from a token list.
import { createHash } from 'node:crypto';
import { base58, rpc, unbase58 } from './solana.ts';
import type { Fetched } from './types.ts';

export const STAKE_POOL_PROGRAMS: Record<string, string> = {
  SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy: 'SPL Stake Pool',
  SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY: 'Sanctum SPL Stake Pool',
  SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn: 'Sanctum SPL Multi Stake Pool',
};
/** Liquid staking mints run by their own program, which the lookup above cannot see. */
export const STAKING_FALLBACK: Record<string, string> = {
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'Marinade (address from docs.marinade.finance)',
};

export interface StakeControl { pool: string; program: string; programName: string; mintAuthority: boolean; freezeAuthority: boolean }

// ed25519 curve test, needed to derive program addresses (they must be off the curve).
const P = 2n ** 255n - 19n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(b: bigint, e: bigint) { let r = 1n; for (b = mod(b); e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) r = mod(r * b); return r; }
const D = mod(-121665n * pow(121666n, P - 2n));
function onCurve(bytes: Buffer): boolean {
  const le = Buffer.from(bytes); le[31] &= 0x7f;
  const y = BigInt('0x' + Buffer.from(le).reverse().toString('hex'));
  const u = mod(y * y - 1n), v = mod(D * y * y + 1n);
  const x2 = mod(u * pow(v, P - 2n));
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

export function programAddress(seeds: Buffer[], program: string): string {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256').update(Buffer.concat([...seeds, Buffer.from([bump]), unbase58(program), Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return base58(h);
  }
  throw new Error('no program address');
}

const known = new Map<string, Fetched>();

/** data is the controlling pool, or null if no known program controls it. ok=false means we could not tell. */
export async function stakeControl(mint: string): Promise<Fetched> {
  const hit = known.get(mint);
  if (hit) return hit;
  const source = 'solana rpc getAccountInfo, getProgramAccounts';
  const fetched_at = new Date().toISOString();
  try {
    const info = (await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }])).value?.data?.parsed?.info;
    if (!info) throw new Error('mint account unreadable');
    for (const [program, programName] of Object.entries(STAKE_POOL_PROGRAMS)) {
      // StakePool layout: the pool mint sits at byte 162; byte 0 is 1 for a pool account.
      const accounts = await rpc('getProgramAccounts', [program, { encoding: 'base64', dataSlice: { offset: 0, length: 1 }, filters: [{ memcmp: { offset: 162, bytes: mint } }] }]);
      for (const a of accounts) {
        if (Buffer.from(a.account.data[0], 'base64')[0] !== 1) continue;
        const authority = programAddress([unbase58(a.pubkey), Buffer.from('withdraw')], program);
        const data: StakeControl = { pool: a.pubkey, program, programName, mintAuthority: info.mintAuthority === authority, freezeAuthority: info.freezeAuthority === authority };
        if (!data.mintAuthority && !data.freezeAuthority) continue;
        const found = { ok: true, status: 200, data, source, fetched_at };
        known.set(mint, found);
        return found;
      }
    }
    return { ok: true, status: 200, data: null, source, fetched_at };
  } catch (err) {
    return { ok: false, status: 0, data: { error: (err as Error).message }, source, fetched_at };
  }
}

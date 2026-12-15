// Runs a transaction the agent is about to sign through Solana's simulator and reports what it would do to the owner's wallet.
// It reads balance changes only: it does not read what programs do beyond them.
import { rpc as solanaRpc } from './solana.ts';
import { staticKeys } from './svm.ts';

export const SOURCE = 'solana rpc simulateTransaction';
/** SOL leaving the wallet beyond this is treated as an asset leaving, not fees, rent and tips. */
export const FEE_ALLOWANCE_LAMPORTS = 10_000_000;

export interface Simulation {
  ok: boolean;
  error?: string;
  /** Token balance change of the owner's accounts, by mint, in base units. Negative leaves the wallet. */
  tokens?: Record<string, string>;
  /** Change of the owner's own SOL balance in lamports, fees included. */
  lamports?: string;
  fetched_at: string;
}
type Rpc = (method: string, params: unknown[]) => Promise<any>;

const tokenOf = (acc: any, owner: string): { mint: string; amount: bigint } | null => {
  const info = acc?.data?.parsed?.info;
  return acc?.data?.parsed?.type === 'account' && info?.owner === owner && info?.mint ? { mint: info.mint, amount: BigInt(info.tokenAmount?.amount ?? '0') } : null;
};

export async function simulate(transaction: string, owner: string, call: Rpc = solanaRpc, clock = Date.now): Promise<Simulation> {
  const fetched_at = new Date(clock()).toISOString();
  try {
    const keys = [...new Set([owner, ...staticKeys(transaction)])].slice(0, 100);
    const before = (await call('getMultipleAccounts', [keys, { encoding: 'jsonParsed', commitment: 'processed' }])).value as any[];
    const run = (await call('simulateTransaction', [transaction, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'processed', accounts: { encoding: 'jsonParsed', addresses: keys } }])).value;
    if (run.err) return { ok: false, error: typeof run.err === 'string' ? run.err : JSON.stringify(run.err).slice(0, 160), fetched_at };
    const after = run.accounts as any[];
    if (!Array.isArray(after) || after.length !== keys.length) return { ok: false, error: 'the simulator returned no account states', fetched_at };
    const tokens: Record<string, bigint> = {};
    keys.forEach((_, i) => {
      const b = tokenOf(before[i], owner), a = tokenOf(after[i], owner);
      const mint = (a ?? b)?.mint;
      if (mint) tokens[mint] = (tokens[mint] ?? 0n) + (a?.amount ?? 0n) - (b?.amount ?? 0n);
    });
    const lamports = BigInt(after[0]?.lamports ?? 0) - BigInt(before[0]?.lamports ?? 0);
    return { ok: true, tokens: Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, v.toString()])), lamports: lamports.toString(), fetched_at };
  } catch (err) {
    return { ok: false, error: `simulation could not be run: ${(err as Error).message}`, fetched_at };
  }
}

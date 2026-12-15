/** One upstream response, kept with where and when it came from. */
export interface Fetched { ok: boolean; status: number; data: any; source: string; fetched_at: string }

export interface Evidence {
  mint: string;
  amountUsd: number;
  agentOutAmount?: string;
  info: Fetched;
  pools: Fetched;            // data: CoinGecko pool objects
  holders: Fetched;
  coinPrice?: Fetched;       // only for tokens CoinGecko lists
  trades: Record<string, Fetched>;
  liquidity: Record<string, Fetched>;
  majorPrices?: Fetched;     // CoinGecko coin prices of the large assets that count as real money, by mint
  composition?: Fetched;     // both sides of each trusted pool, for judging pulls
  quoteSmall: Fetched;
  quote: Fetched;
  sellQuote?: Fetched;
  stakePool?: Fetched;       // only looked up when an authority is active
}

export type Status = 'pass' | 'decline' | 'review' | 'info' | 'not_available' | 'not_run';

export interface Check {
  id: string;
  status: Status;
  message: string;
  value: number | string | boolean | null;
  threshold: number | string | null;
  source: string | null;
  fetched_at: string | null;
}

export interface Verdict {
  service: string;
  version: 1;
  id: string;
  verdict: 'APPROVE' | 'DECLINE' | 'REVIEW';
  /** Where the answer came from: a full check made now, or a warning already on the network. */
  source: 'fresh' | 'network';
  /** Warning types that had expired and that this fresh check raised again. */
  reraised?: string[];
  /** On every DECLINE: what the verdict does and does not say. */
  notice?: string;
  requestHash: string;
  mint: string;
  amountUsd: number;
  checkedAt: string;
  established: { is: boolean; depthUsd: number | null; ageDays: number | null; dex: string | null; pool: string | null };
  reasons: string[];
  checks: Check[];
  network?: { flags: { id: string; type: string; detectedBy: string; flaggedAt: string; expiresAt: string; recordHash: string; lastCheckedAt?: string }[] };
  attribution: { text: string; url: string };
  /** Only on checks paid through x402: what was paid, by whom, and the Solana transaction. */
  payment?: { signature: string; amountUsdc: string; payer: string; network: string; asset: string; payTo: string; facilitator: string; settledAt: string };
}

export interface SignedVerdict extends Verdict { signature: { alg: 'ed25519'; publicKey: string; value: string } }

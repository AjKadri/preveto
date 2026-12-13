// CoinGecko and Jupiter clients: paced, with timeout and backoff. They never throw.
import type { Fetched } from './types.ts';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Allows short bursts, then holds to the steady rate. */
function bucket(perSec: number, burst: number) {
  let tokens = burst, last = Date.now();
  return async () => {
    for (;;) {
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * perSec); last = now;
      if (tokens >= 1) { tokens--; return; }
      await sleep(((1 - tokens) / perSec) * 1000);
    }
  };
}
const cgSlot = bucket(7, 40);   // under 500 calls a minute
const jupSlot = bucket(6, 20);  // under about 100 per 10 s

async function get(url: string, source: string, headers: Record<string, string>, slot: () => Promise<void>): Promise<Fetched> {
  for (let attempt = 0; ; attempt++) {
    await slot();
    const fetched_at = new Date().toISOString();
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
      const data: any = await r.json().catch(() => null);
      if (r.status === 429 && attempt < 2) { await sleep(500 * 2 ** attempt); continue; }
      return { ok: r.ok && data !== null, status: r.status, data, source, fetched_at };
    } catch (err) {
      return { ok: false, status: 0, data: { error: (err as Error).name }, source, fetched_at };
    }
  }
}

/** `unwrap` returns the JSON:API payload; errors become { error }. */
export async function coingecko(path: string, unwrap: (body: any) => any): Promise<Fetched> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error('COINGECKO_API_KEY is not set');
  const f = await get(`https://pro-api.coingecko.com/api/v3${path}`, path.split('?')[0], { 'x-cg-pro-api-key': key }, cgSlot);
  const data = f.ok ? unwrap(f.data) : { error: f.data?.status?.error_message ?? f.data?.error ?? `HTTP ${f.status}` };
  return { ...f, ok: f.ok && data !== undefined && data !== null, data };
}

export function jupiter(inputMint: string, outputMint: string, amount: string): Promise<Fetched> {
  const q = new URLSearchParams({ inputMint, outputMint, amount, slippageBps: '100' });
  return get(`https://api.jup.ag/swap/v1/quote?${q}`, `jupiter /swap/v1/quote ${inputMint.slice(0, 4)}>${outputMint.slice(0, 4)}`, {}, jupSlot);
}

export const SERVICE_NAME = 'Preveto'; // the one place the name is set
/** Lower-case form for tool names and on-chain memos. */
export const SERVICE_ID = SERVICE_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** Where the service is reached from outside. Shown in every code sample. */
export const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://preveto.ajkadri.dev').replace(/\/$/, '');
export const ATTRIBUTION = { text: 'Powered by CoinGecko API', url: 'https://www.coingecko.com/en/api' };

export const SOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
/** Depth only counts in pools paired with these. Pools against anything else can report any reserve they like. */
export const TRUSTED_QUOTES = new Set([SOL, USDC, USDT, 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn']);

export const T = {
  establishedDepthUsd: 100_000,
  establishedAgeDays: 30,
  tooNewHours: 24,
  minDepthUsd: 1_000,
  maxPoolSharePct: 2,
  maxImpactPct: 5,
  maxOverpayPct: 10,
  maxUnderpricePct: 10,
  maxPriceAgeSec: 300,
  maxTop10Pct: 50,
  pullWindowMin: 60,
  maxPullPct: 20,
};

export const DEFAULT_AMOUNT_USD = 100;
export const FRESHNESS_MS = 30_000;

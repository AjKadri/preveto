# Preveto

**Catch bad trades before your agent signs. When one agent hits a bad token or pool, every agent is warned.**

A check an AI agent runs before it moves money on Solana. It answers **APPROVE**, **DECLINE** or **REVIEW**, with every reason grounded in data. A fresh check takes about a second; the answer is instant when the network already holds a flag.

**Live: https://preveto.ajkadri.dev** · free to try, no wallet, no key. [Feed](https://preveto.ajkadri.dev/app/feed) · [Docs](https://preveto.ajkadri.dev/docs)

[Powered by CoinGecko API](https://www.coingecko.com/en/api)

![Landing page with a real decline and live network figures](docs/screenshots/home.png)

| A decline, with every check, source and signature | The network feed |
|---|---|
| ![A signed DECLINE verdict with its checks](docs/screenshots/decline.png) | ![Live feed of liquidity pulls and other flags](docs/screenshots/feed.png) |

![Batches of flag records written to Solana](docs/screenshots/solana.png)

Screenshots taken from the live site on 14 December 2026.

## Setup
Needs Node 24 or newer and a CoinGecko API key (Analyst plan). There are no packages to install.

    cp .env.example .env   # add your key
    npm start              # website on port 8787, app at /app
    npm test

Full docs: https://preveto.ajkadri.dev/docs

## API
| Call | Does |
|---|---|
| `POST /check` `{ "mint", "amountUsd"?, "quoteOutAmount"? }` | A signed verdict |
| `POST /mcp` | The same check as an MCP tool, `preveto_check_trade` |
| `POST /recheck` `{ "mint" }` | Look again; ends flags that no longer hold |
| `GET /api/feed` | Flags raised, cleared and expired, with their Solana anchors |
| `GET /api/records/:n` | One record and what is needed to recompute its anchored hash |
| `POST /api/verify` (a verdict) | Whether the signature is ours |

## Demo agent (paper trading)
`src/agent.ts` picks tokens from live trending, new and high-volume pools, quotes a $100 buy on Jupiter, asks Preveto, and records a paper buy only on a fresh, signed APPROVE. It holds no wallet and signs nothing.

One unattended hour on 14 December 2026 ([full log](docs/agent-run-2026-12-14.jsonl)): 180 tokens considered, 8 paper buys, 172 refusals, each with its reasons (146 DECLINE, 26 REVIEW). Most candidates came from brand-new pools.

## How Coingecko API is used
Token authorities, pool depth, trades, liquidity events and top holders come from the on-chain endpoints; a liquidity pull is judged only on the SOL and stablecoins that left, against the SOL and stablecoins the token's pools still hold (pool composition); reference prices from the coin price endpoint; known issuers from the RWA endpoints.

## How Solana is used
Jupiter quotes show what a trade would really pay. Mint authorities and stake pools are read on-chain. Batches of flag records are fingerprinted in Memo transactions, so history cannot be quietly changed.

Deploying: see [deploy/README.md](deploy/README.md).

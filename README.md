# Preveto

A check an AI agent runs before it moves money on Solana. It answers **APPROVE**, **DECLINE** or **REVIEW**, with every reason grounded in data. A fresh check takes about a second; the answer is instant when the network already holds a flag.

[Powered by CoinGecko API](https://www.coingecko.com/en/api)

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

## How Coingecko API is used
Token authorities, pool depth, trades, liquidity events and top holders come from the on-chain endpoints; reference prices from the coin price endpoint; known issuers from the RWA endpoints.

## How Solana is used
Jupiter quotes show what a trade would really pay. Mint authorities and stake pools are read on-chain. Batches of flag records are fingerprinted in Memo transactions, so history cannot be quietly changed.

Deploying: see [deploy/README.md](deploy/README.md).

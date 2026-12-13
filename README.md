# Preveto

A check an AI agent runs before it moves money on Solana. It answers **APPROVE**, **DECLINE** or **REVIEW**, with every reason grounded in data. A fresh check takes about a second; the answer is instant when the network already holds a flag.

[Powered by CoinGecko API](https://www.coingecko.com/en/api)

## Setup
Needs Node 24 or newer and a CoinGecko API key (Analyst plan). There are no packages to install.

    cp .env.example .env   # add your key
    npm start              # http://127.0.0.1:8787
    npm test               # no key needed

Set `SCANNER=1` in `.env` to watch for liquidity pulls.

## API
| Call | Does |
|---|---|
| `POST /check` `{ "mint", "amountUsd"?, "quoteOutAmount"? }` | A signed verdict |
| `POST /mcp` | The same check as an MCP tool, `preveto_check_trade` |
| `POST /recheck` `{ "mint" }` | Look again; ends flags that no longer hold |
| `GET /flags` | Active flags and totals |
| `GET /anchors` | Flag batches written to Solana |
| `POST /verify` (a verdict), `GET /pubkey` | Check a signature |

## How Coingecko API is used
Token authorities, pool depth, trades, liquidity events and top holders come from the on-chain endpoints; reference prices from the coin price endpoint; known issuers from the RWA endpoints.

## How Solana is used
Jupiter quotes show what a trade would really pay. Mint authorities and stake pools are read on-chain. Batches of flag records are fingerprinted in Memo transactions, so history cannot be quietly changed.

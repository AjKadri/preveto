# Preveto

**Catch bad trades before your agent signs. One check protects every agent after it.**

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
| `POST /check` `{ "mint", "amountUsd"?, "quoteOutAmount"?, "fresh"? }` | A signed verdict |
| `POST /x402/check` | The same check, paid per call: 0.005 USDC on Solana mainnet through x402, no key. The verdict carries a `payment` field. See [docs](https://preveto.ajkadri.dev/docs#x402) |
| `POST /mcp` | The same check as an MCP tool, `preveto_check_trade` |
| `POST /recheck` `{ "mint" }` | Look again; ends flags that no longer hold |
| `GET /api/feed` | Flags raised, cleared and expired, with their Solana anchors |
| `GET /api/records/:n` | One record and what is needed to recompute its anchored hash |
| `POST /api/verify` (a verdict) | Whether the signature is ours |

## Demo agent (paper trading)
`src/agent.ts` picks tokens from live trending, new and high-volume pools, quotes a $100 buy on Jupiter, asks Preveto, and records a paper buy only on a fresh, signed APPROVE. It holds no wallet and signs nothing.

One unattended hour on 14 December 2026 ([full log](docs/agent-run-2026-12-14.jsonl)): 180 tokens considered, 8 paper buys, 172 refusals, each with its reasons (146 DECLINE, 26 REVIEW). Most candidates came from brand-new pools.

## Verify it
**Warnings are current.** A network warning shows when it was raised, last re-checked and expires. Flags are re-checked at least hourly and when served stale; expiry leads to a full check, never an approval.

**What happened afterwards.** Every token from the demo agent's hour is measured again the same way, all 180 together: SOL and stablecoins left in its pools, whether a $100 position can be sold back, and what a $100 buy costs now. Counts only, each out of the number that could be measured.

First snapshot, 14 December 2026 22:04 UTC, 1.7 to 2.7 hours after the decisions:

| | Paper bought (8) | Declined (146) | Review (26) |
|---|---|---|---|
| Cannot be sold back | 0 of 8 | 86 of 146 | 4 of 26 |
| Under $1,000 of SOL and stablecoins left | 0 of 8 | 144 of 146 | 19 of 26 |
| $100 position now returns under $50 | 0 of 8 | 105 of 144 | 12 of 25 |
| $100 position now returns $90 or more | 7 of 8 | 4 of 144 | 6 of 25 |
| Price down more than half | 0 of 8 | 9 of 144 | 4 of 22 |
| Price up more than half | 0 of 8 | 5 of 144 | 5 of 22 |

Second snapshot, 15 December 2026 08:33 UTC, 12.4 to 13.1 hours after the decisions:

| | Paper bought (8) | Declined (146) | Review (26) |
|---|---|---|---|
| Cannot be sold back | 0 of 8 | 84 of 146 | 4 of 26 |
| Under $1,000 of SOL and stablecoins left | 0 of 8 | 144 of 146 | 20 of 26 |
| $100 position now returns under $50 | 0 of 8 | 105 of 144 | 12 of 25 |
| $100 position now returns $90 or more | 4 of 8 | 5 of 144 | 6 of 25 |
| Price down more than half | 0 of 8 | 9 of 144 | 4 of 22 |
| Price up more than half | 0 of 8 | 5 of 144 | 6 of 22 |

Third snapshot, 15 December 2026 12:03 UTC, 15.7 to 16.6 hours after the decisions:

| | Paper bought (8) | Declined (146) | Review (26) |
|---|---|---|---|
| Cannot be sold back | 0 of 8 | 84 of 146 | 4 of 26 |
| Under $1,000 of SOL and stablecoins left | 0 of 8 | 143 of 146 | 20 of 26 |
| $100 position now returns under $50 | 0 of 8 | 105 of 144 | 12 of 25 |
| $100 position now returns $90 or more | 5 of 8 | 5 of 144 | 7 of 25 |
| Price down more than half | 0 of 8 | 8 of 144 | 4 of 22 |
| Price up more than half | 0 of 8 | 5 of 144 | 6 of 22 |

How to read it: most declined tokens were thin from the start, so a low return often reflects the pool at the time of the decision, not a later collapse. The short windows prove nothing about the approved tokens: all 8 can still be sold back and none lost its liquidity, but the $100 return is below $90 for three of them ($70 to $85, prices down 13% to 28%), which is ordinary price movement, not a pulled pool. A snapshot at about 24 hours follows. Reproduce with `scripts/outcomes.ts` and [the agent's log](docs/agent-run-2026-12-14.jsonl).

## How Coingecko API is used
Token authorities, pool depth, trades, liquidity events and top holders come from the on-chain endpoints; pool depth and liquidity pulls are judged only on the money side of each pool (SOL, stablecoins, JitoSOL or large assets such as WBTC, cbBTC, WETH and mSOL, from pool composition; the large assets valued at CoinGecko's coin price), never on the pool's own price for its token; a liquidity pull is judged only on the SOL and stablecoins that left, against the SOL and stablecoins the token's pools still hold (pool composition); reference prices from the coin price endpoint; known issuers from the RWA endpoints.

## How Solana is used
Paid checks settle in USDC on Solana mainnet over x402: the caller signs a transfer, a facilitator submits it, and the transaction signature is stored in the signed verdict. First settled payment: [32a9Mw…n9kg](https://solscan.io/tx/32a9MwrMdPjfXZCsf42GdUwXTuCRLbdzaq3d3mA9DNuFDkRhgvU5G3kghhSAjqQd8n2HPm9py5BrAomxv7Bmn9kg), made by a test buyer (`scripts/x402-pay.ts`) on 15 December 2026. Jupiter quotes show what a trade would really pay. An optional unsigned transaction is simulated on Solana to confirm it delivers the token, at about the quoted amount, spending one asset (see the docs). Mint authorities and stake pools are read on-chain. Batches of flag records are fingerprinted in Memo transactions, so history cannot be quietly changed.

## What's next
- Agent-set stricter limits, for example a lower price-impact ceiling.
- A watch endpoint for tokens an agent already holds.
- Any-to-any swaps, not only buys of a token with SOL or a stablecoin.
- More chains.
- Own reserve tracking where CoinGecko has no liquidity events.
- Wider scanner coverage across more exchanges.
- Open rules, with independent co-signers on verdicts.
- A fallback payment service for x402, so paid checks do not depend on one facilitator.

Deploying: see [deploy/README.md](deploy/README.md).

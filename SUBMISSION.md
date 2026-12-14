# LongTail Scout — Superteam Earn Submission (CoinGecko Long Tail, AI Agents track)

**Project name:** LongTail Scout

**One-liner:** An autonomous scouting agent that patrols Solana's long tail, scores every asset on liquidity authenticity, volatility anomaly and onchain activity match, and answers natural-language questions with a full evidence trail.

**Track:** AI Agents

**Live demo:** https://toniadreal.github.io/longtail-scout/

**GitHub repo:** https://github.com/ToniAdreal/longtail-scout

**Demo video:** https://github.com/ToniAdreal/longtail-scout/releases/download/v1.0.0/longtail-scout-demo.mp4 (109 s, 1920x1080, narrated)

**Team X handle:** @toniadreal_lab

## How the CoinGecko API is used

The CoinGecko API is the core of the product, not an accessory:

- `/coins/markets?category=solana-ecosystem` builds the scouting universe (price, market cap, volume, 24h/7d changes, intraday range, global rank) and defines the long tail as rank > 100.
- `/coins/{id}` provides categories (tokenized-stock detection) and the Solana mint address that keys every onchain lookup.
- The GeckoTerminal API (CoinGecko's onchain data product) provides Solana DEX pool reserves and volumes per mint, feeding the liquidity-authenticity dimension.

All three run on the free tier; an optional Analyst/demo key raises limits.

## How Solana is used

Read-only onchain data only: `getTokenSupply`, `getTokenLargestAccounts` (holder concentration) and `getSignaturesForAddress` (activity rate vs market-cap tier) over public mainnet RPC with endpoint fallbacks. No wallet connection, no signing, no transactions — the "Solana onchain data" path from the track rules.

## What the agent does

Planner → tools (CoinGecko, GeckoTerminal, Solana RPC) → three-dimension scoring with risk flags → round-over-round memory diff → ranked report with per-asset evidence. Deterministic, transparent reasoning; a rule-based natural-language query layer ("tokenized stocks with market cap under $50M and score above 50", "which assets doubled liquidity since the last run?") shows its own parse. Runs offline on a labeled recorded snapshot (zero keys) or live in the browser.

## CoinGecko API feedback

- The `solana-ecosystem` category on `/coins/markets` is a great universe builder, but there is no server-side "rank > N" filter; long-tail screening currently means paging 750 assets client-side. A `min_market_cap_rank` parameter would help.
- `/coins/{id}` is required per asset just to get `platforms.solana` and categories. A lightweight batch endpoint for platforms+categories (or including `platforms` in markets responses) would cut enrichment calls by ~95% and ease free-tier rate limits.
- GeckoTerminal pool data is excellent, but pool lists cap at 20 with no documented total-liquidity aggregate; a token-level `total_liquidity_usd` field would simplify authenticity scoring.
- Free-tier 429s on `/coins/{id}` arrive without `Retry-After` headers; adding them would make client backoff much more polite.
- `price_change_percentage_7d_in_currency` naming is inconsistent with the 24h field; aligning names would reduce client bugs.

## Verification

- `npm test` — vitest suites for the scoring engine (liquidity anomaly, volatility thresholds, holder concentration, missing-data degradation), the query parser, and the offline agent loop.
- `npm run build` — static export; demo runs with zero keys in snapshot mode.
- `npm run scout:offline` — prints the recorded snapshot with zero network access.

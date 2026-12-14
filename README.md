# LongTail Scout

**An autonomous scouting agent for Solana long-tail assets.** LongTail Scout patrols the Solana ecosystem beyond CoinGecko's top 100, scores every asset on liquidity authenticity, volatility anomaly and onchain activity match, remembers previous runs, and answers questions like *"tokenized stocks with market cap under $50M and score above 50"* — with every number traceable to a raw upstream value.

**Live demo:** https://toniadreal.github.io/longtail-scout/

![LongTail Scout dashboard](docs/screenshot-dashboard.png)

## What it does

1. **Plans** a scouting run: builds the universe from the CoinGecko `solana-ecosystem` category and filters to the long tail (global market-cap rank > 100).
2. **Calls tools**: CoinGecko market data and coin detail, GeckoTerminal DEX pool reserves (CoinGecko's onchain data product), and read-only Solana RPC reads (`getTokenSupply`, `getTokenLargestAccounts`, `getSignaturesForAddress`).
3. **Scores** each asset on three documented dimensions and derives risk flags.
4. **Remembers** the previous run and diffs scores, DEX liquidity and flags round-over-round.
5. **Reports** a ranked watchlist with a full evidence trail per asset, and answers deterministic natural-language queries over the results.

Reasoning is deterministic and rule-based — no LLM dependency, and none is claimed. The query parser shows exactly how each question was interpreted.

## How the CoinGecko API is used

The CoinGecko API is the product's core data source:

- `GET /coins/markets?category=solana-ecosystem` builds the scouting universe: price, market cap, 24h/7d changes, volume, intraday range, supplies and global rank for up to 750 Solana-ecosystem assets.
- `GET /coins/{id}` enriches each candidate with categories (used to detect tokenized stocks) and the Solana mint address (`platforms.solana`) that keys all onchain lookups.
- The **GeckoTerminal API** (CoinGecko's onchain data product) supplies Solana DEX pool reserves and volumes per mint: `GET /networks/solana/tokens/{mint}/pools`.

Everything runs on the free tier with no key. An optional demo/Analyst key (`COINGECKO_API_KEY`) raises rate limits and is injected as the `x-cg-demo-api-key` header.

## How Solana is used

Solana is used strictly through **read-only onchain data** — the hackathon's "Solana onchain data" path:

- `getTokenSupply` — total supply for holder-concentration math.
- `getTokenLargestAccounts` — top-10 holder share (dispersion / concentration risk).
- `getSignaturesForAddress` — recent signature rate as an onchain activity proxy, compared against the rate expected for the asset's market-cap tier.

No wallet is connected, nothing is signed, and no transaction is ever sent. Public RPC endpoints are tried with fallbacks; each read degrades independently to a null field instead of failing the run.

## Scoring methodology

**Liquidity authenticity** (higher = deeper, more believable liquidity)
- Depth: `clamp((log10(dexLiquidity/marketCap) + 3) / 2.3 · 100)` — 20% of market cap scores 100, 0.1% scores 0. Near-zero depth caps the dimension at 35.
- Volume sanity: 100 inside 2–50% daily turnover, decaying 55 points per decade outside (thin or wash-like).
- Dispersion: `(1 − top10HolderShare) · 100`.
- Weights 0.45 / 0.30 / 0.25. Flags: `LOW_DEX_LIQUIDITY` (< $25K), `VOLUME_MARKETCAP_ANOMALY` (turnover > 200% or < 0.2%), `HOLDER_CONCENTRATION` (top-10 > 70%).

**Volatility anomaly** (higher = more anomalous price action)
- `13·√|Δ24h|`, `220·(high−low)/price`, `9·√|Δ7d|`; weights 0.50 / 0.30 / 0.20. Anomaly ≥ 70 raises `EXTREME_VOLATILITY`.

**Onchain activity match** (higher = chain activity fits the market-cap tier)
- Expected signatures/hour: `5·10^(log10(marketCap) − 7)`, clamped 0.2–500. Match: `clamp(100 + 60·log10(rate/expected))`, plus live DEX pool presence (weight 0.20). Flags: `THIN_ONCHAIN_ACTIVITY`, `ACTIVITY_MARKETCAP_MISMATCH`.

**Composite Scout Score** = `0.40·Liquidity + 0.30·Activity + 0.30·(100 − Volatility)`, renormalized over available dimensions. Missing inputs yield null sub-scores and `MISSING_*` flags — the engine never fabricates a value.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # vitest: scoring, query parser, agent loop
npm run build        # static export to out/
npm run snapshot     # re-record the real-data demo snapshot (live APIs)
npm run scout:offline  # print the recorded snapshot, zero network
```

### Demo modes

- **Snapshot mode (default):** runs entirely offline on a recorded snapshot of real CoinGecko / GeckoTerminal / Solana RPC responses, labeled with its capture timestamp. Zero keys required.
- **Live mode:** repeats the same fetch plan in the browser against the live APIs and diffs against the previous run's memory.

## Project layout

```
src/lib/coingecko.ts   CoinGecko + GeckoTerminal clients
src/lib/solana.ts      Read-only Solana RPC client (endpoint fallbacks)
src/lib/scoring.ts     Three-dimension scoring engine + risk flags
src/lib/agent.ts       Agent loop: plan → tools → score → memory diff → report
src/lib/query.ts       Deterministic natural-language query parser
src/lib/snapshot.ts    Recorded snapshot loading + live fetch orchestration
src/app/page.tsx       Dashboard UI
tests/                 Vitest suites (scoring, query, agent)
scripts/               Snapshot recording + offline verification
```

## Honesty rules

- Every score cites its raw inputs in the asset evidence panel.
- Snapshot data is labeled with its capture time; live data is labeled live.
- No price predictions, no fabricated data, no fake LLM claims. Scores are research triage, not investment advice.

## License

MIT — see [LICENSE](LICENSE).

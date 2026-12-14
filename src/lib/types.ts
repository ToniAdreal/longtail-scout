/**
 * Core domain types for LongTail Scout.
 *
 * Every numeric field traces back to a raw value returned by the CoinGecko
 * API, the GeckoTerminal onchain API, or a read-only Solana RPC call.
 * Fields that an upstream source did not provide stay `null` — the scoring
 * engine degrades explicitly instead of inventing values.
 */

export interface MarketAsset {
  /** CoinGecko coin id, e.g. "jupiter-exchange-solana". */
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  /** CoinGecko market-cap rank (global). Long tail = rank > 100. */
  marketCapRank: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fullyDilutedValuationUsd: number | null;
  volume24hUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  priceChange24hPct: number | null;
  priceChange7dPct: number | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  athChangePct: number | null;
  /** CoinGecko categories, e.g. ["Solana Ecosystem", "Tokenized Stocks"]. */
  categories: string[];
  /** Solana mint address (from CoinGecko platforms.solana), if any. */
  solanaMint: string | null;
}

export interface OnchainPoolData {
  /** Sum of reserve_in_usd across the token's top Solana pools (GeckoTerminal). */
  dexLiquidityUsd: number | null;
  /** Sum of 24h volume across those pools, USD. */
  dexVolume24hUsd: number | null;
  poolCount: number;
  topPoolName: string | null;
  topPoolDex: string | null;
}

export interface SolanaActivity {
  /** Total token supply from getTokenSupply (UI amount). */
  tokenSupplyUi: number | null;
  /** Share of supply held by the 10 largest token accounts, 0..1. */
  top10HolderShare: number | null;
  /** Number of recent signatures returned by getSignaturesForAddress (limit 1000). */
  recentSignatureCount: number | null;
  /** Seconds covered by the returned signature window, if computable. */
  signatureWindowSeconds: number | null;
}

export interface AssetBundle {
  market: MarketAsset;
  onchain: OnchainPoolData | null;
  solana: SolanaActivity | null;
}

export type RiskFlag =
  | "LOW_DEX_LIQUIDITY"
  | "VOLUME_MARKETCAP_ANOMALY"
  | "HOLDER_CONCENTRATION"
  | "EXTREME_VOLATILITY"
  | "THIN_ONCHAIN_ACTIVITY"
  | "ACTIVITY_MARKETCAP_MISMATCH"
  | "MISSING_MARKET_DATA"
  | "MISSING_ONCHAIN_DATA"
  | "MISSING_SOLANA_DATA";

export interface DimensionScore {
  /** 0..100, or null when the dimension has no usable inputs. */
  score: number | null;
  /** Human-readable derivation lines citing raw inputs. */
  evidence: string[];
}

export interface ScoredAsset {
  bundle: AssetBundle;
  /** Liquidity authenticity: is the traded liquidity real and deep enough? */
  liquidity: DimensionScore;
  /** Volatility anomaly: higher = more anomalous (riskier) price action. */
  volatility: DimensionScore;
  /** Onchain activity match: does chain activity fit the market-cap tier? */
  activity: DimensionScore;
  /** Composite Scout Score 0..100 (weights renormalize over available dims). */
  scoutScore: number | null;
  flags: RiskFlag[];
}

export interface SnapshotMeta {
  capturedAt: string;
  source: string;
  assetCount: number;
  notes: string;
}

export interface Snapshot {
  meta: SnapshotMeta;
  assets: AssetBundle[];
}

export interface AgentStep {
  name: string;
  detail: string;
  durationMs: number;
  status: "ok" | "degraded" | "failed";
}

export interface MemoryDiff {
  assetId: string;
  symbol: string;
  scoreDelta: number | null;
  liquidityDeltaPct: number | null;
  volumeDeltaPct: number | null;
  newFlags: RiskFlag[];
  clearedFlags: RiskFlag[];
}

export interface ScoutReport {
  generatedAt: string;
  mode: "snapshot" | "live";
  steps: AgentStep[];
  ranked: ScoredAsset[];
  watchlist: ScoredAsset[];
  avoidList: ScoredAsset[];
  memoryDiffs: MemoryDiff[];
  narrative: string[];
}

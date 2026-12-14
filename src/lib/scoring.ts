/**
 * Three-dimension scoring engine.
 *
 * Every sub-score is a documented, deterministic function of raw upstream
 * values (CoinGecko market data, GeckoTerminal pool reserves, Solana RPC
 * reads). Each dimension returns evidence lines citing the exact inputs, so
 * any score can be re-derived by hand. When inputs are missing the
 * dimension returns null and the composite renormalizes its weights —
 * the engine never fabricates a value.
 *
 * Dimensions:
 *  1. Liquidity authenticity (higher = deeper, more believable liquidity)
 *  2. Volatility anomaly     (higher = more anomalous price action)
 *  3. Onchain activity match (higher = chain activity fits the MC tier)
 *
 * Composite Scout Score = 0.40·Liquidity + 0.30·Activity + 0.30·(100 − Volatility)
 */

import type {
  AssetBundle,
  DimensionScore,
  RiskFlag,
  ScoredAsset,
} from "./types";
import { clamp, fmtPct, fmtRatio, fmtUsd } from "./format";

export const LOW_LIQUIDITY_THRESHOLD_USD = 25_000;
export const HOLDER_CONCENTRATION_THRESHOLD = 0.7;
export const EXTREME_VOLATILITY_THRESHOLD = 70;

function weightedMean(parts: Array<{ value: number | null; weight: number }>): number | null {
  const available = parts.filter(
    (p): p is { value: number; weight: number } => p.value !== null && Number.isFinite(p.value),
  );
  if (available.length === 0) return null;
  const totalWeight = available.reduce((s, p) => s + p.weight, 0);
  return available.reduce((s, p) => s + p.value * p.weight, 0) / totalWeight;
}

/** Liquidity depth: log-scaled DEX-liquidity / market-cap ratio. */
export function liquidityDepthScore(dexLiquidityUsd: number | null, marketCapUsd: number | null): number | null {
  if (dexLiquidityUsd === null || marketCapUsd === null || marketCapUsd <= 0) return null;
  const ratio = dexLiquidityUsd / marketCapUsd;
  if (ratio <= 0) return 0;
  // log10(ratio) = -3 (0.1%) -> 0 ; -0.7 (~20%) -> 100
  return clamp(((Math.log10(ratio) + 3) / 2.3) * 100, 0, 100);
}

/** Volume sanity: 24h turnover in a healthy band scores highest. */
export function volumeSanityScore(volume24hUsd: number | null, marketCapUsd: number | null): number | null {
  if (volume24hUsd === null || marketCapUsd === null || marketCapUsd <= 0) return null;
  const turnover = volume24hUsd / marketCapUsd;
  if (turnover <= 0) return 0;
  const logT = Math.log10(turnover);
  // Healthy band: turnover 0.02..0.5 (log10 -1.7..-0.3) -> 100.
  // Decays 55 points per decade outside the band (thin or wash-like).
  if (logT >= -1.7 && logT <= -0.3) return 100;
  if (logT < -1.7) return clamp(100 - (-1.7 - logT) * 55, 0, 100);
  return clamp(100 - (logT + 0.3) * 55, 0, 100);
}

/** Holder dispersion: 1 − top-10 share, scaled to 0..100. */
export function holderDispersionScore(top10Share: number | null): number | null {
  if (top10Share === null) return null;
  return clamp((1 - top10Share) * 100, 0, 100);
}

export function scoreLiquidity(bundle: AssetBundle): DimensionScore {
  const { market, onchain, solana } = bundle;
  const evidence: string[] = [];

  const depth = liquidityDepthScore(onchain?.dexLiquidityUsd ?? null, market.marketCapUsd);
  if (depth !== null && onchain?.dexLiquidityUsd != null && market.marketCapUsd) {
    evidence.push(
      `DEX liquidity ${fmtUsd(onchain.dexLiquidityUsd)} across ${onchain.poolCount} Solana pool(s) = ${fmtRatio(onchain.dexLiquidityUsd / market.marketCapUsd)} of market cap ${fmtUsd(market.marketCapUsd)} → depth ${depth.toFixed(0)}/100`,
    );
  } else {
    evidence.push("DEX liquidity or market cap unavailable → depth component skipped");
  }

  const sanity = volumeSanityScore(market.volume24hUsd, market.marketCapUsd);
  if (sanity !== null && market.volume24hUsd !== null && market.marketCapUsd) {
    evidence.push(
      `24h turnover ${fmtUsd(market.volume24hUsd)} / ${fmtUsd(market.marketCapUsd)} = ${fmtRatio(market.volume24hUsd / market.marketCapUsd)} → volume sanity ${sanity.toFixed(0)}/100`,
    );
  } else {
    evidence.push("24h volume or market cap unavailable → volume sanity skipped");
  }

  const dispersion = holderDispersionScore(solana?.top10HolderShare ?? null);
  if (dispersion !== null && solana?.top10HolderShare != null) {
    evidence.push(
      `Top-10 token accounts hold ${(solana.top10HolderShare * 100).toFixed(1)}% of supply (Solana RPC) → dispersion ${dispersion.toFixed(0)}/100`,
    );
  } else {
    evidence.push("Holder concentration unavailable → dispersion skipped");
  }

  let score = weightedMean([
    { value: depth, weight: 0.45 },
    { value: sanity, weight: 0.3 },
    { value: dispersion, weight: 0.25 },
  ]);
  // Authenticity requires actual depth: with near-zero DEX liquidity the
  // dimension is capped no matter how sane volume or dispersion look.
  if (score !== null && depth !== null && depth < 10) {
    score = Math.min(score, 35);
    evidence.push("Depth near zero → liquidity authenticity capped at 35/100");
  }
  return { score, evidence };
}

/** 24h-change anomaly component: 13·√|pct|, capped at 100. */
export function changeAnomalyScore(changePct: number | null): number | null {
  if (changePct === null) return null;
  return clamp(13 * Math.sqrt(Math.abs(changePct)), 0, 100);
}

/** Intraday range anomaly: (high − low) / price, scaled. */
export function rangeAnomalyScore(
  high: number | null,
  low: number | null,
  price: number | null,
): number | null {
  if (high === null || low === null || price === null || price <= 0) return null;
  const range = (high - low) / price;
  return clamp(range * 220, 0, 100);
}

export function scoreVolatility(bundle: AssetBundle): DimensionScore {
  const { market } = bundle;
  const evidence: string[] = [];

  const c24 = changeAnomalyScore(market.priceChange24hPct);
  if (c24 !== null) {
    evidence.push(`24h change ${fmtPct(market.priceChange24hPct)} → anomaly ${c24.toFixed(0)}/100`);
  }
  const range = rangeAnomalyScore(market.high24hUsd, market.low24hUsd, market.priceUsd);
  if (range !== null && market.high24hUsd !== null && market.low24hUsd !== null && market.priceUsd) {
    evidence.push(
      `24h range ${fmtUsd(market.low24hUsd)}–${fmtUsd(market.high24hUsd)} on price ${fmtUsd(market.priceUsd)} (${(((market.high24hUsd - market.low24hUsd) / market.priceUsd) * 100).toFixed(1)}% of price) → anomaly ${range.toFixed(0)}/100`,
    );
  }
  const c7 = market.priceChange7dPct === null ? null : clamp(9 * Math.sqrt(Math.abs(market.priceChange7dPct)), 0, 100);
  if (c7 !== null) {
    evidence.push(`7d change ${fmtPct(market.priceChange7dPct)} → anomaly ${c7.toFixed(0)}/100`);
  }
  if (c24 === null && range === null && c7 === null) {
    evidence.push("No price-change inputs available → volatility dimension skipped");
  }

  const score = weightedMean([
    { value: c24, weight: 0.5 },
    { value: range, weight: 0.3 },
    { value: c7, weight: 0.2 },
  ]);
  return { score, evidence };
}

/** Expected signature rate (per hour) for a market-cap tier. */
export function expectedSignaturesPerHour(marketCapUsd: number): number {
  return clamp(5 * Math.pow(10, Math.log10(marketCapUsd) - 7), 0.2, 500);
}

export function signaturesPerHour(
  count: number | null,
  windowSeconds: number | null,
): number | null {
  if (count === null) return null;
  if (count === 0) return 0;
  if (windowSeconds === null || windowSeconds <= 0) return null;
  return count / (windowSeconds / 3600);
}

/** Activity match: observed signature rate vs tier expectation (log scale). */
export function activityMatchScore(ratePerHour: number | null, marketCapUsd: number | null): number | null {
  if (ratePerHour === null || marketCapUsd === null || marketCapUsd <= 0) return null;
  if (ratePerHour <= 0) return 0;
  const expected = expectedSignaturesPerHour(marketCapUsd);
  const ratio = ratePerHour / expected;
  return clamp(100 + 60 * Math.log10(ratio), 0, 100);
}

export function scoreActivity(bundle: AssetBundle): DimensionScore {
  const { market, onchain, solana } = bundle;
  const evidence: string[] = [];

  const rate = signaturesPerHour(
    solana?.recentSignatureCount ?? null,
    solana?.signatureWindowSeconds ?? null,
  );
  const match = activityMatchScore(rate, market.marketCapUsd);
  if (match !== null && rate !== null && market.marketCapUsd) {
    const capped = (solana?.recentSignatureCount ?? 0) >= 1000;
    const rateText = `${capped ? "≥" : ""}${Math.round(rate).toLocaleString("en-US")}/h`;
    evidence.push(
      `${solana?.recentSignatureCount} recent signatures ≈ ${rateText} vs tier expectation ${expectedSignaturesPerHour(market.marketCapUsd).toFixed(2)}/h for ${fmtUsd(market.marketCapUsd)} market cap → match ${match.toFixed(0)}/100`,
    );
  } else if (solana?.recentSignatureCount === 0) {
    evidence.push("0 recent signatures on the mint account → match 0/100");
  } else {
    evidence.push("Signature rate or market cap unavailable → activity match skipped");
  }

  const poolPresence = onchain === null ? null : onchain.poolCount > 0 ? 100 : 0;
  if (poolPresence !== null && onchain) {
    evidence.push(
      onchain.poolCount > 0
        ? `${onchain.poolCount} live Solana DEX pool(s)${onchain.topPoolName ? `, top: ${onchain.topPoolName}` : ""} → presence 100/100`
        : "No Solana DEX pools found → presence 0/100",
    );
  }

  const score = weightedMean([
    { value: match, weight: 0.8 },
    { value: poolPresence, weight: 0.2 },
  ]);
  return { score, evidence };
}

export function deriveFlags(bundle: AssetBundle, scored: Omit<ScoredAsset, "bundle" | "flags">): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const { market, onchain, solana } = bundle;

  if (market.priceUsd === null || market.marketCapUsd === null || market.volume24hUsd === null) {
    flags.push("MISSING_MARKET_DATA");
  }
  if (onchain === null || onchain.dexLiquidityUsd === null) flags.push("MISSING_ONCHAIN_DATA");
  if (solana === null) flags.push("MISSING_SOLANA_DATA");

  if (onchain?.dexLiquidityUsd != null && onchain.dexLiquidityUsd < LOW_LIQUIDITY_THRESHOLD_USD) {
    flags.push("LOW_DEX_LIQUIDITY");
  }
  if (market.volume24hUsd !== null && market.marketCapUsd) {
    const turnover = market.volume24hUsd / market.marketCapUsd;
    if (turnover > 2 || turnover < 0.002) flags.push("VOLUME_MARKETCAP_ANOMALY");
  }
  if (solana?.top10HolderShare != null && solana.top10HolderShare > HOLDER_CONCENTRATION_THRESHOLD) {
    flags.push("HOLDER_CONCENTRATION");
  }
  if (scored.volatility.score !== null && scored.volatility.score >= EXTREME_VOLATILITY_THRESHOLD) {
    flags.push("EXTREME_VOLATILITY");
  }
  const rate = signaturesPerHour(solana?.recentSignatureCount ?? null, solana?.signatureWindowSeconds ?? null);
  if (solana !== null && (solana.recentSignatureCount === 0 || (rate !== null && rate < 0.25))) {
    flags.push("THIN_ONCHAIN_ACTIVITY");
  }
  if (rate !== null && market.marketCapUsd && market.marketCapUsd >= 10_000_000) {
    const ratio = rate / expectedSignaturesPerHour(market.marketCapUsd);
    if (ratio < 0.05) flags.push("ACTIVITY_MARKETCAP_MISMATCH");
  }
  return flags;
}

export function scoreAsset(bundle: AssetBundle): ScoredAsset {
  const liquidity = scoreLiquidity(bundle);
  const volatility = scoreVolatility(bundle);
  const activity = scoreActivity(bundle);

  const scoutScore = weightedMean([
    { value: liquidity.score, weight: 0.4 },
    { value: activity.score, weight: 0.3 },
    { value: volatility.score === null ? null : 100 - volatility.score, weight: 0.3 },
  ]);

  const partial = { liquidity, volatility, activity, scoutScore };
  const flags = deriveFlags(bundle, partial);
  return { bundle, ...partial, flags };
}

export function scoreAssets(bundles: AssetBundle[]): ScoredAsset[] {
  return bundles.map(scoreAsset);
}

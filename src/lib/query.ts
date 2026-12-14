/**
 * Deterministic natural-language query parser.
 *
 * LongTail Scout accepts questions like "tokenized stocks with market cap
 * under $10M and score above 60" or "which assets doubled DEX liquidity
 * since the last run?". Parsing is rule-based and fully transparent: the
 * parser returns the filter spec plus a plain-English explanation of how
 * the question was interpreted. No LLM is involved and none is claimed.
 */

import type { MemoryDiff, ScoredAsset } from "./types";
import { fmtUsd } from "./format";

export interface QuerySpec {
  /** Keep only tokenized-stock assets. */
  tokenizedStocksOnly: boolean;
  marketCapMinUsd: number | null;
  marketCapMaxUsd: number | null;
  minScoutScore: number | null;
  maxVolatilityAnomaly: number | null;
  minLiquidityScore: number | null;
  /** Require DEX liquidity growth vs memory, in percent (100 = doubled). */
  minLiquidityGrowthPct: number | null;
  /** Exclude assets carrying any risk flag. */
  excludeFlagged: boolean;
  /** Free-text symbol/name match, if the query names an asset. */
  textMatch: string | null;
  limit: number;
}

export interface ParsedQuery {
  spec: QuerySpec;
  explanation: string[];
  recognized: boolean;
}

const AMOUNT_RE = /\$?\s*(\d+(?:\.\d+)?)\s*(billion|million|thousand|b|m|k)?/i;

function parseAmount(raw: string): number | null {
  const m = raw.match(AMOUNT_RE);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "b" || unit === "billion") return value * 1e9;
  if (unit === "m" || unit === "million") return value * 1e6;
  if (unit === "k" || unit === "thousand") return value * 1e3;
  return value;
}

export function isTokenizedStock(scored: ScoredAsset): boolean {
  const { market } = scored.bundle;
  const inCategory = market.categories.some((c) => /tokenized/i.test(c));
  const inName = /xstock|tokenized/i.test(market.name);
  return inCategory || inName;
}

export function parseQuery(input: string): ParsedQuery {
  const text = input.trim();
  const lower = text.toLowerCase();
  const explanation: string[] = [];
  const spec: QuerySpec = {
    tokenizedStocksOnly: false,
    marketCapMinUsd: null,
    marketCapMaxUsd: null,
    minScoutScore: null,
    maxVolatilityAnomaly: null,
    minLiquidityScore: null,
    minLiquidityGrowthPct: null,
    excludeFlagged: false,
    textMatch: null,
    limit: 25,
  };

  if (/tokenized\s+(stocks?|equit|shares?)|xstocks?/.test(lower)) {
    spec.tokenizedStocksOnly = true;
    explanation.push("Asset class: tokenized stocks (CoinGecko category or xStock naming).");
  }

  const underMatch = lower.match(/(?:market\s*cap|mcap|cap)\s*(?:under|below|less than|<)\s*(\$?\s*[\d.]+\s*(?:billion|million|thousand|b|m|k)?)/);
  if (underMatch) {
    spec.marketCapMaxUsd = parseAmount(underMatch[1]);
    if (spec.marketCapMaxUsd !== null) explanation.push(`Market cap below ${fmtUsd(spec.marketCapMaxUsd)}.`);
  }
  const overMatch = lower.match(/(?:market\s*cap|mcap|cap)\s*(?:over|above|more than|>)\s*(\$?\s*[\d.]+\s*(?:billion|million|thousand|b|m|k)?)/);
  if (overMatch) {
    spec.marketCapMinUsd = parseAmount(overMatch[1]);
    if (spec.marketCapMinUsd !== null) explanation.push(`Market cap above ${fmtUsd(spec.marketCapMinUsd)}.`);
  }

  const scoreMatch = lower.match(/score\s*(?:above|over|at least|>=?)\s*(\d+(?:\.\d+)?)/);
  if (scoreMatch) {
    spec.minScoutScore = Number(scoreMatch[1]);
    explanation.push(`Scout Score at least ${spec.minScoutScore}.`);
  }

  const liqScoreMatch = lower.match(/liquidity\s*(?:score\s*)?(?:above|over|at least|>=?)\s*(\d+(?:\.\d+)?)/);
  if (liqScoreMatch) {
    spec.minLiquidityScore = Number(liqScoreMatch[1]);
    explanation.push(`Liquidity authenticity at least ${spec.minLiquidityScore}.`);
  }

  if (/low\s+volatility|calm|stable\s+price/.test(lower)) {
    spec.maxVolatilityAnomaly = 40;
    explanation.push("Volatility anomaly at most 40 (calm price action).");
  }
  const volMatch = lower.match(/volatility\s*(?:below|under|at most|<=?)\s*(\d+(?:\.\d+)?)/);
  if (volMatch) {
    spec.maxVolatilityAnomaly = Number(volMatch[1]);
    explanation.push(`Volatility anomaly at most ${spec.maxVolatilityAnomaly}.`);
  }

  if (/liquidity\s+doubled|doubled\s+(?:its\s+)?liquidity|2x\s+liquidity/.test(lower)) {
    spec.minLiquidityGrowthPct = 100;
    explanation.push("DEX liquidity at least doubled (+100%) versus the previous run memory.");
  } else {
    const growthMatch = lower.match(/liquidity\s+(?:up|grew|growth|increased)\s*(?:by\s*)?(\d+(?:\.\d+)?)\s*%/);
    if (growthMatch) {
      spec.minLiquidityGrowthPct = Number(growthMatch[1]);
      explanation.push(`DEX liquidity up at least ${spec.minLiquidityGrowthPct}% versus the previous run memory.`);
    }
  }

  if (/no\s+(?:risk\s+)?flags|without\s+flags|clean|safe/.test(lower)) {
    spec.excludeFlagged = true;
    explanation.push("Exclude assets carrying any risk flag.");
  }

  const topMatch = lower.match(/top\s+(\d+)/);
  if (topMatch) {
    spec.limit = Math.max(1, Math.min(100, Number(topMatch[1])));
    explanation.push(`Return at most ${spec.limit} results.`);
  }

  const recognized = explanation.length > 0;
  if (!recognized) {
    // Fall back to a symbol/name text search so any input does something sane.
    spec.textMatch = text;
    explanation.push(`No structured filters recognized; treating "${text}" as a symbol/name search.`);
  }
  return { spec, explanation, recognized };
}

export function applyQuery(
  ranked: ScoredAsset[],
  spec: QuerySpec,
  memoryDiffs: MemoryDiff[] = [],
): ScoredAsset[] {
  const growthById = new Map(memoryDiffs.map((d) => [d.assetId, d.liquidityDeltaPct]));
  const filtered = ranked.filter((s) => {
    const { market } = s.bundle;
    if (spec.tokenizedStocksOnly && !isTokenizedStock(s)) return false;
    if (spec.marketCapMaxUsd !== null && (market.marketCapUsd === null || market.marketCapUsd >= spec.marketCapMaxUsd)) return false;
    if (spec.marketCapMinUsd !== null && (market.marketCapUsd === null || market.marketCapUsd <= spec.marketCapMinUsd)) return false;
    if (spec.minScoutScore !== null && (s.scoutScore === null || s.scoutScore < spec.minScoutScore)) return false;
    if (spec.maxVolatilityAnomaly !== null && (s.volatility.score === null || s.volatility.score > spec.maxVolatilityAnomaly)) return false;
    if (spec.minLiquidityScore !== null && (s.liquidity.score === null || s.liquidity.score < spec.minLiquidityScore)) return false;
    if (spec.minLiquidityGrowthPct !== null) {
      const growth = growthById.get(market.id);
      if (growth === undefined || growth === null || growth < spec.minLiquidityGrowthPct) return false;
    }
    if (spec.excludeFlagged && s.flags.length > 0) return false;
    if (spec.textMatch) {
      const needle = spec.textMatch.toLowerCase();
      const hay = `${market.symbol} ${market.name} ${market.id}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  return filtered.slice(0, spec.limit);
}

export const EXAMPLE_QUERIES = [
  "Tokenized stocks with market cap under $50M and score above 50",
  "Top 5 by score with no risk flags",
  "Low volatility assets with liquidity score above 60",
  "Which assets doubled liquidity since the last run?",
  "Market cap over $10M and score above 65",
];

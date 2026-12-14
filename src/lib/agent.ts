/**
 * The LongTail Scout agent loop.
 *
 * A real tool-using loop with deterministic reasoning (no LLM dependency,
 * honestly labeled as such):
 *
 *   planner  → decomposes a scouting run into ordered tool steps
 *   tools    → CoinGecko markets, GeckoTerminal pools, Solana RPC reads,
 *              scoring engine
 *   memory   → previous run's scores/liquidity, diffed round-over-round
 *   report   → template-generated narrative citing raw values
 *
 * The same loop runs against the recorded snapshot (offline, zero keys)
 * and against live APIs (browser fetch). Every step is logged with its
 * duration and status so a run can be audited end to end.
 */

import type {
  AgentStep,
  AssetBundle,
  MemoryDiff,
  ScoredAsset,
  ScoutReport,
} from "./types";
import { scoreAssets } from "./scoring";
import { fmtPct, fmtScore, fmtUsd } from "./format";

export interface AgentMemory {
  capturedAt: string;
  byAssetId: Record<
    string,
    { scoutScore: number | null; dexLiquidityUsd: number | null; volume24hUsd: number | null; flags: string[] }
  >;
}

export function memoryFromScored(scored: ScoredAsset[], capturedAt: string): AgentMemory {
  const byAssetId: AgentMemory["byAssetId"] = {};
  for (const s of scored) {
    byAssetId[s.bundle.market.id] = {
      scoutScore: s.scoutScore,
      dexLiquidityUsd: s.bundle.onchain?.dexLiquidityUsd ?? null,
      volume24hUsd: s.bundle.market.volume24hUsd,
      flags: [...s.flags],
    };
  }
  return { capturedAt, byAssetId };
}

function pctDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function diffMemory(scored: ScoredAsset[], memory: AgentMemory | null): MemoryDiff[] {
  if (!memory) return [];
  const diffs: MemoryDiff[] = [];
  for (const s of scored) {
    const prev = memory.byAssetId[s.bundle.market.id];
    if (!prev) continue;
    const newFlags = s.flags.filter((f) => !prev.flags.includes(f));
    const clearedFlags = prev.flags.filter(
      (f) => !s.flags.includes(f as ScoredAsset["flags"][number]),
    ) as MemoryDiff["clearedFlags"];
    diffs.push({
      assetId: s.bundle.market.id,
      symbol: s.bundle.market.symbol,
      scoreDelta:
        s.scoutScore !== null && prev.scoutScore !== null ? s.scoutScore - prev.scoutScore : null,
      liquidityDeltaPct: pctDelta(s.bundle.onchain?.dexLiquidityUsd ?? null, prev.dexLiquidityUsd),
      volumeDeltaPct: pctDelta(s.bundle.market.volume24hUsd, prev.volume24hUsd),
      newFlags,
      clearedFlags,
    });
  }
  return diffs;
}

/**
 * Long tail = CoinGecko global market-cap rank beyond the top 100.
 * Wrapped/bridged majors (WSOL, WBTC, cbBTC…) carry no global rank but are
 * not long-tail assets, so they are excluded by category; unranked assets
 * above $1B market cap are excluded for the same reason.
 */
export function isLongTail(bundle: AssetBundle): boolean {
  const { market } = bundle;
  const wrapped = market.categories.some((c) => /wrapped/i.test(c));
  if (wrapped) return false;
  if (market.marketCapRank !== null) return market.marketCapRank > 100;
  return (market.marketCapUsd ?? 0) < 1_000_000_000;
}

function byScoreDesc(a: ScoredAsset, b: ScoredAsset): number {
  return (b.scoutScore ?? -1) - (a.scoutScore ?? -1);
}

export function buildNarrative(
  ranked: ScoredAsset[],
  watchlist: ScoredAsset[],
  avoidList: ScoredAsset[],
  diffs: MemoryDiff[],
  mode: "snapshot" | "live",
): string[] {
  const lines: string[] = [];
  lines.push(
    `Scouted ${ranked.length} Solana long-tail assets (${mode === "snapshot" ? "recorded snapshot" : "live APIs"}). Scores combine CoinGecko market data, GeckoTerminal DEX liquidity and read-only Solana RPC activity.`,
  );
  const top = ranked[0];
  if (top) {
    lines.push(
      `Top scout: ${top.bundle.market.name} (${top.bundle.market.symbol}) at ${fmtScore(top.scoutScore)}/100 — liquidity ${fmtScore(top.liquidity.score)}, activity ${fmtScore(top.activity.score)}, volatility anomaly ${fmtScore(top.volatility.score)}. Market cap ${fmtUsd(top.bundle.market.marketCapUsd)}, DEX liquidity ${fmtUsd(top.bundle.onchain?.dexLiquidityUsd ?? null)}.`,
    );
  }
  if (watchlist.length > 0) {
    lines.push(
      `Watchlist (score ≥ 60, no hard risk flags): ${watchlist.map((s) => `${s.bundle.market.symbol} ${fmtScore(s.scoutScore)}`).join(", ")}.`,
    );
  }
  if (avoidList.length > 0) {
    lines.push(
      `Flagged for caution: ${avoidList
        .map((s) => `${s.bundle.market.symbol} (${s.flags.join(", ")})`)
        .join("; ")}.`,
    );
  }
  const movers = diffs
    .filter((d) => d.liquidityDeltaPct !== null && Math.abs(d.liquidityDeltaPct) >= 50)
    .sort((a, b) => Math.abs(b.liquidityDeltaPct ?? 0) - Math.abs(a.liquidityDeltaPct ?? 0))
    .slice(0, 3);
  for (const d of movers) {
    lines.push(
      `Memory diff: ${d.symbol} DEX liquidity moved ${fmtPct(d.liquidityDeltaPct)} since the previous run; score delta ${d.scoreDelta === null ? "n/a" : d.scoreDelta.toFixed(1)}.`,
    );
  }
  lines.push(
    "Scores are research triage, not investment advice. Every number traces to a raw upstream value shown in the asset detail.",
  );
  return lines;
}

export interface RunOptions {
  mode: "snapshot" | "live";
  memory?: AgentMemory | null;
  now?: () => number;
}

/**
 * Run one full scouting cycle over pre-fetched bundles: filter to the long
 * tail, score, rank, diff against memory, and produce the report. Data
 * fetching itself lives in snapshot.ts so the loop stays testable offline.
 */
export function runScoutCycle(bundles: AssetBundle[], options: RunOptions): ScoutReport {
  const now = options.now ?? (() => Date.now());
  const steps: AgentStep[] = [];
  const step = (name: string, detail: string, started: number, status: AgentStep["status"] = "ok") => {
    steps.push({ name, detail, durationMs: Math.max(0, now() - started), status });
  };

  let t = now();
  const longTail = bundles.filter(isLongTail);
  step(
    "plan",
    `Universe: ${bundles.length} Solana-ecosystem assets from CoinGecko; long-tail filter (rank > 100) kept ${longTail.length}. Tools queued: CoinGecko markets → GeckoTerminal pools → Solana RPC activity → scoring → memory diff.`,
    t,
  );

  t = now();
  const withOnchain = longTail.filter((b) => b.onchain !== null).length;
  const withSolana = longTail.filter((b) => b.solana !== null).length;
  step(
    "tools:onchain",
    `GeckoTerminal pool data present for ${withOnchain}/${longTail.length} assets; Solana RPC activity present for ${withSolana}/${longTail.length}. Missing inputs degrade to null sub-scores, never invented values.`,
    t,
    withOnchain === longTail.length && withSolana === longTail.length ? "ok" : "degraded",
  );

  t = now();
  const scored = scoreAssets(longTail);
  const ranked = [...scored].sort(byScoreDesc);
  step(
    "tools:score",
    `Scored ${scored.length} assets on liquidity authenticity, volatility anomaly and onchain activity match. Composite weights 0.40/0.30/0.30, renormalized over available dimensions.`,
    t,
  );

  t = now();
  const hardFlags = new Set(["LOW_DEX_LIQUIDITY", "HOLDER_CONCENTRATION", "EXTREME_VOLATILITY"]);
  const watchlist = ranked.filter(
    (s) => (s.scoutScore ?? 0) >= 60 && !s.flags.some((f) => hardFlags.has(f)),
  );
  const avoidList = ranked.filter((s) => s.flags.some((f) => hardFlags.has(f)));
  step(
    "rank",
    `Watchlist: ${watchlist.length} asset(s) scoring ≥ 60 without hard risk flags. Caution list: ${avoidList.length} asset(s) carrying hard flags.`,
    t,
  );

  t = now();
  const memoryDiffs = diffMemory(ranked, options.memory ?? null);
  step(
    "memory:diff",
    options.memory
      ? `Diffed against previous run memory (${options.memory.capturedAt}): ${memoryDiffs.length} overlapping assets.`
      : "No previous memory supplied; this run becomes the baseline for the next diff.",
    t,
  );

  t = now();
  const narrative = buildNarrative(ranked, watchlist, avoidList, memoryDiffs, options.mode);
  step("report", `Generated ${narrative.length}-line scouting narrative from raw values.`, t);

  return {
    generatedAt: new Date(now()).toISOString(),
    mode: options.mode,
    steps,
    ranked,
    watchlist,
    avoidList,
    memoryDiffs,
    narrative,
  };
}

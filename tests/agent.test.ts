import { describe, expect, it } from "vitest";
import { diffMemory, isLongTail, memoryFromScored, runScoutCycle } from "@/lib/agent";
import { scoreAssets } from "@/lib/scoring";
import { makeBundle, makeMarket } from "./fixtures";

describe("isLongTail", () => {
  it("keeps rank > 100 and unranked assets, drops top-100", () => {
    expect(isLongTail(makeBundle({ market: makeMarket({ marketCapRank: 250 }) }))).toBe(true);
    expect(isLongTail(makeBundle({ market: makeMarket({ marketCapRank: 5 }) }))).toBe(false);
    expect(isLongTail(makeBundle({ market: makeMarket({ marketCapRank: null }) }))).toBe(true);
  });

  it("excludes wrapped majors and unranked assets above $1B", () => {
    expect(
      isLongTail(
        makeBundle({
          market: makeMarket({ marketCapRank: null, categories: ["Solana Ecosystem", "Wrapped-Tokens"] }),
        }),
      ),
    ).toBe(false);
    expect(
      isLongTail(makeBundle({ market: makeMarket({ marketCapRank: null, marketCapUsd: 5_000_000_000 }) })),
    ).toBe(false);
  });
});

describe("runScoutCycle (offline)", () => {
  const bundles = [
    makeBundle({ market: makeMarket({ id: "healthy", symbol: "HLTH" }) }),
    makeBundle({
      market: makeMarket({ id: "risky", symbol: "RISK" }),
      onchain: { dexLiquidityUsd: 3_000, dexVolume24hUsd: 500, poolCount: 1, topPoolName: null, topPoolDex: null },
      solana: { tokenSupplyUi: 1e6, top10HolderShare: 0.92, recentSignatureCount: 2, signatureWindowSeconds: 86400 },
    }),
    makeBundle({ market: makeMarket({ id: "top100", symbol: "BIG", marketCapRank: 3 }) }),
  ];

  it("filters to the long tail, ranks by score and logs every step", () => {
    const report = runScoutCycle(bundles, { mode: "snapshot" });
    expect(report.ranked.map((s) => s.bundle.market.symbol)).toEqual(["HLTH", "RISK"]);
    expect(report.steps.map((s) => s.name)).toEqual([
      "plan",
      "tools:onchain",
      "tools:score",
      "rank",
      "memory:diff",
      "report",
    ]);
    expect(report.narrative.length).toBeGreaterThan(2);
    expect(report.narrative[0]).toContain("2 Solana long-tail assets");
  });

  it("puts flagged assets on the caution list, not the watchlist", () => {
    const report = runScoutCycle(bundles, { mode: "snapshot" });
    expect(report.avoidList.map((s) => s.bundle.market.symbol)).toContain("RISK");
    expect(report.watchlist.map((s) => s.bundle.market.symbol)).not.toContain("RISK");
  });

  it("diffs against previous memory and surfaces liquidity movers", () => {
    const first = scoreAssets([bundles[0]]);
    const memory = memoryFromScored(first, "2026-12-11T00:00:00Z");
    // Simulate a later run where HLTH liquidity tripled.
    const later = makeBundle({
      market: makeMarket({ id: "healthy", symbol: "HLTH" }),
      onchain: { dexLiquidityUsd: 4_500_000, dexVolume24hUsd: 2_000_000, poolCount: 9, topPoolName: "HLTH / SOL", topPoolDex: "raydium" },
    });
    const report = runScoutCycle([later], { mode: "live", memory });
    expect(report.memoryDiffs).toHaveLength(1);
    expect(report.memoryDiffs[0].liquidityDeltaPct).toBeCloseTo(200);
    expect(report.narrative.some((l) => l.includes("Memory diff"))).toBe(true);
  });

  it("reports new and cleared flags in memory diffs", () => {
    const before = scoreAssets([
      makeBundle({
        market: makeMarket({ id: "x", symbol: "X" }),
        onchain: { dexLiquidityUsd: 4_000, dexVolume24hUsd: 100, poolCount: 1, topPoolName: null, topPoolDex: null },
      }),
    ]);
    const memory = memoryFromScored(before, "2026-12-11T00:00:00Z");
    const after = scoreAssets([makeBundle({ market: makeMarket({ id: "x", symbol: "X" }) })]);
    const diffs = diffMemory(after, memory);
    expect(diffs[0].clearedFlags).toContain("LOW_DEX_LIQUIDITY");
  });
});

import { describe, expect, it } from "vitest";
import { applyQuery, isTokenizedStock, parseQuery } from "@/lib/query";
import { scoreAsset } from "@/lib/scoring";
import type { MemoryDiff } from "@/lib/types";
import { makeBundle, makeMarket } from "./fixtures";

describe("parseQuery", () => {
  it("parses tokenized stocks + market cap ceiling + score floor", () => {
    const { spec, explanation, recognized } = parseQuery(
      "Tokenized stocks with market cap under $50M and score above 50",
    );
    expect(recognized).toBe(true);
    expect(spec.tokenizedStocksOnly).toBe(true);
    expect(spec.marketCapMaxUsd).toBe(50_000_000);
    expect(spec.minScoutScore).toBe(50);
    expect(explanation.length).toBeGreaterThanOrEqual(3);
  });

  it("parses market cap floor with billion units", () => {
    const { spec } = parseQuery("market cap over $1.5B");
    expect(spec.marketCapMinUsd).toBe(1_500_000_000);
  });

  it("parses liquidity doubling against memory", () => {
    const { spec } = parseQuery("Which assets doubled liquidity since the last run?");
    expect(spec.minLiquidityGrowthPct).toBe(100);
  });

  it("parses explicit liquidity growth percentage", () => {
    const { spec } = parseQuery("liquidity up 40%");
    expect(spec.minLiquidityGrowthPct).toBe(40);
  });

  it("parses low volatility, no flags and top N", () => {
    const { spec } = parseQuery("Top 5 low volatility assets with no risk flags");
    expect(spec.limit).toBe(5);
    expect(spec.maxVolatilityAnomaly).toBe(40);
    expect(spec.excludeFlagged).toBe(true);
  });

  it("falls back to text search for unrecognized input", () => {
    const { spec, recognized } = parseQuery("JUP");
    expect(recognized).toBe(false);
    expect(spec.textMatch).toBe("JUP");
  });
});

describe("applyQuery", () => {
  const healthy = scoreAsset(makeBundle({ market: makeMarket({ id: "a", symbol: "AAA" }) }));
  const flagged = scoreAsset(
    makeBundle({
      market: makeMarket({ id: "b", symbol: "BBB" }),
      onchain: { dexLiquidityUsd: 5_000, dexVolume24hUsd: 1_000, poolCount: 1, topPoolName: null, topPoolDex: null },
    }),
  );
  const stock = scoreAsset(
    makeBundle({
      market: makeMarket({
        id: "c",
        symbol: "NVDAX",
        name: "NVIDIA xStock",
        categories: ["Solana Ecosystem", "Tokenized Stocks"],
        marketCapUsd: 20_000_000,
      }),
    }),
  );
  const ranked = [healthy, flagged, stock];

  it("detects tokenized stocks by category or naming", () => {
    expect(isTokenizedStock(stock)).toBe(true);
    expect(isTokenizedStock(healthy)).toBe(false);
  });

  it("filters by tokenized-stock class and market cap ceiling", () => {
    const { spec } = parseQuery("tokenized stocks with market cap under $50M");
    const out = applyQuery(ranked, spec);
    expect(out.map((s) => s.bundle.market.symbol)).toEqual(["NVDAX"]);
  });

  it("excludes flagged assets when asked", () => {
    const { spec } = parseQuery("no risk flags");
    const out = applyQuery(ranked, spec);
    expect(out.map((s) => s.bundle.market.symbol)).not.toContain("BBB");
  });

  it("applies liquidity-growth filter against memory diffs", () => {
    const { spec } = parseQuery("assets that doubled liquidity");
    const diffs: MemoryDiff[] = [
      { assetId: "a", symbol: "AAA", scoreDelta: 5, liquidityDeltaPct: 140, volumeDeltaPct: 20, newFlags: [], clearedFlags: [] },
      { assetId: "b", symbol: "BBB", scoreDelta: -2, liquidityDeltaPct: 10, volumeDeltaPct: 0, newFlags: [], clearedFlags: [] },
    ];
    const out = applyQuery(ranked, spec, diffs);
    expect(out.map((s) => s.bundle.market.symbol)).toEqual(["AAA"]);
  });

  it("respects the top-N limit", () => {
    const { spec } = parseQuery("top 1");
    expect(applyQuery(ranked, spec)).toHaveLength(1);
  });
});

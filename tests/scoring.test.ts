import { describe, expect, it } from "vitest";
import {
  activityMatchScore,
  changeAnomalyScore,
  holderDispersionScore,
  liquidityDepthScore,
  rangeAnomalyScore,
  scoreAsset,
  volumeSanityScore,
} from "@/lib/scoring";
import { makeBundle, makeMarket } from "./fixtures";

describe("liquidity depth score", () => {
  it("scores deep liquidity (20% of market cap) at 100", () => {
    expect(liquidityDepthScore(2_000_000, 10_000_000)).toBe(100);
  });

  it("scores thin liquidity (0.1% of market cap) near 0", () => {
    const s = liquidityDepthScore(10_000, 10_000_000);
    expect(s).not.toBeNull();
    expect(s!).toBeLessThan(5);
  });

  it("is monotonic in the liquidity ratio", () => {
    const a = liquidityDepthScore(50_000, 10_000_000)!;
    const b = liquidityDepthScore(500_000, 10_000_000)!;
    const c = liquidityDepthScore(1_500_000, 10_000_000)!;
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });

  it("returns null when inputs are missing", () => {
    expect(liquidityDepthScore(null, 10_000_000)).toBeNull();
    expect(liquidityDepthScore(100_000, null)).toBeNull();
    expect(liquidityDepthScore(100_000, 0)).toBeNull();
  });
});

describe("volume sanity score", () => {
  it("gives 100 inside the healthy turnover band (2%–50%)", () => {
    expect(volumeSanityScore(1_000_000, 10_000_000)).toBe(100); // 10%
    expect(volumeSanityScore(300_000, 10_000_000)).toBe(100); // 3%
  });

  it("penalizes wash-like turnover above 200%", () => {
    const s = volumeSanityScore(30_000_000, 10_000_000)!;
    expect(s).toBeLessThan(60);
  });

  it("penalizes near-zero turnover", () => {
    const s = volumeSanityScore(1_000, 10_000_000)!; // 0.01%
    expect(s).toBeLessThan(20);
  });
});

describe("holder dispersion", () => {
  it("maps top-10 share to dispersion", () => {
    expect(holderDispersionScore(0.35)).toBeCloseTo(65);
    expect(holderDispersionScore(0.95)).toBeCloseTo(5);
    expect(holderDispersionScore(null)).toBeNull();
  });
});

describe("volatility anomaly components", () => {
  it("change anomaly grows with |change| and caps at 100", () => {
    expect(changeAnomalyScore(0)).toBe(0);
    expect(changeAnomalyScore(5)!).toBeGreaterThan(25);
    expect(changeAnomalyScore(-30)!).toBeGreaterThan(70);
    expect(changeAnomalyScore(200)).toBe(100);
    expect(changeAnomalyScore(null)).toBeNull();
  });

  it("range anomaly reflects intraday range vs price", () => {
    expect(rangeAnomalyScore(1.05, 0.96, 1.0)!).toBeLessThan(25);
    expect(rangeAnomalyScore(1.5, 0.6, 1.0)).toBe(100);
    expect(rangeAnomalyScore(null, 0.6, 1.0)).toBeNull();
  });
});

describe("activity match", () => {
  it("scores tier-matching activity at 100", () => {
    // $10M market cap expects 5 sigs/h; 5/h observed -> 100
    expect(activityMatchScore(5, 10_000_000)).toBe(100);
  });

  it("penalizes activity far below tier expectation", () => {
    const s = activityMatchScore(0.05, 100_000_000)!; // expects 50/h
    expect(s).toBeLessThan(10);
  });

  it("returns 0 for zero activity and null for missing inputs", () => {
    expect(activityMatchScore(0, 10_000_000)).toBe(0);
    expect(activityMatchScore(null, 10_000_000)).toBeNull();
    expect(activityMatchScore(5, null)).toBeNull();
  });
});

describe("scoreAsset integration", () => {
  it("scores a healthy long-tail asset highly with no hard flags", () => {
    const scored = scoreAsset(makeBundle());
    expect(scored.scoutScore).not.toBeNull();
    expect(scored.scoutScore!).toBeGreaterThan(70);
    expect(scored.flags).not.toContain("LOW_DEX_LIQUIDITY");
    expect(scored.flags).not.toContain("HOLDER_CONCENTRATION");
    expect(scored.flags).not.toContain("EXTREME_VOLATILITY");
  });

  it("flags low DEX liquidity below $25K", () => {
    const scored = scoreAsset(
      makeBundle({
        onchain: { dexLiquidityUsd: 8_000, dexVolume24hUsd: 2_000, poolCount: 1, topPoolName: "TEST / SOL", topPoolDex: "raydium" },
      }),
    );
    expect(scored.flags).toContain("LOW_DEX_LIQUIDITY");
    expect(scored.liquidity.score!).toBeLessThan(40);
  });

  it("flags holder concentration above 70% top-10 share", () => {
    const scored = scoreAsset(
      makeBundle({
        solana: { tokenSupplyUi: 12_000_000, top10HolderShare: 0.88, recentSignatureCount: 1000, signatureWindowSeconds: 3600 },
      }),
    );
    expect(scored.flags).toContain("HOLDER_CONCENTRATION");
  });

  it("flags extreme volatility on a violent 24h move", () => {
    const scored = scoreAsset(
      makeBundle({
        market: makeMarket({ priceChange24hPct: -55, high24hUsd: 1.4, low24hUsd: 0.4, priceUsd: 0.8, priceChange7dPct: -70 }),
      }),
    );
    expect(scored.volatility.score!).toBeGreaterThanOrEqual(70);
    expect(scored.flags).toContain("EXTREME_VOLATILITY");
  });

  it("flags volume/market-cap anomaly on wash-like turnover", () => {
    const scored = scoreAsset(makeBundle({ market: makeMarket({ volume24hUsd: 40_000_000 }) }));
    expect(scored.flags).toContain("VOLUME_MARKETCAP_ANOMALY");
  });

  it("degrades gracefully when onchain and Solana data are missing", () => {
    const scored = scoreAsset(makeBundle({ onchain: null, solana: null }));
    expect(scored.flags).toContain("MISSING_ONCHAIN_DATA");
    expect(scored.flags).toContain("MISSING_SOLANA_DATA");
    // Liquidity still computable from volume sanity alone; activity is null;
    // composite renormalizes instead of collapsing to null.
    expect(scored.activity.score).toBeNull();
    expect(scored.scoutScore).not.toBeNull();
    expect(scored.liquidity.evidence.some((e) => e.includes("skipped"))).toBe(true);
  });

  it("returns null composite only when every dimension is unavailable", () => {
    const scored = scoreAsset(
      makeBundle({
        market: makeMarket({
          priceUsd: null,
          marketCapUsd: null,
          volume24hUsd: null,
          high24hUsd: null,
          low24hUsd: null,
          priceChange24hPct: null,
          priceChange7dPct: null,
        }),
        onchain: null,
        solana: null,
      }),
    );
    expect(scored.scoutScore).toBeNull();
    expect(scored.flags).toContain("MISSING_MARKET_DATA");
  });

  it("flags thin onchain activity and tier mismatch for a large but quiet asset", () => {
    const scored = scoreAsset(
      makeBundle({
        market: makeMarket({ marketCapUsd: 200_000_000 }),
        solana: { tokenSupplyUi: 1e9, top10HolderShare: 0.3, recentSignatureCount: 3, signatureWindowSeconds: 86400 },
      }),
    );
    expect(scored.flags).toContain("THIN_ONCHAIN_ACTIVITY");
    expect(scored.flags).toContain("ACTIVITY_MARKETCAP_MISMATCH");
  });
});

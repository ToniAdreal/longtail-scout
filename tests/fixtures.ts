import type { AssetBundle, MarketAsset } from "@/lib/types";

export function makeMarket(overrides: Partial<MarketAsset> = {}): MarketAsset {
  return {
    id: "test-asset",
    symbol: "TEST",
    name: "Test Asset",
    image: null,
    marketCapRank: 250,
    priceUsd: 1.0,
    marketCapUsd: 10_000_000,
    fullyDilutedValuationUsd: 12_000_000,
    volume24hUsd: 1_000_000,
    high24hUsd: 1.05,
    low24hUsd: 0.96,
    priceChange24hPct: 2.0,
    priceChange7dPct: 5.0,
    circulatingSupply: 10_000_000,
    totalSupply: 12_000_000,
    athChangePct: -40,
    categories: ["Solana Ecosystem"],
    solanaMint: "TestMint1111111111111111111111111111111111",
    ...overrides,
  };
}

export function makeBundle(overrides: Partial<AssetBundle> = {}): AssetBundle {
  return {
    market: makeMarket(),
    onchain: {
      dexLiquidityUsd: 1_500_000,
      dexVolume24hUsd: 800_000,
      poolCount: 6,
      topPoolName: "TEST / SOL",
      topPoolDex: "raydium",
    },
    solana: {
      tokenSupplyUi: 12_000_000,
      top10HolderShare: 0.35,
      recentSignatureCount: 1000,
      signatureWindowSeconds: 3600,
    },
    ...overrides,
  };
}

/**
 * Snapshot loading + live data orchestration.
 *
 * Demo mode runs on a recorded snapshot: real CoinGecko / GeckoTerminal /
 * Solana RPC responses captured by scripts/fetch-snapshot.mjs and bundled
 * as JSON, clearly labeled with its capture timestamp. Live mode repeats
 * the same fetch plan in the browser. Per-asset failures degrade to null
 * onchain/Solana bundles instead of aborting the run.
 */

import type { AssetBundle, Snapshot } from "./types";
import {
  fetchCoinDetail,
  fetchSolanaMarketsPage,
  fetchTokenPools,
  type CoinGeckoConfig,
} from "./coingecko";
import { fetchSolanaActivity, type SolanaConfig } from "./solana";
import snapshotData from "./snapshot-data.json";

export function loadRecordedSnapshot(): Snapshot {
  return snapshotData as unknown as Snapshot;
}

export interface RecordedMemory {
  capturedAt: string;
  byAssetId: Record<
    string,
    { scoutScore: number | null; dexLiquidityUsd: number | null; volume24hUsd: number | null; flags: string[] }
  >;
}

/** Baseline memory recorded alongside the snapshot (earlier real pass). */
export function loadRecordedMemory(): RecordedMemory | null {
  const data = snapshotData as unknown as { previousMemory?: RecordedMemory };
  return data.previousMemory ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface LiveFetchOptions {
  /** How many long-tail assets to fully enrich (detail + pools + RPC). */
  enrichCount?: number;
  coinGecko?: CoinGeckoConfig;
  solana?: SolanaConfig;
  onProgress?: (message: string) => void;
}

/**
 * Live fetch plan:
 *  1. CoinGecko solana-ecosystem markets, pages 1–2 (500 assets max).
 *  2. Keep the long tail (rank > 100), take the most liquid candidates.
 *  3. Enrich each: coin detail (categories + Solana mint) → GeckoTerminal
 *     pools → Solana RPC activity. Paced to respect free-tier rate limits.
 */
export async function fetchLiveBundles(options: LiveFetchOptions = {}): Promise<AssetBundle[]> {
  const enrichCount = options.enrichCount ?? 24;
  const progress = options.onProgress ?? (() => {});

  progress("Fetching CoinGecko solana-ecosystem markets…");
  const page1 = await fetchSolanaMarketsPage(1, options.coinGecko);
  await sleep(1200);
  const page2 = await fetchSolanaMarketsPage(2, options.coinGecko);
  const universe = [...page1, ...page2];

  const longTail = universe
    .filter((a) => a.marketCapRank === null || a.marketCapRank > 100)
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, enrichCount);

  progress(`Long-tail universe: ${longTail.length} assets to enrich.`);
  const bundles: AssetBundle[] = [];
  for (const asset of longTail) {
    let market = asset;
    try {
      market = await fetchCoinDetail(asset, options.coinGecko);
    } catch {
      progress(`Coin detail failed for ${asset.symbol}; continuing with market data only.`);
    }
    await sleep(900);

    let onchain: AssetBundle["onchain"] = null;
    let solana: AssetBundle["solana"] = null;
    if (market.solanaMint) {
      try {
        onchain = await fetchTokenPools(market.solanaMint, options.coinGecko);
      } catch {
        progress(`GeckoTerminal pools failed for ${market.symbol}; onchain data degraded.`);
      }
      await sleep(400);
      try {
        solana = await fetchSolanaActivity(market.solanaMint, options.solana);
      } catch {
        progress(`Solana RPC failed for ${market.symbol}; activity data degraded.`);
      }
    }
    bundles.push({ market, onchain, solana });
    progress(`Enriched ${market.symbol} (${bundles.length}/${longTail.length}).`);
  }
  return bundles;
}

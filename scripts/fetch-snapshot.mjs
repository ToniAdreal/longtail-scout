#!/usr/bin/env node
/**
 * Records a real-data snapshot for LongTail Scout demo mode.
 *
 * Pass 1 (baseline memory): CoinGecko markets + GeckoTerminal pools only.
 * Pass 2 (full snapshot):   markets + coin detail (categories, Solana mint)
 *                           + GeckoTerminal pools + Solana RPC activity.
 *
 * Both passes hit the live public APIs; the two timestamps are stored so
 * the UI can label the memory diff honestly. Output:
 *   src/lib/snapshot-data.json  (bundled into the app)
 *   public/snapshot.json        (same payload, inspectable)
 *
 * Usage: npm run snapshot   (optional COINGECKO_API_KEY env raises limits)
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CG = "https://api.coingecko.com/api/v3";
const GT = "https://api.geckoterminal.com/api/v2";
const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const API_KEY = process.env.COINGECKO_API_KEY || "";
const ENRICH_COUNT = Number(process.env.SNAPSHOT_ASSETS || 30);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, { retries = 3 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        ...(API_KEY ? { "x-cg-demo-api-key": API_KEY } : {}),
      },
    });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < retries) {
      console.log(`  rate limited on ${url.slice(0, 80)}… backing off ${attempt * 15}s`);
      await sleep(attempt * 15000);
      continue;
    }
    throw new Error(`${res.status} for ${url}`);
  }
}

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${method} ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
  return body.result;
}

function marketsUrl(page) {
  const p = new URLSearchParams({
    vs_currency: "usd",
    category: "solana-ecosystem",
    order: "market_cap_desc",
    per_page: "250",
    page: String(page),
    price_change_percentage: "24h,7d",
  });
  return `${CG}/coins/markets?${p}`;
}

function toMarket(raw) {
  return {
    id: raw.id,
    symbol: (raw.symbol || "").toUpperCase(),
    name: raw.name,
    image: raw.image ?? null,
    marketCapRank: raw.market_cap_rank ?? null,
    priceUsd: raw.current_price ?? null,
    marketCapUsd: raw.market_cap ?? null,
    fullyDilutedValuationUsd: raw.fully_diluted_valuation ?? null,
    volume24hUsd: raw.total_volume ?? null,
    high24hUsd: raw.high_24h ?? null,
    low24hUsd: raw.low_24h ?? null,
    priceChange24hPct: raw.price_change_percentage_24h ?? null,
    priceChange7dPct: raw.price_change_percentage_7d_in_currency ?? null,
    circulatingSupply: raw.circulating_supply ?? null,
    totalSupply: raw.total_supply ?? null,
    athChangePct: raw.ath_change_percentage ?? null,
    categories: [],
    solanaMint: null,
  };
}

async function fetchUniverse() {
  const all = [];
  for (const page of [1, 2, 3]) {
    const raw = await getJson(marketsUrl(page));
    all.push(...raw.map(toMarket));
    console.log(`  markets page ${page}: ${raw.length} assets`);
    await sleep(1500);
  }
  const longTail = all
    .filter((a) => a.marketCapRank === null || a.marketCapRank > 100)
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, ENRICH_COUNT);
  console.log(`  long-tail candidates: ${longTail.length}`);
  return longTail;
}

async function fetchDetail(asset) {
  const url = `${CG}/coins/${encodeURIComponent(asset.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`;
  const raw = await getJson(url);
  return {
    ...asset,
    categories: raw.categories ?? [],
    solanaMint: raw.platforms?.solana || null,
  };
}

async function fetchPools(mint) {
  const body = await getJson(`${GT}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`);
  const pools = body.data ?? [];
  let liquidity = 0, volume = 0, sawL = false, sawV = false;
  for (const pool of pools) {
    const reserve = Number(pool.attributes.reserve_in_usd);
    if (Number.isFinite(reserve)) { liquidity += reserve; sawL = true; }
    const vol = Number(pool.attributes.volume_usd?.h24);
    if (Number.isFinite(vol)) { volume += vol; sawV = true; }
  }
  return {
    dexLiquidityUsd: sawL ? liquidity : null,
    dexVolume24hUsd: sawV ? volume : null,
    poolCount: pools.length,
    topPoolName: pools[0]?.attributes.name ?? null,
    topPoolDex: pools[0]?.relationships?.dex?.data?.id ?? null,
  };
}

async function fetchActivity(mint) {
  const supply = await rpc("getTokenSupply", [mint]);
  const supplyUi = supply.value.uiAmount ?? null;
  const largest = await rpc("getTokenLargestAccounts", [mint]);
  let top10Share = null;
  if (supplyUi && supplyUi > 0 && largest.value.length > 0) {
    const top10 = largest.value.slice(0, 10).reduce((s, a) => s + (a.uiAmount ?? 0), 0);
    top10Share = Math.min(1, top10 / supplyUi);
  }
  const sigs = await rpc("getSignaturesForAddress", [mint, { limit: 1000 }]);
  const times = sigs.map((s) => s.blockTime).filter((t) => typeof t === "number");
  return {
    tokenSupplyUi: supplyUi,
    top10HolderShare: top10Share,
    recentSignatureCount: sigs.length,
    signatureWindowSeconds: times.length >= 2 ? Math.max(...times) - Math.min(...times) : null,
  };
}

async function main() {
  console.log("Pass 1: baseline memory (markets + pools)…");
  const baselineAt = new Date().toISOString();
  const candidates = await fetchUniverse();
  const baseline = {};
  for (const asset of candidates) {
    baseline[asset.id] = { scoutScore: null, dexLiquidityUsd: null, volume24hUsd: asset.volume24hUsd, flags: [] };
  }

  console.log("Pass 2: full enrichment (detail + pools + RPC)…");
  const bundles = [];
  for (const asset of candidates) {
    let market = asset;
    try {
      market = await fetchDetail(asset);
    } catch (e) {
      console.log(`  detail failed for ${asset.symbol}: ${e.message}`);
    }
    await sleep(API_KEY ? 600 : 2500);
    let onchain = null, solana = null;
    if (market.solanaMint) {
      try {
        onchain = await fetchPools(market.solanaMint);
        if (baseline[market.id]) baseline[market.id].dexLiquidityUsd = onchain.dexLiquidityUsd;
      } catch (e) {
        console.log(`  pools failed for ${market.symbol}: ${e.message}`);
      }
      await sleep(500);
      try {
        solana = await fetchActivity(market.solanaMint);
      } catch (e) {
        console.log(`  RPC failed for ${market.symbol}: ${e.message}`);
      }
    }
    bundles.push({ market, onchain, solana });
    console.log(`  ${market.symbol}: mint=${market.solanaMint ? "yes" : "no"} pools=${onchain?.poolCount ?? "n/a"} sigs=${solana?.recentSignatureCount ?? "n/a"} (${bundles.length}/${candidates.length})`);
  }

  const capturedAt = new Date().toISOString();
  const snapshot = {
    meta: {
      capturedAt,
      source: "CoinGecko API (solana-ecosystem markets + coin detail), GeckoTerminal onchain API (Solana pools), Solana mainnet RPC (read-only)",
      assetCount: bundles.length,
      notes: `Recorded live responses. Baseline memory captured at ${baselineAt} (markets + pools pass) for round-over-round diffs. Long tail = CoinGecko rank > 100, top ${ENRICH_COUNT} by 24h volume.`,
    },
    assets: bundles,
    previousMemory: { capturedAt: baselineAt, byAssetId: baseline },
  };

  mkdirSync(join(ROOT, "src/lib"), { recursive: true });
  mkdirSync(join(ROOT, "public"), { recursive: true });
  const payload = JSON.stringify(snapshot, null, 2);
  writeFileSync(join(ROOT, "src/lib/snapshot-data.json"), payload);
  writeFileSync(join(ROOT, "public/snapshot.json"), payload);
  console.log(`Wrote snapshot: ${bundles.length} assets at ${capturedAt}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

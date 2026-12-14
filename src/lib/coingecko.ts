/**
 * CoinGecko API client (market data) + GeckoTerminal onchain API client.
 *
 * The CoinGecko API is the product's core data source: the scouting universe,
 * prices, market caps, volumes and categories all come from it. The
 * GeckoTerminal API (CoinGecko's onchain data product) supplies Solana DEX
 * pool liquidity. Both work on the free tier without a key; an optional
 * Analyst/Pro key can be injected via COINGECKO_API_KEY (server) or
 * NEXT_PUBLIC_COINGECKO_API_KEY (browser demo) to raise rate limits.
 */

import type { MarketAsset, OnchainPoolData } from "./types";

export const COINGECKO_BASE = "https://api.coingecko.com/api/v3";
export const GECKOTERMINAL_BASE = "https://api.geckoterminal.com/api/v2";
export const SOLANA_ECOSYSTEM_CATEGORY = "solana-ecosystem";

export interface CoinGeckoConfig {
  apiKey?: string;
  fetchFn?: typeof fetch;
}

function headers(cfg: CoinGeckoConfig): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  if (cfg.apiKey) h["x-cg-demo-api-key"] = cfg.apiKey;
  return h;
}

async function getJson<T>(url: string, cfg: CoinGeckoConfig): Promise<T> {
  const fetchFn = cfg.fetchFn ?? fetch;
  const res = await fetchFn(url, { headers: headers(cfg) });
  if (!res.ok) {
    throw new Error(`CoinGecko request failed (${res.status}) for ${url}`);
  }
  return (await res.json()) as T;
}

interface RawMarket {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  current_price: number | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  fully_diluted_valuation: number | null;
  total_volume: number | null;
  high_24h: number | null;
  low_24h: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  circulating_supply: number | null;
  total_supply: number | null;
  ath_change_percentage: number | null;
}

export function marketsUrl(page: number, perPage = 250): string {
  const params = new URLSearchParams({
    vs_currency: "usd",
    category: SOLANA_ECOSYSTEM_CATEGORY,
    order: "market_cap_desc",
    per_page: String(perPage),
    page: String(page),
    price_change_percentage: "24h,7d",
  });
  return `${COINGECKO_BASE}/coins/markets?${params.toString()}`;
}

export function toMarketAsset(raw: RawMarket): MarketAsset {
  return {
    id: raw.id,
    symbol: raw.symbol?.toUpperCase() ?? "",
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

/** Fetch one page of Solana-ecosystem markets from the CoinGecko API. */
export async function fetchSolanaMarketsPage(
  page: number,
  cfg: CoinGeckoConfig = {},
): Promise<MarketAsset[]> {
  const raw = await getJson<RawMarket[]>(marketsUrl(page), cfg);
  return raw.map(toMarketAsset);
}

interface RawCoinDetail {
  categories?: string[];
  platforms?: Record<string, string>;
}

/** Enrich an asset with categories + Solana mint from /coins/{id}. */
export async function fetchCoinDetail(
  asset: MarketAsset,
  cfg: CoinGeckoConfig = {},
): Promise<MarketAsset> {
  const url = `${COINGECKO_BASE}/coins/${encodeURIComponent(asset.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`;
  const raw = await getJson<RawCoinDetail>(url, cfg);
  return {
    ...asset,
    categories: raw.categories ?? [],
    solanaMint: raw.platforms?.solana || null,
  };
}

interface RawPool {
  attributes: {
    name?: string;
    reserve_in_usd?: string;
    volume_usd?: { h24?: string };
  };
  relationships?: { dex?: { data?: { id?: string } } };
}

export function tokenPoolsUrl(mint: string): string {
  return `${GECKOTERMINAL_BASE}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`;
}

/**
 * Aggregate Solana DEX pool liquidity for a token mint via the
 * GeckoTerminal onchain API (CoinGecko's onchain data product).
 */
export async function fetchTokenPools(
  mint: string,
  cfg: CoinGeckoConfig = {},
): Promise<OnchainPoolData> {
  const fetchFn = cfg.fetchFn ?? fetch;
  const res = await fetchFn(tokenPoolsUrl(mint), {
    headers: { accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`GeckoTerminal request failed (${res.status}) for mint ${mint}`);
  }
  const body = (await res.json()) as { data?: RawPool[] };
  const pools = body.data ?? [];
  let liquidity = 0;
  let volume = 0;
  let sawLiquidity = false;
  let sawVolume = false;
  for (const pool of pools) {
    const reserve = Number(pool.attributes.reserve_in_usd);
    if (Number.isFinite(reserve)) {
      liquidity += reserve;
      sawLiquidity = true;
    }
    const vol = Number(pool.attributes.volume_usd?.h24);
    if (Number.isFinite(vol)) {
      volume += vol;
      sawVolume = true;
    }
  }
  const top = pools[0];
  return {
    dexLiquidityUsd: sawLiquidity ? liquidity : null,
    dexVolume24hUsd: sawVolume ? volume : null,
    poolCount: pools.length,
    topPoolName: top?.attributes.name ?? null,
    topPoolDex: top?.relationships?.dex?.data?.id ?? null,
  };
}

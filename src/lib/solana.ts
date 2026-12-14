/**
 * Read-only Solana RPC client.
 *
 * LongTail Scout uses Solana strictly through public read-only JSON-RPC
 * calls: getTokenSupply, getTokenLargestAccounts and
 * getSignaturesForAddress. No wallet is connected, nothing is signed, and
 * no transaction is ever sent. This satisfies the hackathon's Solana-use
 * rule via the "Solana onchain data" path.
 */

import type { SolanaActivity } from "./types";

export const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

/** Public read-only endpoints tried in order when one rate-limits (HTTP 429). */
export const SOLANA_RPC_FALLBACKS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

export interface SolanaConfig {
  rpcUrl?: string;
  fetchFn?: typeof fetch;
}

interface RpcResponse<T> {
  result?: T;
  error?: { message?: string };
}

export async function rpcCall<T>(
  method: string,
  params: unknown[],
  cfg: SolanaConfig = {},
): Promise<T> {
  const fetchFn = cfg.fetchFn ?? fetch;
  const endpoints = cfg.rpcUrl ? [cfg.rpcUrl] : SOLANA_RPC_FALLBACKS;
  let lastError: Error | null = null;
  for (const endpoint of endpoints) {
    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.status === 429) {
        lastError = new Error(`Solana RPC ${method} rate-limited (429) at ${endpoint}`);
        continue;
      }
      if (!res.ok) throw new Error(`Solana RPC ${method} failed (${res.status})`);
      const body = (await res.json()) as RpcResponse<T>;
      if (body.error) throw new Error(`Solana RPC ${method} error: ${body.error.message ?? "unknown"}`);
      return body.result as T;
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastError ?? new Error(`Solana RPC ${method} failed on all endpoints`);
}

interface TokenSupplyResult {
  value: { uiAmount: number | null; amount: string; decimals: number };
}

interface LargestAccountsResult {
  value: Array<{ address: string; amount: string; uiAmount: number | null }>;
}

interface SignatureInfo {
  signature: string;
  blockTime: number | null;
}

/** Top-10 holder concentration from getTokenLargestAccounts vs total supply. */
export function top10Share(
  largest: LargestAccountsResult["value"],
  supplyUi: number | null,
): number | null {
  if (!supplyUi || supplyUi <= 0 || largest.length === 0) return null;
  const top10 = largest
    .slice(0, 10)
    .reduce((sum, acc) => sum + (acc.uiAmount ?? 0), 0);
  return Math.min(1, top10 / supplyUi);
}

/**
 * Fetch read-only chain activity for a mint: supply, holder concentration,
 * and recent signature volume (activity proxy).
 */
export async function fetchSolanaActivity(
  mint: string,
  cfg: SolanaConfig = {},
): Promise<SolanaActivity> {
  // Each read degrades independently: a rate-limited method yields null
  // fields instead of discarding the whole activity bundle.
  let supplyUi: number | null = null;
  try {
    const supply = await rpcCall<TokenSupplyResult>("getTokenSupply", [mint], cfg);
    supplyUi = supply.value.uiAmount ?? null;
  } catch {
    supplyUi = null;
  }

  let holderShare: number | null = null;
  try {
    const largest = await rpcCall<LargestAccountsResult>(
      "getTokenLargestAccounts",
      [mint],
      cfg,
    );
    holderShare = top10Share(largest.value, supplyUi);
  } catch {
    holderShare = null;
  }

  let signatureCount: number | null = null;
  let windowSeconds: number | null = null;
  try {
    const signatures = await rpcCall<SignatureInfo[]>(
      "getSignaturesForAddress",
      [mint, { limit: 1000 }],
      cfg,
    );
    signatureCount = signatures.length;
    const times = signatures
      .map((s) => s.blockTime)
      .filter((t): t is number => typeof t === "number");
    if (times.length >= 2) {
      windowSeconds = Math.max(...times) - Math.min(...times);
    }
  } catch {
    signatureCount = null;
  }

  if (supplyUi === null && holderShare === null && signatureCount === null) {
    throw new Error(`All Solana RPC reads failed for mint ${mint}`);
  }
  return {
    tokenSupplyUi: supplyUi,
    top10HolderShare: holderShare,
    recentSignatureCount: signatureCount,
    signatureWindowSeconds: windowSeconds,
  };
}

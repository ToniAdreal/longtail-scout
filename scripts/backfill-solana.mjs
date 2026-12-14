#!/usr/bin/env node
/**
 * Backfills Solana RPC activity into the recorded snapshot.
 * The first snapshot pass hit HTTP 429 on getTokenLargestAccounts at
 * api.mainnet-beta.solana.com; this pass retries with endpoint fallbacks
 * and per-call degradation, then rewrites the snapshot files.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENDPOINTS = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params) {
  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.status === 429) { lastError = new Error(`429 at ${endpoint}`); continue; }
      if (!res.ok) throw new Error(`${method} ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
      return body.result;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function fetchActivity(mint) {
  let supplyUi = null, holderShare = null, signatureCount = null, windowSeconds = null;
  try {
    const supply = await rpc("getTokenSupply", [mint]);
    supplyUi = supply.value.uiAmount ?? null;
  } catch (e) { console.log(`  supply: ${e.message}`); }
  await sleep(350);
  try {
    const largest = await rpc("getTokenLargestAccounts", [mint]);
    if (supplyUi && supplyUi > 0 && largest.value.length > 0) {
      const top10 = largest.value.slice(0, 10).reduce((s, a) => s + (a.uiAmount ?? 0), 0);
      holderShare = Math.min(1, top10 / supplyUi);
    }
  } catch (e) { console.log(`  largest: ${e.message}`); }
  await sleep(350);
  try {
    const sigs = await rpc("getSignaturesForAddress", [mint, { limit: 1000 }]);
    signatureCount = sigs.length;
    const times = sigs.map((s) => s.blockTime).filter((t) => typeof t === "number");
    if (times.length >= 2) windowSeconds = Math.max(...times) - Math.min(...times);
  } catch (e) { console.log(`  signatures: ${e.message}`); }
  if (supplyUi === null && holderShare === null && signatureCount === null) return null;
  return { tokenSupplyUi: supplyUi, top10HolderShare: holderShare, recentSignatureCount: signatureCount, signatureWindowSeconds: windowSeconds };
}

async function main() {
  const path = join(ROOT, "src/lib/snapshot-data.json");
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  let filled = 0;
  for (const bundle of snapshot.assets) {
    const mint = bundle.market.solanaMint;
    if (!mint) { console.log(`${bundle.market.symbol}: no mint, skipped`); continue; }
    if (bundle.solana) { console.log(`${bundle.market.symbol}: already has activity`); filled++; continue; }
    const activity = await fetchActivity(mint);
    bundle.solana = activity;
    if (activity) filled++;
    console.log(`${bundle.market.symbol}: sigs=${activity?.recentSignatureCount ?? "n/a"} top10=${activity?.top10HolderShare != null ? (activity.top10HolderShare * 100).toFixed(1) + "%" : "n/a"}`);
    await sleep(600);
  }
  snapshot.meta.notes += ` Solana activity backfilled ${new Date().toISOString()} via public RPC fallbacks after mainnet-beta 429s on getTokenLargestAccounts.`;
  const payload = JSON.stringify(snapshot, null, 2);
  writeFileSync(path, payload);
  writeFileSync(join(ROOT, "public/snapshot.json"), payload);
  console.log(`Backfill complete: ${filled}/${snapshot.assets.length} assets with Solana activity.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

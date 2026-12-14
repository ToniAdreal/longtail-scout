#!/usr/bin/env node
/**
 * Slow backfill of top-10 holder concentration (getTokenLargestAccounts).
 * Public RPCs rate-limit this method hard; pace at ~8s per call, rotate
 * endpoints, back off 25s on 429. Updates snapshot files in place.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://rpc.ankr.com/solana",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cursor = 0;

async function largestAccounts(mint) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const endpoint = ENDPOINTS[cursor++ % ENDPOINTS.length];
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenLargestAccounts", params: [mint] }),
      });
      if (res.status === 429) {
        console.log(`  429 at ${endpoint}, backing off 25s (attempt ${attempt + 1})`);
        await sleep(25000);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(body.error.message);
      return body.result.value;
    } catch (e) {
      console.log(`  error at ${endpoint}: ${e.message}`);
      await sleep(8000);
    }
  }
  return null;
}

async function main() {
  const path = join(ROOT, "src/lib/snapshot-data.json");
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  let filled = 0;
  for (const bundle of snapshot.assets) {
    const mint = bundle.market.solanaMint;
    if (!mint || !bundle.solana) continue;
    if (bundle.solana.top10HolderShare !== null) { filled++; continue; }
    const largest = await largestAccounts(mint);
    if (largest && bundle.solana.tokenSupplyUi) {
      const top10 = largest.slice(0, 10).reduce((s, a) => s + (a.uiAmount ?? 0), 0);
      bundle.solana.top10HolderShare = Math.min(1, top10 / bundle.solana.tokenSupplyUi);
      filled++;
      console.log(`${bundle.market.symbol}: top10=${(bundle.solana.top10HolderShare * 100).toFixed(1)}%`);
    } else {
      console.log(`${bundle.market.symbol}: holder data still unavailable`);
    }
    await sleep(8000);
  }
  snapshot.meta.notes += ` Holder concentration backfilled ${new Date().toISOString()} (paced getTokenLargestAccounts).`;
  const payload = JSON.stringify(snapshot, null, 2);
  writeFileSync(path, payload);
  writeFileSync(join(ROOT, "public/snapshot.json"), payload);
  console.log(`Holder backfill complete: ${filled}/${snapshot.assets.length}.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

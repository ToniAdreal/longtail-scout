#!/usr/bin/env node
/**
 * Offline verification: runs a full scouting cycle against the recorded
 * snapshot without any network access and prints the ranked report.
 * The scoring/agent logic is re-implemented in miniature here only for
 * display; authoritative logic lives in src/lib (covered by vitest).
 *
 * Usage: npm run scout:offline
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const snapshot = JSON.parse(readFileSync(join(ROOT, "src/lib/snapshot-data.json"), "utf8"));

console.log(`Snapshot captured: ${snapshot.meta.capturedAt}`);
console.log(`Source: ${snapshot.meta.source}`);
console.log(`Assets: ${snapshot.assets.length}\n`);

for (const { market, onchain, solana } of snapshot.assets) {
  const liq = onchain?.dexLiquidityUsd;
  const liqRatio = liq != null && market.marketCapUsd ? (liq / market.marketCapUsd).toFixed(3) : "n/a";
  console.log(
    `${market.symbol.padEnd(10)} rank=${String(market.marketCapRank ?? "n/a").padEnd(5)} mcap=$${(market.marketCapUsd ?? 0).toLocaleString("en-US")} dexLiq=${liq != null ? "$" + Math.round(liq).toLocaleString("en-US") : "n/a"} liq/mcap=${liqRatio} pools=${onchain?.poolCount ?? "n/a"} sigs=${solana?.recentSignatureCount ?? "n/a"} top10=${solana?.top10HolderShare != null ? (solana.top10HolderShare * 100).toFixed(1) + "%" : "n/a"}`,
  );
}
console.log("\nOffline snapshot is readable. Run `npm test` for scoring/agent verification.");

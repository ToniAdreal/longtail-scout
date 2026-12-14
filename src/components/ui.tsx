"use client";

import type { RiskFlag, ScoredAsset } from "@/lib/types";
import { fmtPct, fmtScore, fmtUsd } from "@/lib/format";

export function ScoreBar({ value, invert = false }: { value: number | null; invert?: boolean }) {
  if (value === null) {
    return (
      <div className="scorebar">
        <div className="track" />
        <span className="val">n/a</span>
      </div>
    );
  }
  const effective = invert ? 100 - value : value;
  const cls = effective >= 60 ? "" : effective >= 40 ? "mid" : "low";
  return (
    <div className="scorebar">
      <div className="track">
        <div className={`fill ${cls}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
      <span className="val">{fmtScore(value)}</span>
    </div>
  );
}

const SOFT_FLAGS: RiskFlag[] = ["MISSING_MARKET_DATA", "MISSING_ONCHAIN_DATA", "MISSING_SOLANA_DATA"];

export function FlagChips({ flags }: { flags: RiskFlag[] }) {
  if (flags.length === 0) return <span className="noflags">none</span>;
  return (
    <>
      {flags.map((f) => (
        <span key={f} className={`flag ${SOFT_FLAGS.includes(f) ? "soft" : ""}`}>
          {f.replaceAll("_", " ")}
        </span>
      ))}
    </>
  );
}

export function SubScores({ scored }: { scored: ScoredAsset }) {
  return (
    <div className="subscores">
      <span className="subscore" title="Liquidity authenticity">
        L <b>{fmtScore(scored.liquidity.score)}</b>
      </span>
      <span className="subscore" title="Volatility anomaly (higher = riskier)">
        V <b>{fmtScore(scored.volatility.score)}</b>
      </span>
      <span className="subscore" title="Onchain activity match">
        A <b>{fmtScore(scored.activity.score)}</b>
      </span>
    </div>
  );
}

export function PctCell({ value }: { value: number | null }) {
  if (value === null) return <span className="num">n/a</span>;
  return <span className={`num ${value >= 0 ? "pos" : "neg"}`}>{fmtPct(value)}</span>;
}

export function AssetCell({ scored }: { scored: ScoredAsset }) {
  const { market } = scored.bundle;
  return (
    <div className="asset-cell">
      {market.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={market.image} alt="" loading="lazy" />
      ) : null}
      <div>
        <div className="sym">{market.symbol}</div>
        <div className="nm">{market.name}</div>
      </div>
    </div>
  );
}

export function DimensionBlock({
  title,
  score,
  evidence,
  invert = false,
  hint,
}: {
  title: string;
  score: number | null;
  evidence: string[];
  invert?: boolean;
  hint: string;
}) {
  return (
    <div className="dim-block">
      <h4>
        <span>{title}</span>
        <span className="num">{fmtScore(score)}/100</span>
      </h4>
      <ScoreBar value={score} invert={invert} />
      <ul>
        {evidence.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      <p style={{ color: "var(--muted)", fontSize: 12.5, margin: "8px 0 0" }}>{hint}</p>
    </div>
  );
}

export function DetailPanel({ scored }: { scored: ScoredAsset }) {
  const { market, onchain, solana } = scored.bundle;
  return (
    <div>
      <div className="detail-head">
        {market.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={market.image} alt="" />
        ) : null}
        <div>
          <h3>
            {market.name} <span style={{ color: "var(--muted)" }}>({market.symbol})</span>
          </h3>
          <div className="cats">
            CoinGecko rank {market.marketCapRank ?? "n/a"} · {market.categories.slice(0, 4).join(" · ") || "Solana Ecosystem"}
          </div>
        </div>
      </div>

      <div className="big-score">
        <span className="n">{fmtScore(scored.scoutScore)}</span>
        <span className="lbl">
          Scout Score / 100
          <br />
          0.40·Liquidity + 0.30·Activity + 0.30·(100 − Volatility)
        </span>
      </div>

      <div style={{ marginBottom: 4 }}>
        <FlagChips flags={scored.flags} />
      </div>

      <DimensionBlock
        title="Liquidity authenticity"
        score={scored.liquidity.score}
        evidence={scored.liquidity.evidence}
        hint="Depth = log-scaled DEX liquidity / market cap. Volume sanity peaks at 2–50% daily turnover. Dispersion = 1 − top-10 holder share."
      />
      <DimensionBlock
        title="Volatility anomaly"
        score={scored.volatility.score}
        evidence={scored.volatility.evidence}
        invert
        hint="Higher means more anomalous price action. Combines 24h change, intraday range and 7d change. ≥ 70 raises EXTREME VOLATILITY."
      />
      <DimensionBlock
        title="Onchain activity match"
        score={scored.activity.score}
        evidence={scored.activity.evidence}
        hint="Recent signature rate on the mint account vs the rate expected for its market-cap tier (log scale), plus live DEX pool presence."
      />

      <div className="dim-block">
        <h4>
          <span>Raw inputs</span>
        </h4>
        <dl className="kv">
          <dt>Price (CoinGecko)</dt>
          <dd>{fmtUsd(market.priceUsd)}</dd>
          <dt>Market cap</dt>
          <dd>{fmtUsd(market.marketCapUsd)}</dd>
          <dt>24h volume</dt>
          <dd>{fmtUsd(market.volume24hUsd)}</dd>
          <dt>DEX liquidity (GeckoTerminal)</dt>
          <dd>{fmtUsd(onchain?.dexLiquidityUsd ?? null)}</dd>
          <dt>DEX 24h volume</dt>
          <dd>{fmtUsd(onchain?.dexVolume24hUsd ?? null)}</dd>
          <dt>Solana pools</dt>
          <dd>{onchain ? onchain.poolCount : "n/a"}</dd>
          <dt>Top pool</dt>
          <dd>{onchain?.topPoolName ?? "n/a"}</dd>
          <dt>Token supply (RPC)</dt>
          <dd>{solana?.tokenSupplyUi != null ? solana.tokenSupplyUi.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "n/a"}</dd>
          <dt>Top-10 holder share</dt>
          <dd>{solana?.top10HolderShare != null ? `${(solana.top10HolderShare * 100).toFixed(1)}%` : "n/a"}</dd>
          <dt>Recent signatures</dt>
          <dd>{solana?.recentSignatureCount ?? "n/a"}</dd>
        </dl>
        {market.solanaMint ? (
          <p className="mint" style={{ marginTop: 10 }}>
            Solana mint: {market.solanaMint}
            <br />
            <a href={`https://solscan.io/token/${market.solanaMint}`} target="_blank" rel="noreferrer">
              View on Solscan ↗
            </a>{" "}
            ·{" "}
            <a href={`https://www.coingecko.com/en/coins/${market.id}`} target="_blank" rel="noreferrer">
              View on CoinGecko ↗
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}

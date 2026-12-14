"use client";

import { useEffect, useMemo, useState } from "react";
import type { ScoutReport } from "@/lib/types";
import { runScoutCycle, memoryFromScored, type AgentMemory } from "@/lib/agent";
import { loadRecordedMemory, loadRecordedSnapshot, fetchLiveBundles } from "@/lib/snapshot";
import { applyQuery, parseQuery, EXAMPLE_QUERIES, type ParsedQuery } from "@/lib/query";
import { fmtUsd } from "@/lib/format";
import { AssetCell, DetailPanel, FlagChips, PctCell, ScoreBar, SubScores } from "@/components/ui";

type Mode = "snapshot" | "live";

function LogoMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="#8dc647" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4.5" stroke="#8dc647" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="1.4" fill="#8dc647" />
      <line x1="12" y1="12" x2="19" y2="5" stroke="#8dc647" strokeWidth="1.6" />
    </svg>
  );
}

export default function Home() {
  const snapshot = useMemo(() => loadRecordedSnapshot(), []);
  const recordedMemory = useMemo(() => loadRecordedMemory(), []);

  const [mode, setMode] = useState<Mode>("snapshot");
  const [report, setReport] = useState<ScoutReport | null>(null);
  const [memory, setMemory] = useState<AgentMemory | null>(
    recordedMemory ? { capturedAt: recordedMemory.capturedAt, byAssetId: recordedMemory.byAssetId } : null,
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [queryText, setQueryText] = useState("");
  const [parsed, setParsed] = useState<ParsedQuery | null>(null);
  const [queryActive, setQueryActive] = useState(false);

  // Initial snapshot run (offline, zero keys).
  useEffect(() => {
    const initial = runScoutCycle(snapshot.assets, {
      mode: "snapshot",
      memory: recordedMemory
        ? { capturedAt: recordedMemory.capturedAt, byAssetId: recordedMemory.byAssetId }
        : null,
    });
    setReport(initial);
    setSelectedId(initial.ranked[0]?.bundle.market.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runCycle(nextMode: Mode) {
    setRunning(true);
    setError(null);
    setProgress([]);
    try {
      if (nextMode === "snapshot") {
        const result = runScoutCycle(snapshot.assets, { mode: "snapshot", memory });
        setReport(result);
        setMemory(memoryFromScored(result.ranked, result.generatedAt));
        setSelectedId(result.ranked[0]?.bundle.market.id ?? null);
      } else {
        const bundles = await fetchLiveBundles({
          onProgress: (m) => setProgress((prev) => [...prev.slice(-30), m]),
        });
        const result = runScoutCycle(bundles, { mode: "live", memory });
        setReport(result);
        setMemory(memoryFromScored(result.ranked, result.generatedAt));
        setSelectedId(result.ranked[0]?.bundle.market.id ?? null);
      }
      setQueryActive(false);
      setParsed(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed. The recorded snapshot remains available.");
    } finally {
      setRunning(false);
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    void runCycle(next);
  }

  function submitQuery(text: string) {
    const p = parseQuery(text);
    setParsed(p);
    setQueryActive(true);
  }

  const displayed = useMemo(() => {
    if (!report) return [];
    if (queryActive && parsed) return applyQuery(report.ranked, parsed.spec, report.memoryDiffs);
    return report.ranked;
  }, [report, queryActive, parsed]);

  const selected = useMemo(
    () => report?.ranked.find((s) => s.bundle.market.id === selectedId) ?? displayed[0] ?? null,
    [report, selectedId, displayed],
  );

  const selectedDiff = useMemo(
    () => report?.memoryDiffs.find((d) => d.assetId === selected?.bundle.market.id) ?? null,
    [report, selected],
  );

  return (
    <div className="wrap">
      <header className="header">
        <div className="brand">
          <div className="brand-mark">
            <LogoMark />
          </div>
          <div>
            <h1>LongTail Scout</h1>
            <p>Autonomous scouting agent for Solana long-tail assets · CoinGecko API × Solana onchain data</p>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span className={`badge ${mode === "live" ? "live" : ""}`}>
            {mode === "snapshot"
              ? `Recorded snapshot · ${new Date(snapshot.meta.capturedAt).toUTCString()}`
              : "Live APIs"}
          </span>
          <div className="mode-toggle">
            <button className={mode === "snapshot" ? "active" : ""} disabled={running} onClick={() => switchMode("snapshot")}>
              Snapshot
            </button>
            <button className={mode === "live" ? "active" : ""} disabled={running} onClick={() => switchMode("live")}>
              Live
            </button>
          </div>
        </div>
      </header>

      <section className="panel">
        <h2>Agent run</h2>
        <p className="sub">
          Planner → tools (CoinGecko markets, GeckoTerminal pools, Solana RPC reads) → scoring → memory diff → report.
          Deterministic reasoning, no LLM dependency. Solana is read-only: no wallet, no signing, no transactions.
        </p>
        <button className="btn" disabled={running} onClick={() => void runCycle(mode)}>
          {running ? "Scouting…" : `Run scout cycle (${mode})`}
        </button>
        {error ? (
          <p style={{ color: "var(--red)", fontSize: 13.5, marginTop: 10 }}>{error}</p>
        ) : null}
        {progress.length > 0 && running ? (
          <div className="progress-log">
            {progress.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        ) : null}
        {report ? (
          <>
            <div className="steps">
              {report.steps.map((step) => (
                <div key={step.name} className={`step ${step.status === "degraded" ? "degraded" : ""}`}>
                  <span className="name">{step.name}</span>
                  <span className="detail">{step.detail}</span>
                  <span className="ms">{step.durationMs}ms</span>
                </div>
              ))}
            </div>
            <div className="narrative">
              {report.narrative.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section className="panel">
        <h2>Ask the scout</h2>
        <p className="sub">
          Rule-based natural-language queries over the latest run. The parser shows exactly how your question was
          interpreted — no black box.
        </p>
        <form
          className="query-row"
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery(queryText);
          }}
        >
          <input
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="e.g. Tokenized stocks with market cap under $50M and score above 50"
            aria-label="Scout query"
          />
          <button className="btn" type="submit">
            Query
          </button>
          {queryActive ? (
            <button
              className="btn secondary"
              type="button"
              onClick={() => {
                setQueryActive(false);
                setParsed(null);
                setQueryText("");
              }}
            >
              Clear
            </button>
          ) : null}
        </form>
        <div className="chips">
          {EXAMPLE_QUERIES.map((q) => (
            <button
              key={q}
              className="chip"
              onClick={() => {
                setQueryText(q);
                submitQuery(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>
        {parsed && queryActive ? (
          <div className="parse-box">
            <strong>Interpreted as:</strong> {parsed.explanation.join(" ")} Matched {displayed.length} asset(s).
          </div>
        ) : null}
      </section>

      <div className="grid">
        <section className="panel" style={{ marginTop: 18 }}>
          <h2>Ranked long tail</h2>
          <p className="sub">
            Solana-ecosystem assets beyond CoinGecko rank 100, ranked by Scout Score. L = liquidity authenticity,
            V = volatility anomaly, A = onchain activity match. Click a row for the full evidence trail.
          </p>
          {displayed.length === 0 ? (
            <p className="empty">No assets match. Try clearing the query or running a fresh cycle.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Asset</th>
                    <th>Price</th>
                    <th>Mkt cap</th>
                    <th>24h</th>
                    <th>Scout · L/V/A</th>
                  </tr>
                </thead>
                <tbody>
                  {displayed.map((s, i) => (
                    <tr
                      key={s.bundle.market.id}
                      className={selected?.bundle.market.id === s.bundle.market.id ? "selected" : ""}
                      onClick={() => setSelectedId(s.bundle.market.id)}
                    >
                      <td className="num">{i + 1}</td>
                      <td>
                        <AssetCell scored={s} />
                        <div style={{ marginTop: 4 }}>
                          <FlagChips flags={s.flags} />
                        </div>
                      </td>
                      <td className="num">{fmtUsd(s.bundle.market.priceUsd)}</td>
                      <td className="num">{fmtUsd(s.bundle.market.marketCapUsd)}</td>
                      <td>
                        <PctCell value={s.bundle.market.priceChange24hPct} />
                      </td>
                      <td>
                        <ScoreBar value={s.scoutScore} />
                        <div style={{ marginTop: 5 }}>
                          <SubScores scored={s} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" style={{ marginTop: 18 }}>
          <h2>Asset evidence</h2>
          <p className="sub">Every score re-derivable from the raw inputs below.</p>
          {selected ? (
            <>
              <DetailPanel scored={selected} />
              {selectedDiff ? (
                <div className="dim-block">
                  <h4>
                    <span>Memory diff vs previous run</span>
                  </h4>
                  <dl className="kv">
                    <dt>Score delta</dt>
                    <dd>{selectedDiff.scoreDelta === null ? "n/a" : selectedDiff.scoreDelta.toFixed(1)}</dd>
                    <dt>DEX liquidity change</dt>
                    <dd>
                      {selectedDiff.liquidityDeltaPct === null
                        ? "n/a"
                        : `${selectedDiff.liquidityDeltaPct >= 0 ? "+" : ""}${selectedDiff.liquidityDeltaPct.toFixed(1)}%`}
                    </dd>
                    <dt>24h volume change</dt>
                    <dd>
                      {selectedDiff.volumeDeltaPct === null
                        ? "n/a"
                        : `${selectedDiff.volumeDeltaPct >= 0 ? "+" : ""}${selectedDiff.volumeDeltaPct.toFixed(1)}%`}
                    </dd>
                    <dt>New flags</dt>
                    <dd>{selectedDiff.newFlags.length ? selectedDiff.newFlags.join(", ") : "none"}</dd>
                    <dt>Cleared flags</dt>
                    <dd>{selectedDiff.clearedFlags.length ? selectedDiff.clearedFlags.join(", ") : "none"}</dd>
                  </dl>
                </div>
              ) : null}
            </>
          ) : (
            <p className="empty">Run a scout cycle to inspect assets.</p>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Methodology</h2>
        <p className="sub">
          Three deterministic dimensions over CoinGecko market data, GeckoTerminal DEX reserves and Solana RPC reads.
          Missing inputs produce null sub-scores and renormalized weights — never invented numbers.
        </p>
        <div className="method-grid">
          <div className="method-card">
            <h3>Liquidity authenticity</h3>
            <p>
              Depth: <code>clamp((log10(L/MC)+3)/2.3·100)</code> where L = DEX liquidity, MC = market cap.
            </p>
            <p>Volume sanity: 100 inside 2–50% daily turnover, decaying 55 pts/decade outside.</p>
            <p>Dispersion: <code>(1 − top10Share)·100</code> from getTokenLargestAccounts.</p>
            <p>Weights 0.45 / 0.30 / 0.25. Flags: liquidity &lt; $25K, turnover &gt; 200% or &lt; 0.2%, top-10 &gt; 70%.</p>
          </div>
          <div className="method-card">
            <h3>Volatility anomaly</h3>
            <p>
              24h change: <code>13·√|Δ24h|</code>. Range: <code>220·(high−low)/price</code>. 7d: <code>9·√|Δ7d|</code>.
            </p>
            <p>Weights 0.50 / 0.30 / 0.20. Composite uses (100 − anomaly). Anomaly ≥ 70 raises EXTREME VOLATILITY.</p>
          </div>
          <div className="method-card">
            <h3>Onchain activity match</h3>
            <p>
              Expected signatures/h: <code>5·10^(log10(MC)−7)</code>, clamped 0.2–500. Match:{" "}
              <code>clamp(100 + 60·log10(rate/expected))</code>.
            </p>
            <p>Rate from getSignaturesForAddress (limit 1000) over its block-time window; plus live pool presence (0.20).</p>
          </div>
          <div className="method-card">
            <h3>Composite &amp; honesty rules</h3>
            <p>
              Scout = <code>0.40·L + 0.30·A + 0.30·(100−V)</code>, renormalized over available dimensions.
            </p>
            <p>
              Snapshot mode is labeled with its capture time and runs offline with zero keys. Scores are research
              triage, not investment advice. No price predictions, no fabricated data.
            </p>
          </div>
        </div>
      </section>

      <footer className="footer">
        <p>
          Data: CoinGecko API (markets, coin detail) · GeckoTerminal onchain API (Solana pools) · Solana mainnet RPC
          (read-only). Built for the CoinGecko Long Tail hackathon, AI Agents track.{" "}
          <a href="https://github.com/ToniAdreal/longtail-scout" target="_blank" rel="noreferrer">
            Source on GitHub ↗
          </a>
        </p>
        <p>
          Snapshot captured {new Date(snapshot.meta.capturedAt).toUTCString()} · {snapshot.meta.assetCount} assets ·{" "}
          {snapshot.meta.notes}
        </p>
      </footer>
    </div>
  );
}

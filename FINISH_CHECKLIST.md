# LongTail Scout — Finish Checklist (ready to run on user confirmation)

Deadline: 2026-12-15 23:59 UTC. Target submit-ready: 2026-12-15 12:00 UTC.
Work dir: ~/workspace/web3-bounty-operations/work/longtail-scout/
State at pause: Next.js 15 + TS static export; tests 38/38 green; tsc clean; build green (124 kB first load); real snapshot 2026-12-12T10:55:20Z (30 assets markets/detail, GeckoTerminal pools 30/30, Solana signature activity 30/30); holder concentration skipped (429, honestly labeled); docs/screenshot-dashboard.png exists; video/frames exists. Paused at git init (execution-risk check). Analyst API key not obtained (claim window closed 2026-12-12 23:59 UTC unclaimed); free tier + recorded snapshot suffice.

## Step 0 — Preconditions (2 min)
- Confirm user go-ahead recorded. Work on home disk only.
- Acceptance: go-ahead noted in BUILD_LOG.md with timestamp.

## Step 1 — Refresh snapshot (optional, 5 min)
- `npm run snapshot` (scripts/fetch-snapshot.mjs) to refresh the recorded real-data snapshot; then `node scripts/backfill-holders.mjs` to retry holder concentration (was 429-limited).
- Acceptance: snapshot timestamp updated; holder field either populated or still labeled skipped with reason. If APIs rate-limit, keep the 2026-12-12 snapshot and note it.

## Step 2 — Verify build (5 min)
- `npm test` → expect 38/38 green (or more if tests added).
- `npx tsc --noEmit` → clean.
- `npm run build` → static export in out/, no errors.
- Acceptance: all three exit 0; record exact outputs in BUILD_LOG.md.

## Step 3 — Screenshots (5 min)
- `python3 scripts/screenshots.py` against the built export (serve out/ locally, capture dashboard views).
- Acceptance: docs/screenshot-dashboard.png refreshed, visually checked (real data visible, no tofu/blank panels).

## Step 4 — Git + public repo (5 min)
- `git init` (if not initialized), `git config user.email 184365500+ToniAdreal@users.noreply.github.com`, `git config user.name ToniAdreal`.
- `git add -A && git commit -m "LongTail Scout: Solana long-tail scouting agent (CoinGecko Long Tail hackathon)"`.
- `gh repo create ToniAdreal/longtail-scout --public --source . --push`.
- Acceptance: repo public, HEAD pushed; README renders on GitHub (check via gh repo view / browser).

## Step 5 — Deploy GitHub Pages (5 min)
- Enable Pages from the static export (gh-pages branch or Actions per next.config.mjs output: export; push out/ to gh-pages).
- Acceptance: https://toniadreal.github.io/longtail-scout/ returns 200 and renders the dashboard with snapshot data (browser-verified, screenshot taken).

## Step 6 — Demo video ≤3 min (10 min)
- Render from video/frames + narration (edge-tts en-US-GuyNeural, PYTHONNOUSERSITE=0, PYTHONPATH set) via ffmpeg; script covers: problem, agent loop, three-dimension scoring, live snapshot data, honesty labels (skipped holders, recorded snapshot).
- Acceptance: mp4 ≤180s, plays, audio present; upload to YouTube (unlisted ok) or keep file for Superteam link field per submission form.

## Step 7 — Submit on Superteam Earn (5 min)
- Open https://superteam.fun/earn/hackathon/long-tail/ AI Agents track submission form; fill: project name LongTail Scout, repo URL, live demo URL, video URL, description from SUBMISSION.md.
- Before submitting, verify the track's current rules on read-only onchain data (no wallet integration required); if the form demands a wallet address, STOP and report to user (wallet gate).
- Acceptance: submission confirmation visible; screenshot saved; registry row 359 updated to submitted with timestamp.

## Step 8 — Close-out (3 min)
- Update BUILD_LOG.md, SUBMISSION.md (final URLs), registry row 359.
- Report to user with links and evidence.

Total estimated: 30–45 min. No step requires payment, KYC, or wallet signing.

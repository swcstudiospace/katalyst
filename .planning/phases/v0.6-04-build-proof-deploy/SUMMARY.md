# v0.6 Phase 4 — Build, browser proof & production deploy: SUMMARY (IN PROGRESS)

**Linear:** SPE-51279 (subs SPE-52117 battery/browser-proof routes, SPE-52118 deploys, SPE-52119 live verification)

Scope: sequential marketing battery (`turbo build/lint/typecheck/test --filter=@swcstudio/marketing`) + root `docs:check` + manifest freshness; Playwright browser proof against a local production build covering all routes incl. the six `/features/<slug>` routes, worker-pool engagement, zero console errors (screenshots/receipts); production deploys of katalyst-marketing + katalyst-docs (HITL 2026-12-19: deploy both); live verification (200s, COOP/COEP + wasm headers, /api/subscribe 422/202, docs pages, two-way cross-links, LIVE_URL proofs).

Status: IN PROGRESS — to be completed at phase exit with exit codes and live receipts.

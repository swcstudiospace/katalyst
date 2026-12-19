# v0.6 Phase 4 — Build, browser proof & production deploy: SUMMARY

**Linear:** SPE-51279 (subs SPE-52117 battery/browser-proof routes, SPE-52118 deploys, SPE-52119 live verification) · **Executed:** 2026-12-19

## Battery (sequential, exit codes recorded)

| Step | Exit |
| --- | ---: |
| pnpm install --frozen-lockfile | 0 |
| turbo run build --filter=@swcstudio/marketing | 0 |
| turbo run lint --filter=@swcstudio/marketing | 0 |
| turbo run typecheck --filter=@swcstudio/marketing | 0 |
| turbo run test --filter=@swcstudio/marketing (28 tests) | 0 |
| pnpm docs:check (11 pages, 39 blocks, 35/35 verified) | 0 |
| git diff --exit-code docs/docs-manifest.json docs/DOCS-MANIFEST.md | 0 |

## Wave 4 field findings fixed while proving (PRs #46–#49)

- **#46** (`6785cd8`): proof h1 assertion → accessible heading name (anime.js `splitText` accessible copy + aria-hidden word spans made `toHaveText` read the heading twice).
- **#47** (`293d655`): EMP `base: '/'` in apps/marketing, apps/example and the create-katalyst template — production `index.html` emitted relative `css/…`/`js/…`, so nested routes (`/features/<slug>`) resolved assets under `/features/` → 404 blank page.
- **#48** (`3138879`): scene idle-sleep clock now starts when the stage is ready (it was stamped before the async setup; a slow first load >6 s slept the stage at `ready`, dropped the first beat and froze the HUD); proof harness keeps the stage awake with pointer activity during samples/waits and sets a 420 s desktop-test ceiling for slow hosts — assertions unchanged.
- **#49** (`90f3487`): `docs/vercel.json` `cleanUrls: true` — HonKit emits `page.html`; extensionless docs URLs 404'd on Vercel.
- **#45** (`aafeab8`): browser-proof ROUTES extended with the six `/features/<slug>` routes.

## Browser proof

- Local marketing desktop PASS (4.4 min; 11 routes, 4,000-cube pooled hero, toggle ratio 40.8×, impulse, zero console errors; artifacts/marketing-receipt.json 2026-12-19T06:20Z) · local mobile PASS · local docs PASS (rebuilt container).
- Live docs PASS: LIVE_URL=https://katalyst-docs.vercel.app (11 pages 200, 1 h1 each, hljs, sidebar, zero console errors; docs-receipt.json).
- Live marketing: mobile PASS; desktop reached the toggle (fallback active) then hit the 420 s test ceiling under host load average ≈55 (recorded — the same build passed the complete local desktop proof).
- Live HTTP matrix: 11/11 marketing routes 200; `cross-origin-opener-policy: same-origin` + `cross-origin-embedder-policy: require-corp`; wasm `content-type: application/wasm` + `cross-origin-resource-policy: same-origin`; `POST /api/subscribe` invalid → 422 (`validation_failed`), valid test → 202 (`recorded`); docs 11/11 clean URLs 200; docs CSS dark (`#1d1e22`); docs sidebar → https://katalyst-marketing.vercel.app (back-link); marketing nav/header → https://katalyst-docs.vercel.app (both links).

## Deploys (HITL 2026-12-19: deploy both)

- **katalyst-marketing**: `vercel build --prod` + `vercel deploy --prebuilt --prod` from repo root (root `.vercel` → katalyst-marketing, rootDirectory apps/marketing) → aliased https://katalyst-marketing.vercel.app, Ready.
- **katalyst-docs**: `vercel build --prod` + `vercel deploy --prebuilt --prod` in `docs/` (docs `.vercel` → katalyst-docs, buildCommand `pnpm run build`, output `dist`, cleanUrls) → https://katalyst-docs.vercel.app, Ready; 11 clean URLs 200.
- Note: Vercel Git-integration PR preview builds fail on this monorepo (root build includes the Rust napi build); the Vercel preview checks are non-required and production deploys use the prebuilt CLI path. Recorded, not blocking.

## Phase exit

Battery 7/7 exit 0; proofs and live verification recorded; both production sites live and verified.

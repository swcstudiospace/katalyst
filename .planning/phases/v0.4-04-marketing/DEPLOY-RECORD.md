DEPLOY LANDED — 2026-12-17 (SPE-47639 closing record)

The billing block is gone: Ove retired the suspended swcstudiospace Vercel account. The VPS CLI (59.10.0) now authenticates as codingwithanabg-3221, team spectrumwebco1 ("spectrumwebco"). Team substitution vs the Phase 4 runbook is recorded here: every step ran under scope spectrumwebco1; the existing spectrumwebco-marketing project was not touched.

PROJECT: katalyst-marketing (prj_I0VnYjNUq8LktpPCCAmyMpSjwmc7), rootDirectory apps/marketing, nodeVersion set to 24.x server-side (the new project defaulted to 26.x, which the platform rejects).
PRODUCTION URL: https://katalyst-marketing.vercel.app (deployment katalyst-marketing-1wruphgjd-spectrumwebco1.vercel.app, deploy exit 0, prebuilt).

LIVE VERIFICATION (HTTP evidence, 2026-12-17):
- Routes: / 200, /features 200, /showcase 200, /docs 200, /community 200 (SPA rewrites working).
- Headers on /: Cross-Origin-Opener-Policy same-origin, Cross-Origin-Embedder-Policy require-corp.
- WASM asset /assets/1d99ac811f.module.1d99ac81.wasm: 200, Content-Type application/wasm, Cross-Origin-Resource-Policy same-origin.
- POST /api/subscribe: FAILS — HTTP 500 FUNCTION_INVOCATION_FAILED on both a bad payload (expected 422) and a valid test payload (expected 202). Root cause is in the committed code, evidenced at build time by Vercel's own compile of api/subscribe.ts: TS2835 (extensionless relative import '../src/lib/subscribeSchema' cannot resolve under Node ESM/nodenext at runtime) and TS2339 (result.issues not present on the ValidationResult shape as compiled). Per Ove's STRICT Realm binding ruling (2026-12-17 15:41 AEDT), the code fix is BLOCKED-ON-REALM: no host-side code changes; it lands after the React-Framework workspace is provisioned (realm-provision.py) and a fresh binding pre-flight PASSes with a filed receipt. A follow-up issue carries the fix (see below). The LIVE_URL browser-proof suite was likewise not run (host-side repo tooling); the HTTP set above covers routes/headers/assets.
- WAF rate-limit rule for /api/subscribe: NOT created. It is API-creatable in principle, but attaching a rate-limit rule to an endpoint that currently 500s is moot; it lands with the endpoint fix. Recorded as a remaining step, not improvised.

DEPLOY-PATH DEFECTS FIXED EN ROUTE (hosting/config only, no product code):
1. Committed apps/marketing/vercel.json rewrite source "/(features|showcase|docs|community)/?" is invalid under current Vercel route syntax (unnamed capture group) — vercel build rejected it. Fixed in the working tree to the named-param form "/:route(features|showcase|docs|community)" + an explicit trailing-slash variant. UNCOMMITTED — held under the strict ruling (see held write-back below); the live deployment serves the fixed config.
2. Prebuilt deploy validation resolves the function filePathMap workspace-root-relative, so link/build/deploy must run from the repo root with rootDirectory set — done (link/pull/build/deploy all exit 0 from root).
3. vercel build's own install prunes pnpm workspace links; a root pnpm install --frozen-lockfile (exit 0) restores them.

HELD WRITE-BACK (strict ruling): the .planning Phase 4 record update (deploy landed, new team, URL, the vercel.json fix commit) is PREPARED but NOT committed in this run — repo writes are held until the workspace is provisioned and a fresh pre-flight PASSes. The uncommitted working-tree changes on the VPS are: apps/marketing/vercel.json (the rewrite fix), .gitignore + apps/marketing/.gitignore and .vercel/ link dirs (CLI-generated).

MILESTONE POSTURE: with this issue Done, the v0.4.0 Full Stack milestone's remaining items are (a) the GitHub social-preview upload — Ove's alone (Settings UI), and (b) the subscribe-endpoint follow-up (blocked-on-Realm). The milestone is therefore NOT marked complete.

---

Committed to the repo 2026-12-17 under SPE-51271 (the follow-up issue above), through the Realm sandbox after the React-Framework binding pre-flight PASS (receipt React-Framework-binding-receipt-2026-12-17-rf-fresh.json, 7/7, muse-ssh). The vercel.json rewrite fix is committed in the same PR. TS2339 note: against the workspace's current @swcstudio/validation dist types the handler's result handling already matches the package's discriminated ValidationResult union and the new NodeNext gate compiles it clean; the 500's runtime cause was the unresolved import (TS2835), which the gate now catches pre-merge.

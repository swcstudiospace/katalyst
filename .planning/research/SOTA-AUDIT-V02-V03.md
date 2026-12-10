# Katalyst — SOTA Audit: v0.2 + v0.3 (WS5, 2026-12-11)

Scope: the code landed in PRs #11–#17 — v0.2 Phase 3 showcase + pooled
3D Engine (PR #11), Phase 4 `@swcstudio/ui` (PR #12), Phase 6 closeout
(PRs #13/#14), v0.3 React 19 / spectrum Engine v2 / SAB probe / publish
readiness (PR #15), and the no-JS guard fixes (PRs #16/#17). Audited on
`main` at `e823663` (after PR #18 adopted the three-bot Muse Review
template). This programme did not author the audited code.

Tracking: Linear SPE-47531 (parent) with sub-issues SPE-47532 (SOTA-01),
SPE-47533 (SOTA-02), SPE-47534 (SOTA-03/04/06/07) on project P-SPE-12.

## Merge gate (verified live, not assumed)

`.github/workflows/` on `e823663` contains `ci.yml` (build matrix
Node 22/24 + scaffold-proof + no-js-guard + motion-engine-guard) and
`muse-review.yml` (PR #18, three-bot hierarchy Muse > Qwen >
OpenRouter, verdict check run). Rule applied to every remediation PR:
all-green CI required, **plus** Muse Code Review 5/5 if the review
engages on the PR. No 5/5 is claimed for any PR where the review did
not engage.

## Battery on `e823663` (before remediation)

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | exit 0 |
| `pnpm build` (turbo) | exit 0 |
| `pnpm lint` (turbo) | exit 0 |
| `pnpm typecheck` (turbo) | exit 0 |
| `pnpm test` (turbo) | exit 0 — 217 TS tests (multithreading 104, create-katalyst 60, ui 19, react 15, example 8, start-rsbuild 6, core 3, ai 2) |
| `cargo test --workspace` (packages/multithreading) | exit 0 — 33 tests (19 kernel + 4 batch + 10 pool) |
| `cargo clippy --workspace --all-targets -- -D warnings` | exit 0 |
| `cargo fmt --check` | exit 0 |
| `biome check .` | exit 0 (1 info — see SOTA-05) |
| `scripts/check-no-js.sh` | exit 0 — only generated `packages/multithreading/index.cjs` remains |
| `scripts/check-no-framer-motion.sh` (bash) | exit 0 — Anime.js only. Note: the script uses `set -o pipefail`; CI invokes it via its bash shebang, locally `sh` (dash) fails on the option — not a product defect |
| Vite presence | no `vite` dependency in any workspace `package.json`; lockfile mentions are peer-range metadata of third-party packages only, nothing installed |
| `apps/example`: `deno task build` | exit 0 |
| `pnpm --filter @swcstudio/create-katalyst test:scaffold` | exit 0 — SCAFFOLD PROOF PASSED (scaffold → install → build/lint/typecheck/test all exit 0) |
| Browser proof `proof.spec.ts` | PASS — sort.asc `backend: worker`, checksum `474.000`, zero console errors |
| Browser proof `v03.spec.ts` (no COOP) | PASS — React 19 boot zero errors; SAB over transferables, checksum `-53.313`, `sabUsed: false` |
| Browser proof `v03.spec.ts` (COOP=1) | PASS — crossOriginIsolated, `sabUsed: true`, checksum `-53.313` (identical to non-isolated) |
| Engine at design point (ad-hoc SwiftShader WebGL2 run) | WebGL 2.0; HUD: 100,000 × 4 steps, last beat 18.6 ms · pool, submitted 114 / completed 114 / failed 0, drops stale 0 · queue-full 0, zero console errors. The 18.6 ms is a software-rendered headless beat (async/coalesced, off the frame path); kernel-depth WASM was measured at 17.4 ms in v0.3 records |

## Dimension verdicts (clean, evidence-based)

- **Type safety:** zero `: any` / `as any` / `<any>` in the audited
  sources; zero `ts-ignore` / `ts-expect-error`; the only `ts-nocheck`
  is in the generated `apps/start-rsbuild/src/routeTree.gen.ts`.
- **Security:** zero `dangerouslySetInnerHTML`, `innerHTML`, `eval(`,
  `new Function` in showcase/UI/docs sources; no secret-shaped
  assignments found in the audited diffs or sources.
- **Dependency hygiene:** `pnpm list react --recursive` shows a single
  React 19.3.1 in all 5 consuming projects; `three` pinned 0.186.1,
  `animejs` pinned 4.5.0 in the example (ui uses `^4.5.0` range with a
  4.5.0 dev pin — lockfile resolves one copy).
- **Accessibility:** images carry `alt` + dimensions; Engine section
  has `aria-label`, canvas wrapper `aria-hidden`, honest `role=status`
  fallback; UI ports hide decorative layers (`aria-hidden`), text
  effects expose full text via `aria-label` / `aria-live`; the Tabs
  port implements the full tablist pattern (roving `tabIndex`,
  `aria-selected`, `aria-controls`/`aria-labelledby`, keyboard handler).
- **Performance / motion playbook:** three.js + animejs load via
  dynamic `import()` after first paint (double-rAF + idle); DPR fixed
  at `min(devicePixelRatio, 2)`; frame loop renders nothing when
  off-screen (`IntersectionObserver`), hidden, paused, or under
  reduced motion (one still frame); UI `ticking()` clock idles the
  anime engine to sleep after 6 s without input; `InfiniteCards`
  pauses off-screen/hidden/hover. One exception: SOTA-04.
- **Error handling:** Engine beat failures surface as HUD notes keeping
  the last good frame; WebGL probe mirrors three's precision fallback
  and degrades to the static hero; SAB probe fails visibly rather than
  silently falling back (pinned by `apps/example/tests/sabProbe.test.tsx`).
- **Conventions:** Biome clean; framer-motion excluded (guard green);
  Rspress docs build green inside turbo build; TS-only guard green;
  template/example `emp-config.ts` byte-identical (parity maintained).

## Findings register

### SOTA-01 — medium — FIX — browser-proof Engine test can pass without exercising the Engine

`tools/browser-proof/playwright.config.ts` sets no Chromium launch
args. In headless environments without a GPU, WebGL is unavailable and
`v03.spec.ts`'s Engine test takes its static-fallback branch and
passes — the pooled Engine at the design point is never exercised.
Evidence: WS5 run on `e823663` produced
`artifacts/engine-receipt.json` = `static-fallback (no WebGL in this
browser)`; the same build under SwiftShader flags reports WebGL 2.0
and live pool beats (see battery). Fix: add SwiftShader launch options
+ the full Chromium build (`channel: "chromium"`) to the proof config.
Second defect found while fixing: the test branched on the static
hero's *visibility*, but the hero is also the loading placeholder —
so it recorded "static-fallback" racily even on WebGL-capable
browsers. The test now waits for a terminal state (HUD beat or the
hero's settled no-WebGL/failed message) before branching. After the
fix the receipt is a real HUD capture (pool beats + fallback toggle
exercised, zero console errors). → SPE-47532.

### SOTA-02 — medium — FIX — jsx-runtime shim retained past its documented deletion condition

`apps/example/emp-config.ts` (and its byte-identical template copy)
aliases `react/jsx-runtime` to `src/jsx-runtime-shim.ts`. The in-code
v0.3 note states the shim is expected to be a no-op with React bundled
and instructs: delete it once the host build + browser proof confirm
native jsx-runtime works. WS5 supplied that host proof on `e823663`
(React 19.3.1 bundled; all browser proofs green). Fix: remove the
plugin block + both shim files, re-run the full battery + browser
proofs. → SPE-47533.

### SOTA-03 — low — FIX — tracked runtime artifacts

`.planning/.write-probe` (24-byte probe file) and `.swarm/events.jsonl`
(17,987-byte runtime engagement log, 59 events) are tracked in git;
both landed with PR #15. Neither is source. Fix: `git rm` both and
gitignore `.swarm/` + the probe file. → SPE-47534.

### SOTA-04 — low — FIX — Engine HUD interval re-renders while idle

`apps/example/src/engine/Engine.tsx`: the frame loop guards
`!visible || document.hidden` and `controls.paused`, but the HUD
`setInterval(pushHud, 500)` calls `setHud` with a fresh telemetry
object unconditionally — a React re-render every 500 ms while paused,
hidden, or off-screen, against the render-nothing-while-idle rule.
Fix: guard `pushHud` on the same conditions. → SPE-47534.

### SOTA-05 — low — ACCEPT-WITH-REASON — Biome config deprecation info

`biome check` reports one info: `linter.rules.recommended` in
`biome.json` is deprecated in favour of `preset`, removed in the next
Biome major. Reason: Biome is pinned at 2.6.10, the check exits 0, and
the migration belongs with the next Biome major upgrade, not an audit
drive-by. Revisit when Biome is bumped.

### SOTA-06 — low — FIX — no committed test renders the showcase composition

`apps/example/tests/` covers the field scheduler, SAB probe, table,
form, virtual list and the multithreading demo, but nothing renders
`HomePage`/`ShowcasePage` — the Phase 3/4 composition surface itself
(hero, UI ports, Engine section) has no smoke test. Fix: add a jsdom
render smoke test for the landing composition. → SPE-47534.

### SOTA-07 — medium — FIX — landing page has two `<h1>`s; the wordmark's authored styles are dead

`apps/example/src/pages/HomePage.tsx` rendered both the wordmark
("Katalyst") and the title ("The engine under the framework") as
`<h1>` — every other page in the app has exactly one. Worse, the
wordmark's authored styles were dead code: `.landing-wordmark`
declares 1.1rem / 600, but `.content h1` (specificity 0,1,1) beats
the single class (0,1,0), so a real-browser probe on `e823663`
measured the wordmark at 57.6px / 700 — a second giant heading, not
the small letterspaced wordmark the CSS intends. Fix: wordmark
becomes a `<p>` and its rule is scoped to `.content .landing-wordmark`
so the authored 1.1rem / 600 / uppercase design actually applies;
the title remains the page's sole `<h1>` at unchanged size. Applied
to the example and the create-katalyst template copy (parity).
Verified by computed-style probe after the fix and by the SOTA-06
smoke test (asserts exactly one level-1 heading). Note: CI caught
what a turbo-cached local run missed — create-katalyst's
`scaffold.test.ts` pinned the old `<h1>` markup; the assertion was
updated to the corrected element (same pin, new markup) and the
suites re-run uncached. → SPE-47534.

## Remediation

- **PR #19** — SOTA-02 (jsx-runtime shim removal, example + template)
  plus the WS4 `.planning/STATE.md` v0.3 tracking correction.
  Gate: all CI green (build 22/24, scaffold-proof, no-js-guard,
  motion-engine-guard) **and** Muse Code Review verdict check run
  "Muse review 5/5 — 0 findings"; the review driver auto-merged it.
  Merge commit `413ddcb`. Linear SPE-47533 → Done.
- **The PR carrying this register** — SOTA-01 (SwiftShader launch
  options in the browser-proof config), SOTA-03 (tracked runtime
  artifacts removed + gitignored), SOTA-04 (HUD interval guard),
  SOTA-06 (landing composition smoke test), SOTA-07 (wordmark <h1> demotion + CSS specificity fix, example + template). Gate: same rule —
  all-green CI plus Muse Code Review 5/5 if the review engages.
  Linear SPE-47532 / SPE-47534 → Done on merge, with the PR number
  and merge commit recorded in their closing comments.
- SOTA-05 stands as ACCEPT-WITH-REASON; no code change.

## Unverified

- Engine frame-holding on real GPU hardware: headless SwiftShader is
  software rendering; the pooled-beat receipt above is the strongest
  evidence available in this environment.
- Live Vercel deployment: by locked HITL decision the proof is
  build-output verification + recipe only; no live deploy was audited.

# Phase 1 (v0.2) — Spikes & Foundations: Summary

Linear: SPE-46316 (phase), SPE-46317…SPE-46322 (plans).
Branch: `v0.2/phase-1-foundations`. Status: **COMPLETE** (2026-12-08),
pending the PR merge gate (Muse Review 5/5 + green CI).

## Outcome

Every foundation the rest of v0.2 builds on is in place, in
`apps/example` and the create-katalyst template (byte-identical
throughout): EMP loads a TypeScript config; the brand exists as a
real asset package; Anybody is the default font; Tailwind v4 runs
through PostCSS with the shared brand-token layer; the scaffold
proof runs as TypeScript under Deno. The phase's headline result
came from its first real-browser run: **the production build did
not boot in a browser at all** — three defects, invisible to every
v0.1 proof (curl, grep, Deno), blocked it. All three are fixed,
and the Web Worker + WASM backend is now proven in Chromium.

A first commit on the branch (`5e85d03`) added the Muse
Review caller workflow (ADR-0021 standard, mirrored byte-identical
from the sibling repos) — the repo had no review check, and the
v0.2 merge gate requires it.

## Per-plan evidence

### SPE-46317 — EMP TS-config spike (commit `1203b7e`)

- Verdict: **YES** — EMP 4.0.1 loads `emp-config.ts`. Scratch-copy
  spike built exit 0 under Node/pnpm and `deno task build`;
  research note in `.planning/research/EMP-TS-CONFIG.md`.
- Converted `apps/example` + template configs to TS; updated the
  two hardcoded expectations (create-katalyst plan tests, scaffold
  script). Example build/typecheck + 60/60 CLI tests green.

### SPE-46318 — Real-browser WASM proof (commit `103bdaa`)

- Harness: `tools/browser-proof/` (Playwright, standalone by
  design — browser download + unpkg dependence keep it out of
  CI). Serves the production dist and asserts on the rendered
  demo. Full write-up: `.planning/research/REAL-BROWSER-PROOF.md`.
- Verdict: **worker backend proven** — heavy `sort.asc` (1M):
  `status: success`, backend **worker**, checksum 474.000;
  light `map.square`: fallback by routing design; zero console
  errors (Chromium 143).
- The three defects it exposed, all fixed in this commit:
  1. `frameworkLib` used the bare-directory string form, from
     which @empjs/share builds a 404 URL
     (`dist/.production.umd.js`); now the `{ dev, prod }` object
     form naming the real `runtime[.development].umd.js` files.
  2. @empjs/share maps `react/jsx-runtime` to the
     EMP_ADAPTER_REACT global, whose libs-18 UMD has no
     jsx-runtime exports — every component crashed on first
     render. Now aliased to `src/jsx-runtime-shim.ts` (jsx/jsxs
     over the shared React).
  3. `empRuntime.runtimeLib` externalised the federation
     runtime to a page global that cannot exist inside Web
     Workers — all 8 pool workers died at module evaluation.
     Removed; the federation runtime now bundles per entry. The
     multithreading worker entry also installs a bare-object
     `window` stand-in for the share runtime's deferred startup
     (narrowed from a global-scope alias in the PR review round).
- The commit also cleared the repo's pre-existing biome baseline
  in touched files (bootstrap non-null assertion, plan-test
  optional chain, unused config param, planning-doc formats):
  `pnpm check` is green repo-wide for the first time.

### SPE-46319 — Logo assets (commit `b8664cf`)

- `packages/brand/` is the brand source of truth: the
  AI-generated `katalyst-logo-source.webp` + `derive.py`
  (deterministic: crop, flood-fill the rounded-corner triangles
  with the sampled charcoal — zero near-white pixels remain —
  Lanczos icon set 512/192/180/32/16, multi-size favicon.ico,
  Anybody lockups light/dark/on-charcoal). Tokens: charcoal
  #1d1e22, green #10b050, accent #1cc05d.
- Wired into app + template: `public/icons/*.png` linked from
  the EMP `html` config (a `public/favicon.ico` collides with
  EMP's own emission — `html.favicon` points at
  `src/assets/brand/favicon.ico` instead), title "Katalyst",
  header lockup in the root-layout nav. Dist favicon verified
  byte-identical to the derived ICO.

### SPE-46320 — Anybody font layer (commit `04a06f8`)

- Anybody self-hosted as one variable woff2 (wght 100–900,
  wdth 50–150) in `src/assets/fonts/`, `@font-face` in
  `fonts.css`; variables mirror spectrumwebco-marketing
  (`--font-anybody` → display/sans/mono). Body, code and the
  header wordmark consume the vars.
- Geist removed entirely: six static woff2, its faces/stacks,
  and the vestigial `geist` npm dep (nothing imported it; it
  dragged a `next` peer into the lockfile). Built CSS carries
  the variable layer; zero Geist strings in dist output.

### SPE-46321 — Tailwind via PostCSS (commit `b72b51f`)

- Local EMP plugin `katalyst-tailwind-postcss` adds
  postcss-loader + @tailwindcss/postcss (4.3.5; postcss 8.5.34,
  postcss-loader 8.2.2, exact pins) to EMP's native css rule —
  no Vite plugin, no postcss.config.
- `@theme` token layer in `src/App.css`: brand colours, Anybody
  families, motion-playbook durations on the
  `--transition-duration-*` namespace (micro 160 / ui 320 /
  entrance 750 ms). Proof: the demo's Re-run buttons use
  `bg-katalyst` / `hover:bg-katalyst-accent` / `duration-ui`;
  the utilities and tokens are present in the production CSS.
  Builds green under Node and `deno task build`.
- biome.json (+ template root copy) gained
  `css.parser.tailwindDirectives` so Biome parses `@theme`.

### SPE-46322 — test-scaffold → TS under Deno (commit `f92a888`)

- `scripts/test-scaffold.mjs` → `test-scaffold.ts` (git rename,
  80%), run via `deno run` with the repo permission set; CI's
  scaffold-proof job gained `denoland/setup-deno` (2.9.6).
  Steps/assertions/receipts/exit codes identical; one recorded
  substitution: CLI spawned as `node <cliPath>` (under Deno,
  `process.execPath` is the Deno binary).
- First run of the converted proof caught the template-root
  biome.json missing `tailwindDirectives` (scaffolded projects
  failed lint on `@theme`) — fixed in this commit; the proof
  then passed end-to-end.

## Final verification (branch tip, before PR)

- `turbo run build lint typecheck test --force`: **31/31 tasks,
  exit 0**.
- `pnpm check` (biome): **exit 0** (153 files).
- Vite presence in workspace package.jsons + configs: **0**.
- `apps/example` `deno task build`: **exit 0**.
- Playwright browser proof: **passed** (worker backend,
  checksum 474.000, zero console errors).
- Scaffold proof via the Deno TS script: **PASSED** (scaffold →
  install → build/lint/typecheck/test all exit 0).

## Known follow-ups (not this phase)

- `apps/start-spike` still carries the broken frameworkLib /
  runtimeLib combination (dead spike; deleted in Phase 6).
- Apps scaffolded before this phase (incl. the v0.1 Portfolio)
  carry the pre-fix emp-config; they pick up the fixes when
  next re-scaffolded or touched.

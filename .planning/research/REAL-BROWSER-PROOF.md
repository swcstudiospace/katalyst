# Real-browser proof of the production build (SPE-46318)

Date: 2026-12-08. Harness: `tools/browser-proof/` (Playwright +
Chromium, standalone — see its README for why it is not a CI gate).
Verdict: **the Web Worker + WASM backend works in a real browser**
— and the production build did not boot in one at all until three
defects, all invisible to the v0.1 curl/grep/Deno proofs, were
found and fixed.

## The proof

Serving the production `apps/example/dist` and opening
`/multithreading` in Chromium 143 (headless):

| Run                                  | Result                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------- |
| Heavy `sort.asc`, 1,000,000 elements | `status: success`, **backend: worker**, ~250–510 ms, checksum `474.000` |
| Light `map.square`, 100,003 elements | `status: success`, backend: fallback (by routing design), ~7 ms         |
| Console / page errors                | none                                                                    |

Receipt: `tools/browser-proof/artifacts/receipt.json` (regenerated
per run, gitignored).

## Defect 1 — the framework lib URL 404s

The generated `index.html` loaded
`https://unpkg.com/@empjs/libs-18@0.0.1/dist/.production.umd.js`,
which does not exist (the package ships `runtime.umd.js` and
`runtime.development.umd.js`), so `EMP_ADAPTER_REACT` was never
defined and the app rendered nothing. Cause: with the string form
of `framework`, @empjs/share's `getRuntimeLib` builds
`<frameworkLib>/<entry>.<mode>.umd.js` and its entry segment stays
empty. Fix (in `emp-config.ts`, app + template): pass
`frameworkLib` in its `{ dev, prod }` object form, naming the real
files.

## Defect 2 — no jsx-runtime behind the share global

@empjs/plugin-react compiles JSX with the automatic runtime;
@empjs/share maps `react/jsx-runtime` to the `EMP_ADAPTER_REACT`
global; the libs-18 UMD behind that global exposes only
`{ React, ReactDOM }` — no `jsx`/`jsxs` — so every component
crashed on first render with `(0, jsx) is not a function`. Fix:
`emp-config.ts` drops the two jsx-runtime externals the share
plugin sets and aliases both requests to
`src/jsx-runtime-shim.ts`, which implements jsx/jsxs over the
shared React instance (React 18's jsx-runtime is createElement
plus key extraction).

## Defect 3 — the external MF runtime cannot exist in workers

With `empRuntime.runtimeLib` set, @empjs/share externalises
`@module-federation/runtime` to the `EMP_SHARE_RUNTIME` page
global (installed by a script tag). Rspack injects the federation
runtime into every entry, Web Worker entries included, so all 8
pool workers died at module evaluation with
`EMP_SHARE_RUNTIME is not defined` and heavy kernels never ran.
Fix: `empRuntime` no longer sets `runtimeLib` — no MF externals
are set and the federation runtime is bundled per entry, making
page and workers self-contained. The framework lib stays an
external CDN UMD, as EMP intends. Follow-on: @empjs/share's
bundled runtime then reads a bare `window` global while starting
in workers (workers expose `self`); `worker-entry.ts` in
@swcstudio/multithreading now installs a bare-object `window`
stand-in before that deferred startup runs (deliberately not
the worker global scope — see the comment in worker-entry.ts;
narrowed during the PR #9 review round).

## Notes

- All three fixes live in `apps/example` + the create-katalyst
  template (byte-identical), plus the one worker-entry shim in
  the multithreading package.
- The same broken frameworkLib/runtimeLib combination still sits
  in `apps/start-spike` (dead spike, deleted in Phase 6) and in
  apps scaffolded before this fix, including the v0.1 Portfolio —
  they need the same emp-config update when next touched.

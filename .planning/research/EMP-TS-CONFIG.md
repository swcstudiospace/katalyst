# EMP TS-config spike (SPE-46317)

**Question:** Can EMP 4.0.1 load `emp-config.ts` instead of
`emp-config.js`?

**Verdict: YES.** EMP 4.0.1 loads a TypeScript config under both the
Node toolchain and Deno (the runtime of record). The example app and
the create-katalyst template config are converted to
`emp-config.ts` in this phase; the remaining JS configs
(`apps/start-spike`, `apps/start-rsbuild`) keep their Phase 6
dispositions (SPE-46350), which now convert rather than except.

## Method

A scratch copy of `apps/example` was created as
`apps/emp-ts-spike` (workspace member, package renamed), with the
config content byte-identical to `apps/example/emp-config.js`:

1. Baseline: `pnpm --filter @swcstudio/emp-ts-spike build` with
   `emp-config.js` — exit 0 (the copy is a faithful stand-in).
2. `mv emp-config.js emp-config.ts`, same command — **exit 0**
   ("Built in 1.83 s"). EMP's config loader resolves and transpiles
   the `.ts` config with no additional tooling in the app.
3. Deno form: `deno task build` in the scratch app (the
   granular-permission `deno run … npm:@empjs/cli@4.0.1/emp build`
   task from `deno.json`), dist removed first — **exit 0**
   ("Built in 1.17 s").

The scratch app was deleted after the verdict; nothing from it is
committed.

## Environment note (baseline honesty)

The first baseline builds in this checkout failed with
`Can't resolve '@swcstudio/multithreading'` from
`packages/react/dist`. Root cause was environmental, not code: the
multithreading package's `dist/` had not been built in this
checkout, and Rspack's persistent cache
(`apps/example/node_modules/.cache/rspack`) had recorded the failed
resolution. A full `pnpm build` plus clearing that cache restored a
green baseline (example build exit 0) before the spike ran. No repo
files were changed by the diagnosis.

## Conversion applied (this phase)

- `apps/example/emp-config.js` → `emp-config.ts` (content unchanged;
  it was already type-compatible ESM).
- `packages/create-katalyst/template/app/emp-config.js` →
  `emp-config.ts` (the template config is byte-identical to the
  example's; the scaffold plan walks the template tree, so the
  rename flows into generated projects automatically).
- Hardcoded expectations updated: `packages/create-katalyst/tests/
  plan.test.ts` and the scaffold-proof assertion list in
  `packages/create-katalyst/scripts/test-scaffold.mjs` now expect
  `emp-config.ts`.

## Evidence

- EMP `@empjs/cli` 4.0.1 (pinned), Node v24.18.0, Deno 2.9.6.
- Scratch JS-config build: exit 0. Scratch TS-config build
  (Node/pnpm): exit 0. Scratch TS-config build (Deno task): exit 0.
- Post-conversion verification is recorded in the Phase 1 SUMMARY
  (example build + `deno task build` + scaffold proof on the
  converted template).

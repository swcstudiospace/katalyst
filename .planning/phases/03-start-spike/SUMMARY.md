# Phase 3 — TanStack Start EMP integration spike (SPE-46104): SUMMARY

Branch: `phase-3-start-spike` (from `phase-2-ecosystem` tip 772dc93).
Nothing merged to main; no remote (GitHub home still Ove's decision).

## Verdict

**FAILS — TanStack Start cannot be integrated into EMP 4.0.1.**
Full evidence: `.planning/research/START-SPIKE.md`. Root cause:
Start's Rsbuild integration is an environments-and-transforms
program (two build environments, a server-function compiler
transform, plugin-generated virtual modules, dev-server lifecycle
hooks). EMP 4.0.1's entire plugin surface is
`{ name, rsConfig(store) }` over a single web compilation — none of
the four requirements exist there. The pre-agreed fallback is
proven working instead, including under Deno (runtime of record).

## Per-plan receipts

### SPE-46105 — Adapt the Rsbuild plugin to EMP's chain

- Spike app `apps/start-spike` created (apps/example untouched);
  `@tanstack/react-start` pinned exactly at 1.170.1,
  `@tanstack/react-router` 1.171.0; install exit 0.
- Plugin recon from installed sources: `tanstackStart()`
  (react-start/plugin/rsbuild) delegates to
  `tanStackStartRsbuild()` in `@tanstack/start-plugin-core` — an
  Rsbuild-environment program (environments via
  `api.modifyRsbuildConfig`, compiler via `api.transform`,
  dev-server middleware via `api.onBeforeStartDevServer`), not
  Rspack plugins. EMP plugin type verified in
  `@empjs/cli/dist/types/plugin.d.ts`: exactly
  `{ name, rsConfig(store) }`.
- Attempt 1 (Rsbuild plugin directly in EMP's plugins array):
  `pnpm build` exit 1 — `TypeError: t.rsConfig is not a function`.
- Attempt 2 (EMP-shaped local plugin `plugin-start.js` carrying
  `TanStackRouterGeneratorRspack` + `TanStackRouterCodeSplitterRspack`):
  `pnpm build` exit 1 — `ERROR in node:async_hooks ... Reading from
  "node:async_hooks" is not handled by plugins (Unhandled scheme)`;
  provenance greps to
  `@tanstack/start-server-core@1.169.46/.../internal-request-response.js:3`.
  Same root cause at a deeper level → line stopped per timebox
  discipline. Reproduced after close-out hygiene via
  `pnpm build:spike`: exit 1, same error.
- What does work in EMP's chain: the router layer (route generation
  exit 0; both router Rspack plugins load and apply).

### SPE-46106 — Feature proof inside the EMP app

- No Start feature is reachable inside EMP (the wiring does not
  build). Negative evidence gathered instead:
  - Direct in-process server-function call under Rstest: exit 1,
    `No Start context found in AsyncLocalStorage` — server
    functions only execute inside the runtime's request context.
  - Real server entry driven in-process: first
    `ERR_PACKAGE_IMPORT_NOT_DEFINED` (the `#tanstack-*` virtual
    modules exist only as plugin output; spike reproduced the two
    app-owned ones and stubbed the two compiler-owned ones in
    `tests/doubles/`), then failure on the next plugin-owned
    module, `tanstack-start-manifest:v` (client-build manifest).
  - The smoke test is committed as `it.skip` with the blocker
    chain documented in the test file.
- SSR/streaming inside EMP: not reachable (no server bundle, no
  dev-server hook; EMP's HTML plugin owns the document, Start
  requires its shellComponent to own it). Deno for the EMP path:
  moot — answered for the fallback below.

### SPE-46108 — Fallback: standalone Rsbuild app (required, verdict FAILS)

- `apps/start-rsbuild`: `rsbuild.config.ts` =
  `[pluginReact(), tanstackStart()]`; `@rsbuild/core` 2.3.8,
  `@rsbuild/plugin-react` 2.1.1, `srvx` 1.0.8 pinned; install
  exit 0. The plugin generates `src/routeTree.gen.ts` itself.
- `pnpm build` exit 0 — client env 265.3 kB, ssr env 767.6 kB
  (`dist/server/index.js` 686.6 kB).
- Node serve (`node server.mjs`, srvx host): `curl
  http://localhost:3210/` → HTTP 200; body contains
  `<main><h1>Katalyst x TanStack Start — EMP spike</h1><p>Hello from the server (TanStack Start server function)</p></main>`
  — server function executed during SSR; React streaming markers
  and `ssr:!0` loader payload present.
- Deno serve (identical `server.mjs`, `deno run -A`, Deno 2.9.6):
  `curl http://localhost:3211/` → HTTP 200, same server-rendered
  content. **The fallback runs under the runtime of record.**
- App checks: biome lint exit 0, tsc exit 0, rstest 1 passed.

### SPE-46107 — Timebox report

- `.planning/research/START-SPIKE.md`: recon, mapping table, both
  attempts with exact errors, SPE-46106 evidence chain, SPE-46108
  receipts, verdict.
- `docs/DECISIONS.md`: TanStack Start moved from Defer to the
  verdict (Exclude from EMP; Include as standalone Rsbuild app);
  Vite row updated — the guardrail is now a package-presence
  check. **Vite finding:** Start does NOT install Vite (optional
  peer only): `grep -cE "^ vite@" pnpm-lock.yaml` = 0, no `vite@*`
  package directory; the 23 lockfile string hits are peer-spec
  metadata plus `vitefu@1.1.4` (real dep of start-plugin-core,
  its vite peer unresolved).
- `.planning/STATE.md`: Phase 3 marked COMPLETE with the verdict.

## Final verification (branch tip)

| Check                            | Result                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------- |
| `pnpm install`                   | exit 0                                                                          |
| `turbo build`                    | exit 0 (5/5 tasks)                                                              |
| `turbo lint`                     | exit 0 (6 tasks)                                                                |
| `turbo typecheck`                | exit 0 (6 tasks)                                                                |
| `turbo test`                     | exit 0 (core 3, ai 2, start-rsbuild 1 passed; start-spike 1 skipped-documented) |
| root `biome check .`             | exit 0 (83 files, 2 pre-existing apps/example warnings)                         |
| Vite package presence            | 0 lockfile package lines, 0 package dirs                                        |
| `apps/example` `deno task build` | exit 0                                                                          |
| Spike repro `pnpm build:spike`   | exit 1, `node:async_hooks` error (the evidence, by design)                      |

Phases 1–2 surfaces (apps/example, packages/*) remain green.

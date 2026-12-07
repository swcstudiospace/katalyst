# @swcstudio/start-spike

Phase 3 spike app (SPE-46104): the attempt to host TanStack Start
inside an EMP app. **Verdict: FAILS** — full evidence, both attempts
and the root cause are recorded in
`.planning/research/START-SPIKE.md`.

The app is kept in its final experimental state for inspection:

- `emp-config.js` + `plugin-start.js` — Attempt 2: an EMP-shaped
  plugin carrying the portable TanStack Router Rspack plugins.
  Reproduce with `pnpm build:spike` (the script is named
  `build:spike`, not `build`, so the monorepo pipeline stays green;
  running it reproduces the `node:async_hooks` compile failure
  exactly).
- Attempt 1 (the Rsbuild `tanstackStart()` plugin placed directly
  in EMP's plugin array, failing with `t.rsConfig is not a
  function`) is documented in the spike report.
- `tests/` — the in-process server-runtime test is committed as
  `it.skip` with the three-link blocker chain (AsyncLocalStorage
  context → `#tanstack-*` virtual modules → `tanstack-start-manifest:v`)
  documented in the file; `tests/doubles/` holds the virtual-module
  doubles the attempt used.

The working Start integration is `apps/start-rsbuild` (SPE-46108).

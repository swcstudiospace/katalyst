# @swcstudio/start-rsbuild

The supported TanStack Start path for Katalyst: a standalone
Rsbuild application in the Turborepo, federated with the EMP apps.

## Why standalone

Integrating `@tanstack/react-start` into EMP 4.0.1 was attempted
in v0.1 Phase 3 and **fails**: Start's Rsbuild integration needs an
environments model, a server-function compiler transform,
plugin-generated virtual modules and dev-server lifecycle hooks;
EMP's plugin surface is `{ name, rsConfig(store) }` over a single
web compilation. Evidence:
[`.planning/research/START-SPIKE.md`](../../.planning/research/START-SPIKE.md)
and the TanStack Start entry in
[`docs/DECISIONS.md`](../../docs/DECISIONS.md).

## Run

```sh
pnpm --filter @swcstudio/start-rsbuild dev    # Rsbuild dev (SSR)
pnpm --filter @swcstudio/start-rsbuild build  # production build
pnpm --filter @swcstudio/start-rsbuild start  # node --experimental-strip-types server.ts
```

`server.ts` is TypeScript run directly under Node's strip-types
mode (and under Deno); there is no hand-written JS in this app
(v0.2 TS-only guard).

## Layout

- `server.ts` — srvx server entry (SSR + streaming).
- `src/server-fns.ts` — TanStack Start server functions.
- `src/router.tsx`, `src/routes/` — code-based router tree.
- `rsbuild.config.ts` — `@tanstack/react-start/plugin/rsbuild`
  wiring (the official Rsbuild path EMP cannot host).

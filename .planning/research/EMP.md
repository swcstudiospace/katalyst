# Research — EMP ground truth

Researched 2026-12-08 from empjs.dev, the empjs/emp repo and npm.

## What EMP is

EMP is a **micro-frontend build system**, not a general React app
framework. It wraps Rspack with Module Federation and provides a build
orchestrator, a dev server and framework plugins. It supplies the
federation/build shell only: **no routing, no SSR, no server functions,
no data layer** — those must come from TanStack/other layers.

- Layers: `@empjs/cli` (orchestration, dev server, commands),
  `@empjs/share` (Module Federation runtime wrapper, CDN framework
  loading), framework plugins (`@empjs/plugin-react` for React 16-19,
  Vue equivalents), cross-framework bridges.
- Config: a single `emp.config.ts` using `defineConfig` from
  `@empjs/cli`; plugins implement an `rsConfig()` method that modifies
  the Rspack chain. This is EMP's own chain — it is **not** Rsbuild,
  which matters for the TanStack Start spike (Phase 3).
- EMP 3.0 branding: rebuilt on Rspack + new Module Federation, with
  ESM/ImportMap customisation, multi-page and remote-debugging modes.
  Its stated stack (Rspack, SWC, LightningCSS, Biome) is already
  Biome-aligned.

## Version split — pin carefully

- Docs site: EMP **3.0**.
- `@empjs/cli` on npm/jsDelivr: **3.12.3**.
- `@empjs/share`: **4.0.1**, and v4 has moved to official **Module
  Federation 2.x** (`@module-federation/rspack`, `/runtime`, `/sdk`)
  while keeping the `pluginRspackEmpShare(...)` API, so existing
  `emp.config.ts` files do not need rewriting.
- Node floor for the v4 line: `^20.19.0 || >=22.12.0`.

**Decision for Katalyst:** build on the v4 `@empjs/share` / MF 2.x line
and lock it in the lockfile. Do not mix 3.x docs with 4.x packages.

## Create flow and fresh base

```
npm create emp@latest    # templates: react (React 18), vue3, vue2, optional TS
emp dev | emp build | emp serve | emp build --analyze
```

Fresh React base contains: `package.json`, `emp.config.ts`,
`tsconfig.json` (extends `@empjs/cli/tsconfig/react`), `src/index.html`,
`src/index.tsx`, `src/bootstrap.tsx` (the async Module Federation
bootstrap boundary), `src/App.tsx`, `src/style.css`, `src/global.d.ts`.
Minimal config:

```ts
import { defineConfig } from '@empjs/cli'
import pluginReact from '@empjs/plugin-react'
export default defineConfig((store) => ({ plugins: [pluginReact()] }))
```

## Implications

- Katalyst = EMP shell + TanStack routing/data + Rstack library/test
  tooling + Turborepo orchestration. EMP alone is never the framework.
- The EMP-vs-Rsbuild seam must be explicit: EMP drives federated apps,
  Rsbuild/Rslib drive libraries (and the Start fallback app). Never both
  driving the same app's build.
- The Phase 1 Deno spike must prove `emp` CLI execution under Deno's
  Node-compat layer, since EMP declares Node engines.

# TanStack Start inside EMP — integration spike (SPE-46104)

Status: IN PROGRESS. Verdict lands at the end of this document.
Spike app: `apps/start-spike` (new app; `apps/example` untouched).
Pins: `@tanstack/react-start` **1.170.1**, `@tanstack/react-router`
1.171.0, `@tanstack/start-plugin-core` 1.173.1 (transitive),
`@rsbuild/core` 2.3.8 (auto-installed optional peer of react-start),
EMP 4.0.1, React 18.

## Critical finding — the Vite question (checked first)

`@tanstack/react-start@1.170.1` declares `vite: >=8.0.0` as an
**optional** peer (`peerDependenciesMeta.vite.optional = true`), and
`@rsbuild/core` likewise. After `pnpm install` (exit 0):

- `grep -c vite pnpm-lock.yaml` = **23** (was 0 in Phases 1–2). Every
  hit is metadata, not a package: peer-dependency *spec strings* in
  other packages' records, plus `vitefu@1.1.4`.
- `grep -cE "^  vite@" pnpm-lock.yaml` = **0** and there is no
  `vite@*` directory in `node_modules/.pnpm`: **the vite package
  itself is NOT installed or resolved anywhere in the tree.**
- `vitefu@1.1.4` is a real dependency of `@tanstack/start-plugin-core`
  itself (its package.json lists `vitefu: ^1.1.3`). vitefu is a tiny
  Vite-plugin-authoring utility; its own vite peer is optional and
  unresolved here (`vitefu@1.1.4: {}` in the lockfile snapshots — no
  dependencies bound).
- Consequence for the standing guardrail: the Phase 1/2 check
  `grep -c vite` stops being a usable signal the moment Start enters
  the tree (23 metadata hits, 0 packages). The correct check is
  package presence: `grep -cE "^  vite@" pnpm-lock.yaml` = 0 and no
  `node_modules/.pnpm/vite@*`. Recorded in docs/DECISIONS.md.

## Recon — what the Rsbuild plugin actually registers

`@tanstack/react-start/plugin/rsbuild` (`tanstackStart()`) is a thin
wrapper: it builds `corePluginOpts` and delegates to
`tanStackStartRsbuild()` in `@tanstack/start-plugin-core/rsbuild`.
That core (dist/esm/rsbuild/, ~116 KB) is an **Rsbuild-environment
program**, not a set of Rspack plugins:

| Piece (source file) | Mechanism | EMP equivalent |
| --- | --- | --- |
| Two compilations: `environments: { client, server }` injected via `api.modifyRsbuildConfig` (plugin.js, planning.js) | Rsbuild environments API; server env is a node-target compilation with its own entry/output | **None.** EMP builds one web compilation per app |
| Start compiler: server-fn splitting, import-protection metadata (`start-compiler-host.js`) | `api.transform()` — Rsbuild loader-pipeline hook, `enforce: "post"`, plus a metadata loader tapped into `NormalModule` compilation hooks, keyed **per environment** (client build strips handlers to RPC stubs; server build keeps them) | **None.** EMP has no transform-pipeline hook; its SWC rules are owned by @empjs/plugin-react |
| Router generation + code splitting (`start-router-plugin.js`) | Plain Rspack plugins `TanStackRouterGeneratorRspack` / `TanStackRouterCodeSplitterRspack` from `@tanstack/router-plugin/rspack`, appended per environment via `api.modifyRspackConfig` | **Portable in principle** — EMP plugins can add Rspack plugins via `store.chain.plugin(name).use(...)` |
| Virtual modules: client entry, server entry, start entry, server-fn manifest/resolver (`virtual-modules.js`) | `rspack.experiments.VirtualModulesPlugin`, one instance per environment | Partially portable (Rspack built-in), but the module contents reference per-environment state |
| Dev SSR + server-fn HTTP handling (`server-middleware.js`) | `api.onBeforeStartDevServer` — Rsbuild dev-server lifecycle hook; loads the server-environment bundle and answers requests | **None.** EMP plugin type is exactly `{ name, rsConfig(store) }` (@empjs/cli dist/types/plugin.d.ts); no dev-server hook exists |
| Post-build assembly (`post-build.js`, `normalized-client-build.js`) | `api.onAfterBuild` / `api.onAfterEnvironmentCompile` lifecycle hooks | **None** in the EMP plugin surface |
| Import protection (`import-protection.js`) | Rspack plugin + loader via `api.modifyRspackConfig` | Portable in principle |

EMP plugin contract (verified in @empjs/cli 4.0.1,
`dist/types/plugin.d.ts`): `EMP3PluginType = { name: string,
rsConfig: (store: GlobalStore) => Promise<void> }`. The store exposes
one `chain` (rspack-chain) for the app's single web compilation.
There is no second compilation, no environment concept, no transform
hook and no dev-server lifecycle hook to map the rows marked "None"
onto.

Also verified standalone: route generation is NOT the blocker.
`@tanstack/router-generator` 1.169.1 run directly
(`apps/start-spike/scripts/gen-routes.mjs`) produced
`src/routeTree.gen.ts`, exit 0.

## Attempts log

(Each attempt: config, command, exit code, exact error, reading.)

### Attempt 1 — Rsbuild plugin object in EMP's plugins array (SPE-46105)

Config: `apps/start-spike/emp-config.js` with
`plugins: [ReactPlugin(), tanstackStart()]` (tanstackStart from
`@tanstack/react-start/plugin/rsbuild`).
Command: `pnpm build` (`emp build`) in apps/start-spike.
**Exit: 1.** Exact error:

```
TypeError: t.rsConfig is not a function
    at Object.plugins (.../@empjs/cli/dist/59.js:9:5042)
    at Array.map (<anonymous>)
    at Object.setup (.../@empjs/cli/dist/59.js:9:26910)
```

Reading: EMP's plugin runner does
`empOptions.plugins.map(t => t.rsConfig(this.store))` unconditionally —
it never inspects the plugin shape. An Rsbuild plugin
(`{ name, setup(api) }`) has no `rsConfig`, so config load crashes
before any bundling happens. The two plugin systems are not
interchangeable at the container level; any integration must be
hand-built inside an EMP-shaped plugin. (EMP also dumps its minified
bundle source into the error output; the TypeError above is the
operative line.)

### Attempt 2 — EMP-shaped plugin carrying the portable Rspack pieces (SPE-46105)

Config: `apps/start-spike/plugin-start.js` — a local plugin in EMP's
own shape (`{ name, rsConfig(store) }`) that adds
`TanStackRouterGeneratorRspack` + `TanStackRouterCodeSplitterRspack`
(from `@tanstack/router-plugin/rspack`, wrapped in a delegate class
because rspack-chain's `.use()` expects a constructor and unplugin
returns instances) to `store.chain`. `emp-config.js` =
`plugins: [ReactPlugin(), pluginStart()]`. The EMP share plugin is
deliberately omitted in the spike app: it owns an HTML/runtime shell
and Start owns the document, so keeping it would add a second,
unrelated failure axis.
Command: `pnpm build` (`emp build`) in apps/start-spike.
**Exit: 1** — but the build now loads the config, runs both plugins
and starts compiling. Exact error:

```
ERROR in node:async_hooks
  × Module build failed:
    × Reading from "node:async_hooks" is not handled by plugins (Unhandled scheme).
      Rspack supports "data:" and "file:" URIs by default.
      You may need an additional plugin to handle "node:" URIs.
 [EMP]  Failed to compile.
```

Provenance of the import, verified by grep:
`@tanstack/start-server-core@1.169.46/dist/esm/internal-request-response.js:3`
is `import { AsyncLocalStorage } from "node:async_hooks"`. The chain
is: route component → `../server-fns` → `createServerFn` from
`@tanstack/react-start` → start-server-core. In the Rsbuild
integration this graph never reaches the web compiler: the Start
compiler transform (Rsbuild `api.transform`, per environment)
rewrites server-fn modules in the client environment into RPC stubs
keyed to a generated manifest, and start-server-core is only ever
compiled in the node-target server environment, where `node:`
builtins are external by design.

Reading: Attempt 2 fails on the **same root cause** as Attempt 1,
one level deeper. EMP's single web compilation has (a) no second,
node-target environment for the server graph and (b) no compiler
transform to sever the server graph from the client bundle. Adding
`node:` fallbacks/externals to force the web build through would
ship the server handler implementation to the browser and still
produce no server bundle, no SSR and no server-fn endpoint — a
broken artifact, not a partial integration — so that line was not
pursued. Per spike discipline (same root cause twice → stop the
line), the EMP-integration attempts end here.

What demonstrably DOES work inside EMP's chain, for the record:
the router layer. Route generation runs (the generator produced
`src/routeTree.gen.ts`, exit 0, and the generator + code-splitter
Rspack plugins load and apply in EMP's chain — the compile failure
is in module building, downstream of both). Plain TanStack Router
(the Phase 2 integration) was never the problem; it is Start's
server machinery that has no EMP home.

## SPE-46106 — feature proof attempts inside the EMP app

The wiring does not build, so no Start feature can be proven inside
an EMP app. What was proven instead, about the runtime itself:

- **Server functions are runtime-context-bound.** Direct in-process
  call of `getServerMessage()` under Rstest (node env):
  exit 1, `Error: No Start context found in AsyncLocalStorage. Make
  sure you are using the function within the server runtime.`
  (stack: start-storage-context → start-client-core createServerFn).
  Server functions in Start 1.170 only execute inside the server
  handler's AsyncLocalStorage request context.
- **The runtime is inseparable from the plugin's virtual modules.**
  Driving the real server entry (`@tanstack/react-start/server-entry`)
  in-process under Rstest hit, in sequence:
  1. `ERR_PACKAGE_IMPORT_NOT_DEFINED` — the runtime imports
     `#tanstack-router-entry`, `#tanstack-start-entry`,
     `#tanstack-start-plugin-adapters` and
     `#tanstack-start-server-fn-resolver`, which exist only as
     plugin-generated virtual modules. The spike reproduced the two
     app-owned ones faithfully (aliases to `src/router.tsx` /
     `src/start.ts`) and stubbed the two compiler-owned ones
     (`apps/start-spike/tests/doubles/`, aliases in
     `rstest.config.ts`; `output.bundleDependencies: true` was also
     required so Rspack — not Node's loader — resolves them).
  2. With those in place the handler started and then failed on
     the next plugin-owned module: `@tanstack/start-server-core`'s
     router-manifest dynamically imports `tanstack-start-manifest:v`
     — the client-build manifest, generated from the client
     environment's build output. No client environment build exists
     without the plugin, so the chain ends there. (One spike-author
     bug along the way, for honesty: `createStart()` must be called
     in factory form, `createStart(() => ({}))`; the no-arg call
     threw `getOptions is not a function`. Fixed in `src/start.ts`;
     it was not the blocker — the manifest module is.)
  The smoke test is therefore committed as `it.skip` with this
  chain documented in the test file; the working server-function
  proof is delivered by the fallback app over HTTP (SPE-46108).
- **SSR / streaming inside EMP:** not reachable — there is no server
  bundle and no dev-server hook to serve one (EMP plugin type has
  no lifecycle surface; EMP's own HTML plugin owns the document,
  where Start requires its `shellComponent` to own it).
- **Deno:** moot for the EMP path — there is no Start artifact to
  run. The Deno question is answered for the fallback instead
  (SPE-46108): whether the Rsbuild-produced server bundle runs
  under Deno is a material input to the final verdict.

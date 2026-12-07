# Research — Deno runtime-of-record spike (Phase 1, SPE-46096)

Date: 2026-12-08. VPS toolchain: Deno 2.9.6 (`/root/.deno/bin/deno`),
Node v24.18.0, pnpm 11.8.0. Subject: `apps/example` (`@swcstudio/example`,
EMP 4.0.1 — `@empjs/cli` / `@empjs/plugin-react` / `@empjs/share` all
pinned 4.0.1, Rspack 2.2.1, Module Federation 2).

## Verdict: WORKS — no HITL blocker

The EMP CLI executes under the Deno runtime itself (not merely via a
Node shim) for both `build` and `dev`. Deno is viable as runtime of
record for the example app, wired through `apps/example/deno.json`
tasks (Wave 4, SPE-46097).

## Experiments (all run in `apps/example`)

| #   | Command                                                                                                              | Exit   | Result                                                                                                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E1  | `deno task build` (no deno.json; falls back to the package.json script `emp build`)                                  | 0      | Builds green, BUT `deno task` shells out to the `emp` bin shim, whose `#!/usr/bin/env node` shebang runs it under **Node**, not Deno. Green, but it is not Deno-runtime execution — do not cite it as such.                                                                                                                    |
| E2  | `deno run -A npm:@empjs/cli@4.0.1/emp build`                                                                         | 0      | **EMP runs under the Deno runtime.** Full build: dist + `mf-manifest.json` emitted, "Built in 1.06 s". Deno resolves the workspace's pnpm `node_modules` for the app's own deps via Node-compat.                                                                                                                               |
| E3  | `deno run -A npm:@empjs/cli@4.0.1/emp dev` (detached)                                                                | served | Dev server started under Deno: "DevServer Started… ready built in 0.49 s", `curl http://localhost:8000/` → **HTTP 200** with the EMP index.html.                                                                                                                                                                               |
| E5  | `deno run npm:@empjs/cli@4.0.1/emp build` (no permission flags)                                                      | 1      | Fails as expected under Deno's permission model: `NotCapable: Requires env access to "__MINIMATCH_TESTING_PLATFORM__", run again with the --allow-env flag`. The CLI needs broad permissions; this is a flags question, not an incompatibility.                                                                                |
| E6  | `deno run --allow-env --allow-read --allow-write --allow-net --allow-run --allow-sys npm:@empjs/cli@4.0.1/emp build` | 1      | Fails on the Rspack native binding: `Requires ffi access to "…/@rspack/binding-linux-x64-gnu/rspack.linux-x64-gnu.node", run again with the --allow-ffi flag`. (The "Cannot find native binding / npm has a bug" text in that error is the binding loader's generic message — the actual cause is the missing FFI permission.) |
| E7  | E6 + `--allow-ffi`                                                                                                   | 0      | **Granular-permission build green** ("Built in 754 ms"). This is the flag set baked into `deno.json`: `--allow-env --allow-read --allow-write --allow-net --allow-run --allow-sys --allow-ffi`.                                                                                                                                |

Node baseline (for contrast, verified in Wave 1 before the spike):
`pnpm install` exit 0, `emp build` exit 0, `tsc --noEmit` exit 0.

## What this does and does not prove

- Proven: EMP 4.0.1 CLI (build + dev server) executes under Deno 2.9.6's
  Node-compat layer against this repo's pnpm-installed workspace, with
  granular permissions (no `-A` needed once `--allow-ffi` is included).
- Not covered: `emp serve` under Deno (same CLI/runtime path as dev;
  low risk, unverified), HMR behaviour over a long dev session, and
  Windows/macOS Deno behaviour. CI (once a GitHub remote exists) still
  runs the Node route; the Deno route is the local/runtime-of-record
  route until CI gains a Deno job.
- The napi-rs build pipeline (Phases 4–5) stays on Node tooling per the
  locked decision; nothing in this spike changes that.

import { describe, expect, it } from '@rstest/core'

// SKIPPED — evidence in .planning/research/START-SPIKE.md (SPE-46106).
//
// This test would drive the real Start server entry in-process and
// assert that SSR of the index route contains the server function's
// return value. It cannot run without the bundler plugin, for three
// chained reasons, each reproduced during the spike:
//   1. A bare direct call to getServerMessage() throws "No Start
//      context found in AsyncLocalStorage" — server functions only
//      execute inside the server runtime's request context.
//   2. Importing the server entry through Node's loader fails with
//      ERR_PACKAGE_IMPORT_NOT_DEFINED: the runtime imports virtual
//      modules ("#tanstack-router-entry", "#tanstack-start-entry",
//      "#tanstack-start-plugin-adapters",
//      "#tanstack-start-server-fn-resolver") that only the bundler
//      plugin defines. tests/doubles/ + the aliases in
//      rstest.config.ts reproduce those four.
//   3. With the aliases in place the handler starts, then fails on
//      the next plugin-owned virtual module: the client-build
//      manifest, imported as "tanstack-start-manifest:v" by
//      @tanstack/start-server-core's router-manifest — a module
//      whose content is generated from the client environment's
//      build output, which does not exist without the plugin.
// The working proof that a server function returns its value lives
// in the fallback app (apps/start-rsbuild), verified over HTTP.
describe('TanStack Start server runtime (in-process)', () => {
  it.skip("SSRs the index route with the server function's value", async () => {
    const { default: serverEntry } = await import('@tanstack/react-start/server-entry')
    const response = await serverEntry.fetch(new Request('http://localhost/'))
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('Hello from the server (TanStack Start server function)')
  })
})

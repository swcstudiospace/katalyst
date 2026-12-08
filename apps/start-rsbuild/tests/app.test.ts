import { describe, expect, it } from '@rstest/core'

// Module-integrity smoke test for the fallback app. The behavioural
// proof (server function executed during SSR, over HTTP, under both
// Node and Deno) lives in .planning/research/START-SPIKE.md
// (SPE-46108) — server functions cannot be called bare in-process:
// they throw "No Start context found in AsyncLocalStorage" outside
// the server runtime's request context (proven in the spike app).
// What can be asserted here: the app's Start modules load and the
// server function and router factory are constructible.
describe('start-rsbuild app modules', () => {
  it('constructs the server function and the router factory', async () => {
    const { getServerMessage } = await import('../src/server-fns')
    expect(typeof getServerMessage).toBe('function')
    const { getRouter } = await import('../src/router')
    expect(typeof getRouter).toBe('function')
    const router = getRouter()
    expect(router).toBeTruthy()
  })
})

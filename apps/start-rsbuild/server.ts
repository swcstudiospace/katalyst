import { serve } from 'srvx'
import { fetchHandler } from './host'

// Minimal production host for the Rsbuild-built TanStack Start app
// (SPE-46108 fallback; hardened in v0.3 Phase 4): srvx is Start's own
// server library. v0.3 hardening: the handler lives in host.ts
// (traversal-safe static resolution, immutable asset caching), and the
// process drains gracefully on SIGINT/SIGTERM instead of dying mid-flight.
const port: number = Number(process.env.PORT ?? 3210)
const server = serve({ fetch: fetchHandler, port })
await server.ready()
console.log(`start-rsbuild listening on ${server.url ?? `http://localhost:${port}`}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0))
  })
}

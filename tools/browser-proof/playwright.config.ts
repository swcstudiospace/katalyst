import { defineConfig } from '@playwright/test'

/**
 * Browser-proof config (SPE-46318). The webServer serves the example
 * app's production dist via ./server.ts; the build itself is a
 * precondition (run `pnpm build` at the repo root first — the harness's
 * `proof` script does not build, so a stale dist can never pass
 * silently against old output: the README documents the full command
 * sequence).
 */
export default defineConfig({
  testDir: '.',
  testMatch: 'proof.spec.ts',
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node server.ts',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: false,
    timeout: 30_000,
  },
})

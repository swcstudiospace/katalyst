import { defineConfig } from '@playwright/test'

/**
 * Browser-proof config (SPE-46318). The webServer serves the example
 * app's production dist via ./server.ts; the build itself is a
 * precondition (run `pnpm build` at the repo root first — the harness's
 * `proof` script does not build, so a stale dist can never pass
 * silently against old output: the README documents the full command
 * sequence).
 *
 * v0.3: `proof:v03` runs the React-19 boot / Engine HUD / SAB specs;
 * `proof:v03:sab` sets COOP=1 so the server sends the cross-origin
 * isolation headers and the SAB transport is actually exercised.
 */
export default defineConfig({
  testDir: '.',
  testMatch:
    process.env.PROOF_SUITE === 'v03'
      ? 'v03.spec.ts'
      : process.env.PROOF_SUITE === 'scene'
        ? 'scene.spec.ts'
        : process.env.PROOF_SUITE === 'marketing'
          ? 'marketing.spec.ts'
          : process.env.PROOF_SUITE === 'docs'
            ? 'docs.spec.ts'
            : 'proof.spec.ts',
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.LIVE_URL ?? 'http://127.0.0.1:4173',
    screenshot: 'only-on-failure',
    // SOTA-01 (WS5 audit): headless Chromium has no GPU, and without
    // SwiftShader flags WebGL is unavailable — the v03 Engine test
    // then passes through its static-fallback branch without ever
    // exercising the pooled Engine. Angle/SwiftShader gives the
    // headless browser a software WebGL2 context so the Engine path
    // (design point, pool beats, fallback toggle) is really proven.
    // The default headless shell has no GL at all; the full Chromium
    // build (channel chromium, new headless mode) is what can take
    // the SwiftShader flags below.
    channel: 'chromium',
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  // LIVE_URL runs the marketing suite against a deployed site
  // instead of the local server (Phase 4 live verification).
  webServer: process.env.LIVE_URL
    ? undefined
    : {
        command: 'node server.ts',
        url: 'http://127.0.0.1:4173/',
        reuseExistingServer: false,
        timeout: 30_000,
        env: {
          APP_DIR:
            process.env.PROOF_SUITE === 'marketing'
              ? '../../apps/marketing/dist/'
              : '../../apps/example/dist/',
        },
      },
})

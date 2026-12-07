import { defineConfig } from '@rslib/core'

// One lib build, one entry per export condition. The entries share
// the contract modules (types/errors/kernels/routing/fallback) but
// never each other's backend: the browser entry's graph contains no
// native code, and the node entry's graph contains no worker code —
// that separation is what the export conditions promise.
export default defineConfig({
  lib: [
    {
      format: 'esm',
      syntax: 'es2022',
      dts: true,
    },
  ],
  output: {
    autoExternal: true,
  },
  source: {
    entry: {
      index: './src/index.ts',
      node: './src/node.ts',
      browser: './src/browser.ts',
      'worker-entry': './src/browser/worker-entry.ts',
    },
  },
})

import { defineConfig } from '@rslib/core'

// One lib build, one entry per export condition, plus the maintained
// napi-loader wrapper (no export condition of its own; shared by the
// node entry and published as ./binding). The entries share
// the contract modules (types/errors/kernels/routing/fallback) but
// never each other's backend: the browser entry's graph contains no
// native code, and the node entry's graph contains no worker code —
// that is what the export conditions promise.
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
      binding: './src/binding.ts',
    },
  },
})

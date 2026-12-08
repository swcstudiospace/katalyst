import { defineConfig } from '@rslib/core'

// One lib build, two entries: the programmatic API (index) and the
// CLI bin (cli). The banner puts the shebang on both outputs; only
// the bin needs it, and it is what lets package.json "bin" point
// straight at dist/cli.js.
export default defineConfig({
  lib: [
    {
      format: 'esm',
      syntax: 'es2022',
      dts: true,
      banner: { js: '#!/usr/bin/env node' },
    },
  ],
  output: {
    autoExternal: true,
  },
  source: {
    entry: {
      index: './src/index.ts',
      cli: './src/cli.ts',
    },
  },
})

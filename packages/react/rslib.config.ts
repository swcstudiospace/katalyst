import { defineConfig } from '@rslib/core'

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
      index: './src/index.tsx',
      multithreading: './src/multithreading.ts',
    },
  },
})

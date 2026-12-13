import { pluginReact } from '@rsbuild/plugin-react'
import { defineConfig } from '@rslib/core'

export default defineConfig({
  plugins: [pluginReact()],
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
      react: './src/react.tsx',
      scene: './src/scene.ts',
    },
  },
})

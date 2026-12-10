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
    copy: [{ from: './src/tokens.css', to: 'tokens.css' }],
  },
  source: {
    entry: {
      index: './src/index.ts',
      'lib/anime/index': './src/lib/anime.ts',
      'magic/marquee/index': './src/magic/marquee/index.tsx',
      'magic/meteors/index': './src/magic/meteors/index.tsx',
      'magic/bento/index': './src/magic/bento/index.tsx',
      'magic/shiny-text/index': './src/magic/shiny-text/index.tsx',
      'magic/aurora/index': './src/magic/aurora/index.tsx',
      'magic/border-beam/index': './src/magic/border-beam/index.tsx',
      'magic/typing/index': './src/magic/typing/index.tsx',
      'aceternity/infinite-cards/index': './src/aceternity/infinite-cards/index.tsx',
      'aceternity/text-generate/index': './src/aceternity/text-generate/index.tsx',
      'aceternity/tracing-beam/index': './src/aceternity/tracing-beam/index.tsx',
      'aceternity/spotlight/index': './src/aceternity/spotlight/index.tsx',
      'aceternity/tabs/index': './src/aceternity/tabs/index.tsx',
      'aceternity/typewriter/index': './src/aceternity/typewriter/index.tsx',
    },
  },
})

import { defineConfig } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/rsbuild'

// SPE-46108 fallback: TanStack Start hosted the official way — a
// standalone Rsbuild app. This is the integration path Start's own
// plugin targets: Rsbuild environments (client + ssr), the Start
// compiler transforms and the dev-server lifecycle all exist here
// because Rsbuild provides them. See
// .planning/research/START-SPIKE.md for why this shape cannot be
// reproduced inside EMP.
export default defineConfig({
  plugins: [pluginReact(), tanstackStart()],
})

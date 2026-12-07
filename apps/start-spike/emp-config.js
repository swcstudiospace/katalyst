import { defineConfig } from '@empjs/cli'
import ReactPlugin from '@empjs/plugin-react'
import pluginStart from './plugin-start.js'

// SPIKE ATTEMPT 2: EMP-shaped local plugin (plugin-start.js) carrying
// the portable Rspack pieces of the Start stack. The EMP Module
// Federation share plugin from apps/example is deliberately NOT used
// here: it owns an HTML/runtime shell, and Start owns the document —
// keeping it would add a second, unrelated failure axis to the spike.
export default defineConfig(() => {
  return {
    plugins: [ReactPlugin(), pluginStart()],
  }
})

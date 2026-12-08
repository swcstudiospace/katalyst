import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rstest/core'

const dir = path.dirname(fileURLToPath(import.meta.url))

// TanStack Start's runtime imports virtual modules that only its
// bundler plugin generates ("#tanstack-router-entry",
// "#tanstack-start-entry", "#tanstack-start-plugin-adapters",
// "#tanstack-start-server-fn-resolver"). The spike reproduces the
// two app-owned ones faithfully (the app's own router and start
// instance) and stubs the two compiler-owned ones — see
// tests/doubles/. This is what lets the real Start server runtime
// execute in-process under Rstest with no bundler plugin involved.
//
// bundleDependencies: by default Rstest externalizes node_modules
// in the node environment, and Node's own ESM loader then rejects
// the "#" virtual specifiers (ERR_PACKAGE_IMPORT_NOT_DEFINED —
// they are only defined by the bundler plugin's aliases). Bundling
// the dependencies routes them through Rspack, where the aliases
// above apply.
export default defineConfig({
  testEnvironment: 'node',
  include: ['tests/**/*.test.{ts,tsx}'],
  output: {
    bundleDependencies: true,
  },
  resolve: {
    alias: {
      '#tanstack-router-entry': path.join(dir, 'src/router.tsx'),
      '#tanstack-start-entry': path.join(dir, 'src/start.ts'),
      '#tanstack-start-plugin-adapters': path.join(dir, 'tests/doubles/plugin-adapters.ts'),
      '#tanstack-start-server-fn-resolver': path.join(dir, 'tests/doubles/server-fn-resolver.ts'),
    },
  },
})

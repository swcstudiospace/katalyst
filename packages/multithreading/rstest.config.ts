import { defineConfig } from '@rstest/core'

// Rstest owns the TS suites under tests/. The Phase 4 binding smoke
// suite stays on `node --test` (test/*.test.cjs) and is wired into
// the package `test` script alongside this one.
export default defineConfig({
  include: ['tests/**/*.test.ts'],
})

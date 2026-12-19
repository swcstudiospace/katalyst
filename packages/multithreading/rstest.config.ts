import { defineConfig } from '@rstest/core'

// Rstest owns the TS suites under tests/. The Phase 4 binding smoke
// suite stays on `node --test` (test/*.test.cjs) and is wired into
// the package `test` script alongside this one.
//
// The contract ladder pushes 1M-element jobs through every backend; on a
// shared CI runner the native 1M case alone took 6.6 s against rstest's 5 s
// default, failing valid PRs. 30 s (as in packages/auth) leaves headroom
// without masking a real hang.
export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testTimeout: 30_000,
})

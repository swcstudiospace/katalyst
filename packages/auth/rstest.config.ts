import { defineConfig } from '@rstest/core'

// Password hashing is deliberately slow (scrypt); contract tests sign up and
// verify several accounts, so the default 5s budget flakes on loaded CI runners.
export default defineConfig({ testTimeout: 30_000 })

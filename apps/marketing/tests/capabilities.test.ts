import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@rstest/core'
import { CAPABILITY_GROUPS } from '../src/data/capabilities'

/**
 * Claims guard (SPE-47638): every capability the Features page
 * renders must name a surface that exists in this workspace and
 * carry the evidence that backs it. An entry for an unshipped
 * package — or one whose proof text was dropped — fails here
 * instead of reaching a visitor.
 */

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))

describe('capability matrix (claims guard)', () => {
  const all = CAPABILITY_GROUPS.flatMap((group) => group.capabilities)

  it('covers the full-stack packages Phase 2 shipped', () => {
    const surfaces = all.map((capability) => capability.surface)
    for (const expected of [
      '@swcstudio/auth',
      '@swcstudio/db',
      '@swcstudio/storage',
      '@swcstudio/email',
      '@swcstudio/jobs',
      '@swcstudio/cache',
      '@swcstudio/i18n',
      '@swcstudio/deploy',
    ]) {
      expect(surfaces).toContain(expected)
    }
  })

  it('every named surface exists in the workspace', () => {
    for (const capability of all) {
      expect(existsSync(join(repoRoot, capability.surfacePath)), capability.surface).toBe(true)
    }
  })

  it('every entry carries its evidence and a non-empty blurb', () => {
    for (const capability of all) {
      expect(capability.evidence.length, capability.name).toBeGreaterThan(10)
      expect(capability.blurb.length, capability.name).toBeGreaterThan(20)
    }
  })
})

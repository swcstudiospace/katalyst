import { existsSync, readFileSync } from 'node:fs'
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

  it('every claimed version is the version the workspace actually pins', () => {
    const manifests = new Map<string, Record<string, string>>()
    const readManifest = (path: string): Record<string, string> => {
      const cached = manifests.get(path)
      if (cached) {
        return cached
      }
      const parsed = JSON.parse(readFileSync(join(repoRoot, path), 'utf8')) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      const merged = { ...parsed.dependencies, ...parsed.devDependencies }
      manifests.set(path, merged)
      return merged
    }
    let pinCount = 0
    for (const capability of all) {
      for (const pin of capability.versionPins ?? []) {
        pinCount += 1
        expect(
          readManifest(pin.manifest)[pin.dependency],
          `${capability.name}: ${pin.dependency} in ${pin.manifest}`,
        ).toBe(pin.version)
      }
    }
    // The versioned entries are the ecosystem claims; if the pins
    // silently disappear, the guard must fail, not pass vacuously.
    expect(pinCount).toBeGreaterThanOrEqual(8)
  })
})

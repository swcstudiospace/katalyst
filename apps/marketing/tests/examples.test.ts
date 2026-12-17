import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@rstest/core'
import { FEATURE_AREAS } from '../src/data/areas'
import { EXAMPLES } from '../src/data/examples'

/**
 * Example guard (SPE-51274, audit §6.1): every snippet embedded in
 * `src/data/examples.ts` must byte-match the fenced block it names
 * in the docs source, and that block must carry status `verified`
 * in docs/docs-manifest.json. An edited snippet, a renumbered
 * block or a de-verified source fails here instead of shipping an
 * invented or stale API example. Extraction mirrors
 * scripts/check-docs-examples.ts exactly (lines between fences,
 * joined with \n, no trailing newline).
 */

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))

interface ManifestBlock {
  index: number
  status: string
}

interface ManifestPage {
  path: string
  blocks: ManifestBlock[]
}

function extractBlocks(source: string): Array<{ language: string; code: string }> {
  const blocks: Array<{ language: string; code: string }> = []
  const lines = source.split('\n')
  let current: { language: string; code: Array<string> } | null = null
  for (const line of lines) {
    if (current === null) {
      const open = line.match(/^```(\w*)\s*$/)
      if (open) {
        current = { language: open[1] ?? '', code: [] }
      }
    } else if (/^```\s*$/.test(line)) {
      blocks.push({ language: current.language, code: current.code.join('\n') })
      current = null
    } else {
      current.code.push(line)
    }
  }
  return blocks
}

const manifest = JSON.parse(
  readFileSync(join(repoRoot, 'docs/docs-manifest.json'), 'utf8'),
) as { pages: ManifestPage[] }

describe('feature-area examples (docs guard)', () => {
  it('every example names a real feature area, at most one per area', () => {
    const slugs = new Set(FEATURE_AREAS.map((area) => area.slug))
    const seen = new Set<string>()
    for (const example of EXAMPLES) {
      expect(slugs.has(example.area), example.area).toBe(true)
      expect(seen.has(example.area), `duplicate example for ${example.area}`).toBe(false)
      seen.add(example.area)
    }
    expect(EXAMPLES.length).toBeGreaterThan(0)
  })

  it('every snippet byte-matches its verified docs source block', () => {
    for (const example of EXAMPLES) {
      const page = manifest.pages.find((entry) => entry.path === example.sourcePage)
      expect(page, example.sourcePage).toBeDefined()
      const record = page?.blocks.find((block) => block.index === example.blockIndex)
      expect(record?.status, `${example.sourcePage} block ${example.blockIndex}`).toBe(
        'verified',
      )
      const source = readFileSync(join(repoRoot, example.sourcePage), 'utf8')
      const blocks = extractBlocks(source)
      const block = blocks[example.blockIndex]
      expect(block, `${example.sourcePage} block ${example.blockIndex}`).toBeDefined()
      expect(block?.language).toBe(example.language)
      expect(block?.code).toBe(example.code)
    }
  })
})

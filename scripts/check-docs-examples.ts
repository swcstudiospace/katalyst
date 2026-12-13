import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Docs example-verification harness + content manifest
 * (SPE-47624; repointed at the GitBook content tree by SPE-47642).
 *
 * Every fenced code block in the GitBook content tree (docs/*.md,
 * the pages listed in docs/SUMMARY.md) is extracted and accounted
 * for in docs/docs-manifest.json (+ the human summary in
 * docs/DOCS-MANIFEST.md):
 *
 * - ts/tsx blocks are written out as standalone modules and
 *   typechecked against the built package types — an example that
 *   does not compile against the current APIs fails the check.
 *   Examples must therefore be self-contained (imports included);
 *   a continuation fragment is a docs defect, fixed in the docs.
 * - json blocks must parse.
 * - bash/http/plain blocks are recorded as non-verifiable content
 *   (shell transcripts, header dumps, diagrams) — listed in the
 *   manifest, never silently skipped.
 *
 * Run after `pnpm build` (the check typechecks against dist types):
 *   pnpm docs:check
 * Exit 0 = every verifiable block verified; 1 = a defect; 2 = the
 * workspace is not built. The manifests are regenerated on every
 * run; CI additionally fails if the committed manifests are stale.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const docsDir = join(root, 'docs')
const summary = readFileSync(join(docsDir, 'SUMMARY.md'), 'utf8')
const extractedDir = join(root, 'tools', 'docs-examples', 'extracted')
const manifestJsonPath = join(root, 'docs', 'docs-manifest.json')
const manifestMdPath = join(root, 'docs', 'DOCS-MANIFEST.md')

interface BlockRecord {
  index: number
  language: string
  lines: number
  verifiable: boolean
  status: 'verified' | 'failed' | 'not-verifiable'
  error?: string
}

interface PageRecord {
  path: string
  route: string
  title: string
  inNav: boolean
  words: number
  blocks: Array<BlockRecord>
}

const VERIFIABLE = new Set(['ts', 'tsx', 'json'])

function parseTitle(source: string, fallback: string): string {
  const frontmatter = source.match(/^---\n([\s\S]*?)\n---/)
  const title = frontmatter?.[1].match(/^title:\s*(.+)$/m)?.[1].trim()
  return title ?? source.match(/^#\s+(.+)$/m)?.[1].trim() ?? fallback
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

// The book's page list is its SUMMARY.md (the GitBook navigation
// source of truth): every linked .md page, in nav order. Files in
// docs/ that SUMMARY does not list (DECISIONS.md, this manifest,
// the full-stack inventory) are repo documents, not book pages.
const summaryPages = [...summary.matchAll(/\(\s*([^)\s]+\.md)\s*\)/g)].map((m) => m[1])

const preflight = join(root, 'packages', 'multithreading', 'dist', 'index.d.ts')
if (!existsSync(preflight)) {
  console.error('docs-examples: package types not built — run `pnpm build` first')
  process.exit(2)
}

rmSync(extractedDir, { recursive: true, force: true })
mkdirSync(extractedDir, { recursive: true })

const pages: Array<PageRecord> = []
const extractedFiles = new Map<string, { page: string; index: number }>()
let failures = 0

for (const file of summaryPages) {
  const source = readFileSync(join(docsDir, file), 'utf8')
  const route = file === 'README.md' ? '/' : `/${file.replace(/\.md$/, '')}`
  const blocks: Array<BlockRecord> = []
  extractBlocks(source).forEach((block, index) => {
    const language = block.language || 'plain'
    const record: BlockRecord = {
      index,
      language,
      lines: block.code.split('\n').length,
      verifiable: VERIFIABLE.has(language),
      status: 'not-verifiable',
    }
    if (language === 'ts' || language === 'tsx') {
      const name = `${file.replace(/\.md$/, '')}--${index}.${language}`
      writeFileSync(
        join(extractedDir, name),
        `// Extracted from docs/${file} block ${index} by scripts/check-docs-examples.ts.\n// Do not edit — the docs page is the source.\n${block.code}\n`,
      )
      extractedFiles.set(name, { page: file, index })
      record.status = 'verified' // provisional; tsc below has the final say
    } else if (language === 'json') {
      try {
        JSON.parse(block.code)
        record.status = 'verified'
      } catch (error) {
        record.status = 'failed'
        record.error = error instanceof Error ? error.message : String(error)
        failures += 1
      }
    }
    blocks.push(record)
  })
  pages.push({
    path: `docs/${file}`,
    route,
    title: parseTitle(source, file),
    inNav: true, // every page here comes from SUMMARY.md, the nav itself
    words: source.split(/\s+/).filter(Boolean).length,
    blocks,
  })
}

// Typecheck every extracted ts/tsx block against the built types.
const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
let tscOutput = ''
try {
  execFileSync(process.execPath, [tscBin, '--noEmit', '-p', join('tools', 'docs-examples')], {
    cwd: root,
    encoding: 'utf8',
  })
} catch (error) {
  const failure = error as { stdout?: string; stderr?: string }
  tscOutput = `${failure.stdout ?? ''}${failure.stderr ?? ''}`
}

if (tscOutput) {
  const byFile = new Map<string, Array<string>>()
  for (const line of tscOutput.trim().split('\n')) {
    const match = line.match(/extracted[/\\]([^(]+)\(\d+,\d+\): error (.*)/)
    if (match?.[1] && match[2]) {
      const list = byFile.get(match[1]) ?? []
      list.push(match[2])
      byFile.set(match[1], list)
    }
  }
  for (const [name, errors] of byFile) {
    const target = extractedFiles.get(name)
    if (!target) continue
    const page = pages.find((candidate) => candidate.path.endsWith(target.page))
    const record = page?.blocks[target.index]
    if (record && errors.length > 0) {
      record.status = 'failed'
      record.error = errors[0]
      failures += 1
    }
  }
  if (byFile.size === 0) {
    console.error(tscOutput)
    failures += 1
  }
}

const totals = {
  pages: pages.length,
  codeBlocks: pages.reduce((sum, page) => sum + page.blocks.length, 0),
  verifiable: pages.reduce(
    (sum, page) => sum + page.blocks.filter((block) => block.verifiable).length,
    0,
  ),
  verified: pages.reduce(
    (sum, page) => sum + page.blocks.filter((block) => block.status === 'verified').length,
    0,
  ),
  failed: pages.reduce(
    (sum, page) => sum + page.blocks.filter((block) => block.status === 'failed').length,
    0,
  ),
}

const manifest = {
  generatedBy: 'scripts/check-docs-examples.ts',
  purpose:
    'Docs content manifest (SPE-47624; GitBook content tree since SPE-47642): the measured inventory of the docs pages, with per-block example verification status. Regenerated by `pnpm docs:check`; CI fails if the committed copy is stale.',
  sourceRoot: 'docs',
  sourceConfig: 'docs/SUMMARY.md',
  totals,
  pages,
}
writeFileSync(manifestJsonPath, `${JSON.stringify(manifest, null, 2)}\n`)

const mdLines = [
  '# Docs manifest — GitBook content inventory',
  '',
  'Generated by `pnpm docs:check` (`scripts/check-docs-examples.ts`) — do not edit by hand.',
  'Machine-readable copy: `docs/docs-manifest.json`.',
  '',
  `Pages: **${totals.pages}** · code blocks: **${totals.codeBlocks}** · verifiable: **${totals.verifiable}** · verified: **${totals.verified}** · failed: **${totals.failed}**`,
  '',
  '| Route | Page | Title | Words | Blocks | Verified |',
  '| --- | --- | --- | ---: | ---: | --- |',
  ...pages.map((page) => {
    const verified = page.blocks.filter((block) => block.status === 'verified').length
    const verifiable = page.blocks.filter((block) => block.verifiable).length
    return `| ${page.route} | ${page.path.replace('docs/', '')} | ${page.title} | ${page.words} | ${page.blocks.length} | ${verified}/${verifiable} |`
  }),
  '',
  'Non-verifiable blocks (shell transcripts, HTTP header dumps, diagrams) are',
  'listed per block in the JSON manifest — accounted for, never skipped.',
  '',
]
writeFileSync(manifestMdPath, mdLines.join('\n'))

console.log(
  `docs-examples: ${totals.pages} pages, ${totals.codeBlocks} blocks, ${totals.verified}/${totals.verifiable} verifiable verified, ${totals.failed} failed`,
)
for (const page of pages) {
  for (const block of page.blocks) {
    if (block.status === 'failed') {
      console.error(
        `  FAILED ${page.path} block ${block.index} (${block.language}): ${block.error}`,
      )
    }
  }
}
process.exit(failures > 0 ? 1 : 0)

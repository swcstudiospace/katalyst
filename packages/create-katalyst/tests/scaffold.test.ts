import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core'
import type { CliOptions } from '../src/args.js'
import { CliError } from '../src/errors.js'
import { scaffoldProject } from '../src/scaffold.js'
import { parseProjectName } from '../src/validate.js'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const frameworkRoot = resolve(packageRoot, '..', '..')

function options(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    name: 'demo-app',
    dir: undefined,
    pm: 'pnpm',
    frameworkPath: undefined,
    git: false,
    install: false,
    help: false,
    ...overrides,
  }
}

describe('scaffoldProject — external scaffold into a temp dir', () => {
  let scratch: string
  let targetDir: string

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'create-katalyst-scaffold-'))
    targetDir = join(scratch, 'demo-app')
  })

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  it('writes a complete project with substituted name and no placeholder left', async () => {
    const result = await scaffoldProject({
      parts: parseProjectName('demo-app'),
      targetDir,
      options: options(),
    })
    expect(result.mode).toBe('external')
    expect(result.installRan).toBe(false)
    expect(result.filesWritten.length).toBeGreaterThan(30)

    const manifest = JSON.parse(
      readFileSync(join(targetDir, 'apps', 'demo-app', 'package.json'), 'utf8'),
    ) as { name: string; dependencies: Record<string, string> }
    expect(manifest.name).toBe('demo-app')
    expect(manifest.dependencies['@swcstudio/react']).toMatch(/^file:/)

    const home = readFileSync(
      join(targetDir, 'apps', 'demo-app', 'src', 'pages', 'HomePage.tsx'),
      'utf8',
    )
    // SOTA-07 (WS5): the wordmark is a <p>, not an <h1> — the title is
    // the page's only level-1 heading.
    expect(home).toContain('<p className="landing-wordmark">demo-app</p>')

    for (const rel of result.filesWritten) {
      const full = join(targetDir, rel)
      if (/\.(ts|tsx|js|json|md|css|yaml)$/.test(rel)) {
        expect(readFileSync(full, 'utf8')).not.toContain('__KATALYST_NAME__')
      }
    }
  })

  it('copies the Anybody font byte-identical to the template', async () => {
    const result = await scaffoldProject({
      parts: parseProjectName('demo-app'),
      targetDir,
      options: options(),
    })
    expect(result.filesWritten).toContain('apps/demo-app/src/assets/fonts/Anybody-Variable.woff2')
    const scaffolded = readFileSync(
      join(targetDir, 'apps', 'demo-app', 'src', 'assets', 'fonts', 'Anybody-Variable.woff2'),
    )
    const template = readFileSync(
      join(packageRoot, 'template', 'app', 'src', 'assets', 'fonts', 'Anybody-Variable.woff2'),
    )
    expect(scaffolded.equals(template)).toBe(true)
  })

  it('refuses a non-empty target instead of overwriting', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'keep.txt'), 'precious')
    await expect(
      scaffoldProject({ parts: parseProjectName('demo-app'), targetDir, options: options() }),
    ).rejects.toThrow(CliError)
    expect(readFileSync(join(targetDir, 'keep.txt'), 'utf8')).toBe('precious')
  })

  it('refuses --git for a workspace scaffold without writing anything', async () => {
    const inRepo = join(frameworkRoot, 'apps', 'ck-test-never-created')
    await expect(
      scaffoldProject({
        parts: parseProjectName('ck-test-never-created'),
        targetDir: inRepo,
        options: options({ git: true }),
      }),
    ).rejects.toThrow(/--git/)
    expect(existsSync(inRepo)).toBe(false)
  })
})

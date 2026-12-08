import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core'
import { CliError } from '../src/errors.js'
import {
  assertInsideRoot,
  assertTargetUsable,
  parseProjectName,
  resolveTargetDir,
} from '../src/validate.js'

describe('parseProjectName', () => {
  it('accepts a plain name', () => {
    expect(parseProjectName('portfolio')).toEqual({
      name: 'portfolio',
      scope: null,
      base: 'portfolio',
    })
  })

  it('accepts a scoped name and splits scope/base', () => {
    expect(parseProjectName('@swcstudio/portfolio')).toEqual({
      name: '@swcstudio/portfolio',
      scope: 'swcstudio',
      base: 'portfolio',
    })
  })

  it('accepts dots, hyphens, underscores and digits', () => {
    expect(parseProjectName('my-app.v2_beta-3').base).toBe('my-app.v2_beta-3')
  })

  it('trims surrounding whitespace', () => {
    expect(parseProjectName('  portfolio  ').name).toBe('portfolio')
  })

  it.each([
    ['empty', ''],
    ['whitespace only', '   '],
    ['uppercase', 'Portfolio'],
    ['uppercase in scope', '@SwcStudio/portfolio'],
    ['a space', 'my app'],
    ['leading dot', '.portfolio'],
    ['leading underscore', '_portfolio'],
    ['bare traversal', '..'],
    ['traversal segment', 'a..b'],
    ['unscoped slash', 'foo/bar'],
    ['backslash', 'foo\\bar'],
    ['scope without name', '@swcstudio'],
    ['scope with empty name', '@swcstudio/'],
    ['empty scope', '@/portfolio'],
    ['extra path segment', '@swcstudio/a/b'],
    ['reserved name', 'node_modules'],
  ])('rejects %s', (_label, input) => {
    expect(() => parseProjectName(input)).toThrow(CliError)
  })

  it('rejects names over the npm length limit', () => {
    expect(() => parseProjectName('a'.repeat(215))).toThrow(/at most 214/)
  })
})

describe('resolveTargetDir', () => {
  const cwd = '/work'

  it('defaults to ./<name>', () => {
    expect(resolveTargetDir(parseProjectName('portfolio'), undefined, cwd)).toBe(
      resolve(cwd, 'portfolio'),
    )
  })

  it('defaults a scoped name to ./<base>', () => {
    expect(resolveTargetDir(parseProjectName('@swcstudio/portfolio'), undefined, cwd)).toBe(
      resolve(cwd, 'portfolio'),
    )
  })

  it('resolves a relative --dir against the cwd', () => {
    expect(resolveTargetDir(parseProjectName('portfolio'), 'apps/portfolio', cwd)).toBe(
      resolve(cwd, 'apps/portfolio'),
    )
  })

  it('keeps an absolute --dir', () => {
    expect(resolveTargetDir(parseProjectName('portfolio'), '/srv/portfolio', cwd)).toBe(
      '/srv/portfolio',
    )
  })

  it('refuses the filesystem root', () => {
    expect(() => resolveTargetDir(parseProjectName('portfolio'), '/', cwd)).toThrow(/root/)
  })
})

describe('assertTargetUsable', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'create-katalyst-validate-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('accepts a path that does not exist yet', () => {
    expect(() => assertTargetUsable(join(dir, 'new-project'))).not.toThrow()
  })

  it('accepts an existing empty directory', () => {
    expect(() => assertTargetUsable(dir)).not.toThrow()
  })

  it('refuses a non-empty directory (never overwrite)', () => {
    writeFileSync(join(dir, 'keep.txt'), 'precious')
    expect(() => assertTargetUsable(dir)).toThrow(/not empty/)
  })

  it('refuses a path that is a file', () => {
    const file = join(dir, 'a-file')
    writeFileSync(file, 'x')
    expect(() => assertTargetUsable(file)).toThrow(/not a directory/)
  })
})

describe('assertInsideRoot', () => {
  const root = '/tmp/scaffold-root'

  it('accepts the root itself and paths beneath it', () => {
    expect(() => assertInsideRoot(root, root)).not.toThrow()
    expect(() => assertInsideRoot(root, join(root, 'src', 'index.ts'))).not.toThrow()
  })

  it('rejects a traversal escape', () => {
    expect(() => assertInsideRoot(root, join(root, '..', 'escape.txt'))).toThrow(
      /outside the target directory/,
    )
  })

  it('rejects a sibling that merely shares the prefix', () => {
    expect(() => assertInsideRoot(root, '/tmp/scaffold-root-evil/x.txt')).toThrow(
      /outside the target directory/,
    )
  })
})

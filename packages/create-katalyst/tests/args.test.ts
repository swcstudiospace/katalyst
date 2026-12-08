import { describe, expect, it } from '@rstest/core'
import { parseArgs } from '../src/args.js'
import { CliError } from '../src/errors.js'

describe('parseArgs', () => {
  it('parses a bare name with defaults', () => {
    expect(parseArgs(['portfolio'])).toEqual({
      name: 'portfolio',
      dir: undefined,
      pm: 'pnpm',
      frameworkPath: undefined,
      git: false,
      install: true,
      help: false,
    })
  })

  it('parses every flag', () => {
    expect(
      parseArgs([
        'portfolio',
        '--dir',
        'apps/portfolio',
        '--pm',
        'pnpm',
        '--framework-path',
        '/srv/React-Framework',
        '--git',
        '--no-install',
      ]),
    ).toEqual({
      name: 'portfolio',
      dir: 'apps/portfolio',
      pm: 'pnpm',
      frameworkPath: '/srv/React-Framework',
      git: true,
      install: false,
      help: false,
    })
  })

  it('supports --flag=value form', () => {
    const options = parseArgs(['portfolio', '--dir=apps/portfolio'])
    expect(options.dir).toBe('apps/portfolio')
  })

  it('flags may precede the name', () => {
    const options = parseArgs(['--git', 'portfolio'])
    expect(options.name).toBe('portfolio')
    expect(options.git).toBe(true)
  })

  it('recognises -h and --help without requiring a name', () => {
    expect(parseArgs(['--help']).help).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs([]).name).toBeUndefined()
  })

  it('rejects an unknown flag', () => {
    expect(() => parseArgs(['portfolio', '--watch'])).toThrow(CliError)
    expect(() => parseArgs(['portfolio', '--watch'])).toThrow(/Unknown flag/)
  })

  it('rejects an unknown single-dash flag', () => {
    expect(() => parseArgs(['portfolio', '-x'])).toThrow(/Unknown flag/)
  })

  it('rejects a value flag with no value', () => {
    expect(() => parseArgs(['portfolio', '--dir'])).toThrow(/expects a value/)
  })

  it('rejects a value flag followed by another flag', () => {
    expect(() => parseArgs(['portfolio', '--dir', '--git'])).toThrow(/expects a value/)
  })

  it('rejects two positional names', () => {
    expect(() => parseArgs(['one', 'two'])).toThrow(/at most one project name/)
  })

  it('rejects a non-pnpm package manager', () => {
    expect(() => parseArgs(['portfolio', '--pm', 'npm'])).toThrow(/pnpm only/)
  })
})

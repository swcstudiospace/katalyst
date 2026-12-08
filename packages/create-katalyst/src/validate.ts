import { existsSync, readdirSync, statSync } from 'node:fs'
import { parse, resolve, sep } from 'node:path'
import { CliError } from './errors.js'

/**
 * Input validation for create-katalyst (SPE-46122).
 *
 * The rules exist so a scaffold can never surprise anyone: the
 * project name is a real npm package name and nothing else (no
 * path separators, no traversal segments), the target directory
 * is new or empty (existing files are never overwritten), and
 * every file the CLI writes is proven to land inside the target
 * directory before it is written.
 */

export interface ProjectNameParts {
  /** The full package name as given, e.g. `@swcstudio/portfolio`. */
  name: string
  /** The scope segment without `@` or `/`, or null for unscoped names. */
  scope: string | null
  /** The final segment — also the default target directory name. */
  base: string
}

const MAX_NAME_LENGTH = 214
const RESERVED_NAMES = new Set(['node_modules', 'favicon.ico'])
// npm name segment: starts alphanumeric, then alphanumerics, dots,
// hyphens, underscores. Requiring an alphanumeric first character
// also rejects "." and ".." outright.
const SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]*$/

function assertSegment(segment: string, label: string, name: string): void {
  if (segment.includes('..')) {
    throw new CliError(
      `Project name "${name}" is not a valid npm package name: the ${label} must not contain "..".`,
    )
  }
  if (!SEGMENT_PATTERN.test(segment)) {
    throw new CliError(
      `Project name "${name}" is not a valid npm package name: the ${label} "${segment}" must ` +
        'start with a letter or digit and contain only lowercase letters, digits, dots, hyphens and underscores.',
    )
  }
}

export function parseProjectName(raw: string): ProjectNameParts {
  const name = raw.trim()
  if (name.length === 0) {
    throw new CliError('Project name must not be empty.')
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new CliError(
      `Project name is ${name.length} characters; npm package names are at most ${MAX_NAME_LENGTH}.`,
    )
  }
  if (name !== name.toLowerCase()) {
    throw new CliError(`Project name "${name}" must be lowercase (npm package names are).`)
  }
  if (name.includes('\\')) {
    throw new CliError(`Project name "${name}" must not contain backslashes.`)
  }
  let scope: string | null = null
  let base = name
  if (name.startsWith('@')) {
    const match = /^@([^/]+)\/([^/]+)$/.exec(name)
    if (!match) {
      throw new CliError(`Scoped project name "${name}" must have the form @scope/name.`)
    }
    scope = match[1] as string
    base = match[2] as string
    assertSegment(scope, 'scope', name)
  } else if (name.includes('/')) {
    throw new CliError(
      `Project name "${name}" must not contain path separators — for a scoped name use @scope/name.`,
    )
  }
  assertSegment(base, 'name', name)
  if (RESERVED_NAMES.has(base)) {
    throw new CliError(`Project name "${name}" is reserved by npm and cannot be used.`)
  }
  return { name, scope, base }
}

/**
 * Where the scaffold lands: `--dir` resolved against the cwd, or
 * `./<base>` by default. The base of a validated name is a single
 * safe segment, so the default can never traverse.
 */
export function resolveTargetDir(
  parts: ProjectNameParts,
  dirFlag: string | undefined,
  cwd: string,
): string {
  const target = dirFlag !== undefined ? resolve(cwd, dirFlag) : resolve(cwd, parts.base)
  if (target === parse(target).root) {
    throw new CliError('Refusing to scaffold into the filesystem root.')
  }
  return target
}

/**
 * The target must be absent or an empty directory. Anything else
 * is refused: create-katalyst never overwrites existing files.
 */
export function assertTargetUsable(targetDir: string): void {
  if (!existsSync(targetDir)) {
    return
  }
  if (!statSync(targetDir).isDirectory()) {
    throw new CliError(`Target "${targetDir}" exists and is not a directory.`)
  }
  if (readdirSync(targetDir).length > 0) {
    throw new CliError(
      `Target directory "${targetDir}" is not empty — create-katalyst never overwrites existing files. ` +
        'Pick another --dir, or empty the directory first.',
    )
  }
}

/**
 * The write guard used for every file the scaffold emits: the
 * resolved destination must be the target root itself or strictly
 * beneath it. A sibling like `/tmp/root-evil` fails the check
 * (the separator is part of the comparison).
 */
export function assertInsideRoot(root: string, dest: string): void {
  const resolvedRoot = resolve(root)
  const resolvedDest = resolve(dest)
  if (resolvedDest !== resolvedRoot && !resolvedDest.startsWith(resolvedRoot + sep)) {
    throw new CliError(`Refusing to write outside the target directory: ${resolvedDest}`)
  }
}

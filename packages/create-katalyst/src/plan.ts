import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { CliError } from './errors.js'
import { FRAMEWORK_PACKAGES, type FrameworkPackage, frameworkPackageDir } from './framework.js'
import type { ProjectNameParts } from './validate.js'

/**
 * The scaffold plan (SPE-46124): a pure description of every file
 * a scaffold will write, computed before anything touches disk.
 *
 * Two modes, decided by where the target sits relative to the
 * framework repo:
 *
 * - `workspace` — the target is `<framework>/apps/<name>` (or
 *   `packages/<name>`): the app joins the framework monorepo, its
 *   framework dependencies stay `workspace:*`, and install runs
 *   at the framework root. Only the app tree is written.
 * - `external` — the target is anywhere else (the Phase 7
 *   Portfolio case): a self-contained mini-monorepo is written
 *   (root wiring from `template/root/` + the app under `apps/`),
 *   and framework dependencies become `link:` specs pointing at
 *   the framework checkout, so the sibling project builds
 *   against the framework's own built packages with no registry
 *   involved. The mechanism is recorded in docs/DECISIONS.md.
 *
 * The only placeholder in the template is `__KATALYST_NAME__`,
 * substituted in text files. `package.json` files are never
 * string-substituted: they are parsed, edited as JSON (name +
 * framework specs) and serialised.
 */

export const NAME_PLACEHOLDER = '__KATALYST_NAME__'

export type ScaffoldMode = 'workspace' | 'external'

export interface CopyOp {
  kind: 'copy'
  /** Path inside the template tree, e.g. `app/src/App.tsx`. */
  templateRel: string
  /** Destination path relative to the project root (posix separators). */
  destRel: string
  /** Binary files are copied byte-identical, never substituted. */
  binary: boolean
}

export interface WriteOp {
  kind: 'write'
  destRel: string
  content: string
}

export type PlanOp = CopyOp | WriteOp

export interface ScaffoldPlan {
  mode: ScaffoldMode
  /** Where the generated project lives (== targetDir in both modes). */
  projectRoot: string
  /** The generated app directory. */
  appDir: string
  ops: PlanOp[]
}

const BINARY_EXTENSIONS = new Set([
  '.woff2',
  '.woff',
  '.ttf',
  '.otf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.node',
  '.wasm',
])

function isBinary(templateRel: string): boolean {
  const dot = templateRel.lastIndexOf('.')
  return dot >= 0 && BINARY_EXTENSIONS.has(templateRel.slice(dot).toLowerCase())
}

function toPosix(path: string): string {
  return path.split(sep).join('/')
}

function posixRelative(from: string, to: string): string {
  const rel = toPosix(relative(from, to))
  return rel.startsWith('.') ? rel : `./${rel}`
}

export function detectMode(targetDir: string, frameworkRoot: string, base: string): ScaffoldMode {
  const rel = relative(resolve(frameworkRoot), resolve(targetDir))
  if (rel === '') {
    throw new CliError('The target is the framework repo root itself — pick a project directory.')
  }
  const inside = !rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith('/')
  if (!inside) {
    return 'external'
  }
  const segments = rel.split(sep)
  if (segments.length === 2 && (segments[0] === 'apps' || segments[0] === 'packages')) {
    return 'workspace'
  }
  throw new CliError(
    `Target "${targetDir}" is inside the framework repo but not at apps/<name> or packages/<name>, ` +
      `so pnpm would never pick it up as a workspace package. Re-run with --dir apps/${base}.`,
  )
}

function frameworkSpec(
  mode: ScaffoldMode,
  appDir: string,
  frameworkRoot: string,
  pkg: FrameworkPackage,
): string {
  if (mode === 'workspace') {
    return 'workspace:*'
  }
  return `link:${posixRelative(appDir, frameworkPackageDir(frameworkRoot, pkg))}`
}

interface Manifest {
  name?: string
  dependencies?: Record<string, string>
  [key: string]: unknown
}

function generateAppManifest(
  templateRoot: string,
  parts: ProjectNameParts,
  mode: ScaffoldMode,
  appDir: string,
  frameworkRoot: string,
): string {
  const raw = readFileSync(join(templateRoot, 'app', 'package.json'), 'utf8')
  const manifest = JSON.parse(raw) as Manifest
  manifest.name = parts.name
  const deps = manifest.dependencies ?? {}
  for (const pkg of FRAMEWORK_PACKAGES) {
    if (pkg.name in deps) {
      deps[pkg.name] = frameworkSpec(mode, appDir, frameworkRoot, pkg)
    }
  }
  manifest.dependencies = deps
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function generateRootManifest(templateRoot: string, parts: ProjectNameParts): string {
  const raw = readFileSync(join(templateRoot, 'root', 'package.json'), 'utf8')
  const manifest = JSON.parse(raw) as Manifest
  // The workspace root is a private container, not the app: it
  // takes a derived unscoped name so it can never collide with
  // the app package inside the same workspace.
  manifest.name = `${parts.base}-workspace`
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function generateReadme(parts: ProjectNameParts, mode: ScaffoldMode): string {
  const resolution =
    mode === 'workspace'
      ? `This app lives inside the Katalyst framework monorepo and resolves its
\`@swcstudio/*\` packages through the pnpm workspace (\`workspace:*\`).
Installs run at the framework repo root.`
      : `This project is a sibling of the Katalyst framework repo. Its
\`@swcstudio/*\` dependencies are \`link:\` specs pointing at the
framework checkout's \`packages/*\` (see \`apps/${parts.base}/package.json\`),
so it builds against the framework's own built packages — no
registry is involved while the framework is unpublished. If you
move this project or the framework, update those four paths (or
re-scaffold with \`--framework-path\`).`
  return `# ${parts.name}

A Katalyst app scaffolded by \`create-katalyst\` from the
framework's dogfooded template: EMP + Rspack shell, TanStack
Query/Router/Table/Form/Virtual, Turborepo + Biome wiring, Rstack
tooling (Rslib/Rstest/Rsdoctor) and a runnable \`useKatalyst\`
multithreading demo on the \`/multithreading\` route. Deno tasks
are in \`apps/${parts.base}/deno.json\`.

## Framework packages

${resolution}

## Commands

\`\`\`sh
pnpm install
pnpm build       # turbo run build
pnpm lint        # turbo run lint (Biome)
pnpm typecheck   # turbo run typecheck
pnpm test        # turbo run test (Rstest)
\`\`\`
`
}

function walkTemplate(templateRoot: string, tree: 'app' | 'root', prefix: string): CopyOp[] {
  const ops: CopyOp[] = []
  const base = join(templateRoot, tree)
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(full)
      } else if (entry.isFile()) {
        const templateRel = toPosix(relative(templateRoot, full))
        if (entry.name === 'package.json') {
          continue // generated as JSON, never copied
        }
        ops.push({
          kind: 'copy',
          templateRel,
          destRel:
            prefix === ''
              ? templateRel.slice(tree.length + 1)
              : `${prefix}/${templateRel.slice(tree.length + 1)}`,
          binary: isBinary(templateRel),
        })
      }
    }
  }
  visit(base)
  return ops
}

export interface BuildPlanRequest {
  parts: ProjectNameParts
  targetDir: string
  frameworkRoot: string
  templateRoot: string
}

export function buildPlan(request: BuildPlanRequest): ScaffoldPlan {
  const { parts, targetDir, frameworkRoot, templateRoot } = request
  const mode = detectMode(targetDir, frameworkRoot, parts.base)
  const projectRoot = resolve(targetDir)
  const appDir = mode === 'workspace' ? projectRoot : join(projectRoot, 'apps', parts.base)
  const appPrefix = mode === 'workspace' ? '' : `apps/${parts.base}`

  const ops: PlanOp[] = []
  ops.push(...walkTemplate(templateRoot, 'app', appPrefix))
  ops.push({
    kind: 'write',
    destRel: appPrefix === '' ? 'package.json' : `${appPrefix}/package.json`,
    content: generateAppManifest(templateRoot, parts, mode, appDir, frameworkRoot),
  })
  if (mode === 'external') {
    ops.push(...walkTemplate(templateRoot, 'root', ''))
    ops.push({
      kind: 'write',
      destRel: 'package.json',
      content: generateRootManifest(templateRoot, parts),
    })
  }
  ops.push({ kind: 'write', destRel: 'README.md', content: generateReadme(parts, mode) })
  ops.sort((a, b) => (a.destRel < b.destRel ? -1 : a.destRel > b.destRel ? 1 : 0))
  return { mode, projectRoot, appDir, ops }
}

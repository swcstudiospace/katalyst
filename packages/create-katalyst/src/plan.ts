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
 *   and framework dependencies become `file:` specs pointing at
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
  // Absolute file: path. Relative local specs are not an option:
  // pnpm relativises a workspace link:/portal: spec against the
  // workspace root in the lockfile but writes the importer-relative
  // string verbatim as the node_modules symlink target, producing
  // broken symlinks (proven by the first scaffold proof run —
  // Rspack could not resolve any @swcstudio/* package); and this
  // pnpm (11.8.0) does not recognise portal: dependency specs at
  // all, treating them as literal directory names (probed in
  // isolation). file: packs the framework package as a real
  // package (its "files" whitelist), so its dependencies and
  // peers resolve inside the consumer's graph — one React, and
  // exactly the shape registry consumption will have later. The
  // generated README tells the owner to update the four paths if
  // either checkout moves.
  return `file:${frameworkPackageDir(frameworkRoot, pkg)}`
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

function generateWorkspaceYaml(templateRoot: string, frameworkRoot: string): string {
  const raw = readFileSync(join(templateRoot, 'root', 'pnpm-workspace.yaml'), 'utf8')
  // The framework packages depend on each other with plain
  // version specs (e.g. @swcstudio/react -> @swcstudio/multithreading
  // "0.1.0"); unpublished, those would resolve to the registry and
  // 404. The overrides pin every framework package to the same
  // file: target the app depends on directly, so the whole graph
  // shares one packed copy of each. pnpm 11 reads overrides from
  // pnpm-workspace.yaml — the legacy package.json "pnpm" field is
  // ignored in a workspace (proven by the scaffold proof runs).
  const lines = FRAMEWORK_PACKAGES.map(
    (pkg) => `  "${pkg.name}": "file:${frameworkPackageDir(frameworkRoot, pkg)}"`,
  )
  return `${raw.replace(/\n*$/, '\n')}overrides:\n${lines.join('\n')}\n`
}

function generateReadme(parts: ProjectNameParts, mode: ScaffoldMode): string {
  const resolution =
    mode === 'workspace'
      ? `This app lives inside the Katalyst framework monorepo and resolves its
\`@swcstudio/*\` packages through the pnpm workspace (\`workspace:*\`).
Installs run at the framework repo root.`
      : `This project is a sibling of the Katalyst framework repo. Its
\`@swcstudio/*\` dependencies are \`file:\` specs pointing at the
framework checkout's \`packages/*\` (see \`apps/${parts.base}/package.json\`).
pnpm packs each framework package as a real package (its \`files\`
whitelist) into this project's store, so their dependencies and
peers resolve inside this project's graph — only ever one copy
of React — exactly the shape registry consumption will have once
the framework is published. No registry is involved while the
framework is unpublished. The generated \`pnpm-workspace.yaml\`
also carries overrides pinning the same four \`file:\` paths, so
the framework packages' own cross-dependencies resolve to the
same packed copies rather than the registry. If you move this
project or the framework, update those paths (or re-scaffold
with \`--framework-path\`).`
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
        if (tree === 'root' && entry.name === 'pnpm-workspace.yaml') {
          continue // generated: the scaffold appends its overrides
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
    ops.push({
      kind: 'write',
      destRel: 'pnpm-workspace.yaml',
      content: generateWorkspaceYaml(templateRoot, frameworkRoot),
    })
  }
  ops.push({ kind: 'write', destRel: 'README.md', content: generateReadme(parts, mode) })
  ops.sort((a, b) => (a.destRel < b.destRel ? -1 : a.destRel > b.destRel ? 1 : 0))
  return { mode, projectRoot, appDir, ops }
}

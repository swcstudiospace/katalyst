import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { CliOptions } from './args.js'
import { CliError, ScaffoldError } from './errors.js'
import { assertFrameworkRoot, defaultFrameworkRoot, packageRoot } from './framework.js'
import { buildPlan, NAME_PLACEHOLDER, type ScaffoldMode } from './plan.js'
import { assertInsideRoot, assertTargetUsable, type ProjectNameParts } from './validate.js'

/**
 * Scaffold execution (SPE-46122 safety core, SPE-46123 template,
 * SPE-46124 wiring + post-scaffold steps).
 *
 * Order of operations is deliberate: validate everything
 * (framework root, plan, target) before writing a single byte;
 * then emit the plan — every destination re-checked against the
 * write guard as it is written; then the post-scaffold steps
 * (pnpm install, optional git init) as plain child processes
 * whose exit codes are honoured.
 */

export interface ScaffoldOptions {
  parts: ProjectNameParts
  targetDir: string
  options: CliOptions
}

export interface ScaffoldResult {
  targetDir: string
  projectRoot: string
  mode: ScaffoldMode
  filesWritten: string[]
  installRan: boolean
  gitInitialized: boolean
}

/** Validate the target and create it (recursively) if absent. */
export function prepareTargetDir(targetDir: string): void {
  assertTargetUsable(targetDir)
  mkdirSync(targetDir, { recursive: true })
}

function runStep(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.error) {
    throw new ScaffoldError(`Could not run ${command}: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new ScaffoldError(
      `${command} ${args.join(' ')} failed with exit code ${String(result.status)} in ${cwd}.`,
    )
  }
}

export async function scaffoldProject(request: ScaffoldOptions): Promise<ScaffoldResult> {
  const { parts, targetDir, options } = request
  const frameworkRoot = assertFrameworkRoot(options.frameworkPath ?? defaultFrameworkRoot())
  const templateRoot = join(packageRoot(), 'template')
  const plan = buildPlan({ parts, targetDir, frameworkRoot, templateRoot })

  if (options.git && plan.mode === 'workspace') {
    throw new CliError(
      '--git makes no sense inside the framework repo: the scaffolded app joins the existing git repository.',
    )
  }

  prepareTargetDir(plan.projectRoot)

  const filesWritten: string[] = []
  for (const op of plan.ops) {
    const dest = resolve(plan.projectRoot, op.destRel)
    assertInsideRoot(plan.projectRoot, dest)
    mkdirSync(dirname(dest), { recursive: true })
    if (op.kind === 'write') {
      writeFileSync(dest, op.content)
    } else {
      const source = join(templateRoot, op.templateRel)
      if (op.binary) {
        copyFileSync(source, dest) // byte-identical; never substituted
      } else {
        writeFileSync(dest, readFileSync(source, 'utf8').replaceAll(NAME_PLACEHOLDER, parts.name))
      }
    }
    filesWritten.push(op.destRel)
  }

  let installRan = false
  if (options.install) {
    // A workspace app is installed from the framework root (it is
    // joining that workspace); an external project installs in
    // its own new root.
    runStep('pnpm', ['install'], plan.mode === 'workspace' ? frameworkRoot : plan.projectRoot)
    installRan = true
  }

  let gitInitialized = false
  if (options.git) {
    runStep('git', ['init'], plan.projectRoot)
    gitInitialized = true
  }

  return {
    targetDir,
    projectRoot: plan.projectRoot,
    mode: plan.mode,
    filesWritten,
    installRan,
    gitInitialized,
  }
}

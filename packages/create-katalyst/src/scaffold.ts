import { mkdirSync } from 'node:fs'
import type { CliOptions } from './args.js'
import { assertTargetUsable, type ProjectNameParts } from './validate.js'

/**
 * Scaffold execution. SPE-46122 lands the safety core: the target
 * directory is validated (absent or empty — never overwritten)
 * and created under the write guard. SPE-46123 adds the template
 * copy and SPE-46124 the project wiring + post-scaffold steps;
 * both extend `scaffoldProject`, keeping this module the single
 * place that touches the filesystem on behalf of the CLI.
 */

export interface ScaffoldOptions {
  parts: ProjectNameParts
  targetDir: string
  options: CliOptions
}

export interface ScaffoldResult {
  targetDir: string
  filesWritten: string[]
}

/** Validate the target and create it (recursively) if absent. */
export function prepareTargetDir(targetDir: string): void {
  assertTargetUsable(targetDir)
  mkdirSync(targetDir, { recursive: true })
}

export async function scaffoldProject(request: ScaffoldOptions): Promise<ScaffoldResult> {
  prepareTargetDir(request.targetDir)
  return { targetDir: request.targetDir, filesWritten: [] }
}

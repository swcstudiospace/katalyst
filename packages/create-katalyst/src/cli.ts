import { parseArgs, USAGE } from './args.js'
import { CliError, ScaffoldError } from './errors.js'
import { canPrompt, promptForName } from './prompts.js'
import { scaffoldProject } from './scaffold.js'
import { parseProjectName, resolveTargetDir } from './validate.js'

// A CLI whose stdout is piped into a closed stream (e.g. `| head`)
// should exit quietly, not die with an EPIPE stack trace.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') {
    process.exit(0)
  }
  throw error
})

/**
 * create-katalyst bin entry (SPE-46122).
 *
 * Flow: parse -> help -> (prompt for the name, terminal only) ->
 * validate name + target -> scaffold. Every failure is a
 * CliError/ScaffoldError with a clear one-line message and a
 * non-zero exit code; nothing here ever falls through to a stack
 * trace for an input problem.
 */
export async function main(argv: string[]): Promise<number> {
  try {
    const options = parseArgs(argv)
    if (options.help) {
      process.stdout.write(USAGE)
      return 0
    }
    let name = options.name
    if (name === undefined) {
      if (!canPrompt()) {
        throw new CliError(
          'No project name given and stdin is not a terminal — pass it as an argument: create-katalyst <name>.',
        )
      }
      name = await promptForName()
    }
    const parts = parseProjectName(name)
    const targetDir = resolveTargetDir(parts, options.dir, process.cwd())
    const result = await scaffoldProject({ parts, targetDir, options })
    const lines = [
      `Created ${parts.name} (${result.mode} scaffold) in ${result.projectRoot}`,
      `  ${result.filesWritten.length} files written`,
      `  framework packages: ${result.mode === 'workspace' ? 'workspace:* (framework monorepo)' : 'file: specs into the framework checkout'}`,
      `  pnpm install: ${result.installRan ? 'done' : 'skipped (--no-install)'}`,
    ]
    if (result.gitInitialized) {
      lines.push('  git: initialised')
    }
    lines.push(
      '',
      'Next steps:',
      `  cd ${result.projectRoot}`,
      '  pnpm build && pnpm lint && pnpm typecheck && pnpm test',
    )
    process.stdout.write(`${lines.join('\n')}\n`)
    return 0
  } catch (error) {
    if (error instanceof CliError || error instanceof ScaffoldError) {
      process.stderr.write(`create-katalyst: ${error.message}\n`)
      return error.exitCode
    }
    throw error
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    process.stderr.write(
      `create-katalyst: unexpected failure: ${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exitCode = 1
  },
)

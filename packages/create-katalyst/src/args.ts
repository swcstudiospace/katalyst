import { CliError } from './errors.js'

/**
 * Argument parsing for create-katalyst (SPE-46122).
 *
 * Fully non-interactive by design: every input has a flag, and
 * the only prompt the CLI ever shows (for a missing project name)
 * happens solely on a terminal. create-emp crashed when run
 * without a TTY in the Phase 1 research; this parser is the
 * opposite contract — no TTY, no problem, as long as the name is
 * passed as an argument.
 */

export interface CliOptions {
  name: string | undefined
  dir: string | undefined
  pm: string
  frameworkPath: string | undefined
  git: boolean
  install: boolean
  help: boolean
}

export const USAGE = `Usage: create-katalyst <name> [options]

Scaffold a new Katalyst app from the framework's own dogfooded
template (EMP + Rspack, TanStack, Turborepo, Biome, Rstack wiring
and a runnable useKatalyst example included).

Arguments:
  <name>                Project (npm package) name; may be scoped
                        (@scope/name). The default target directory
                        is ./<name> (./<base> for scoped names).

Options:
  --dir <path>          Target directory (default: ./<name>)
  --pm <name>           Package manager (only "pnpm" is supported)
  --framework-path <p>  Framework repo the scaffold links its
                        @swcstudio/* packages from when created
                        outside the framework monorepo
                        (default: the repo this CLI ships in)
  --git                 Run git init in the new project
                        (default: off)
  --no-install          Skip the post-scaffold pnpm install
  -h, --help            Show this help

Non-interactive use needs no flags beyond the name. Prompts
appear only on a terminal, and only for a missing project name.
`

type ValueFlag = 'dir' | 'pm' | 'frameworkPath'

const VALUE_FLAGS = new Map<string, ValueFlag>([
  ['--dir', 'dir'],
  ['--pm', 'pm'],
  ['--framework-path', 'frameworkPath'],
])

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    name: undefined,
    dir: undefined,
    pm: 'pnpm',
    frameworkPath: undefined,
    git: false,
    install: true,
    help: false,
  }
  const positionals: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--git') {
      options.git = true
    } else if (arg === '--no-install') {
      options.install = false
    } else if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new CliError(`Flag ${arg} expects a value. See create-katalyst --help.`)
      }
      i++
      options[VALUE_FLAGS.get(arg) as ValueFlag] = value
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=')
      const flag = arg.slice(0, eq)
      if (!VALUE_FLAGS.has(flag)) {
        throw new CliError(`Unknown flag "${flag}". See create-katalyst --help.`)
      }
      options[VALUE_FLAGS.get(flag) as ValueFlag] = arg.slice(eq + 1)
    } else if (arg.startsWith('-')) {
      throw new CliError(`Unknown flag "${arg}". See create-katalyst --help.`)
    } else {
      positionals.push(arg)
    }
  }
  if (positionals.length > 1) {
    throw new CliError(
      `Expected at most one project name, got ${positionals.length}: ${positionals.join(', ')}`,
    )
  }
  options.name = positionals[0]
  if (options.pm !== 'pnpm') {
    throw new CliError(
      `Unsupported package manager "${options.pm}" — Katalyst scaffolds with pnpm only.`,
    )
  }
  return options
}

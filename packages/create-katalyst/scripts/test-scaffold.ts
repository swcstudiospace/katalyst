#!/usr/bin/env -S deno run --allow-env --allow-read --allow-write --allow-net --allow-run --allow-sys
/**
 * Scaffold proof (SPE-46125) — the executable acceptance test for
 * create-katalyst.
 *
 * Scaffolds a throwaway app into a temp dir OUTSIDE the framework
 * repo (the sibling-project mode Phase 7 uses for the Portfolio),
 * letting the CLI run its own post-scaffold `pnpm install`, then
 * runs the generated project's full pipeline — build, lint,
 * typecheck, test — asserting exit code 0 at every step with no
 * hand-edits. The temp dir is deleted afterwards; the scaffold is
 * never committed.
 *
 * Run via `pnpm test:scaffold` in this package. The same script
 * backs the `scaffold-proof` CI job.
 *
 * TypeScript conversion (SPE-46322): this file replaces
 * test-scaffold.mjs and runs under Deno (`deno run` with the
 * permissions in the package script). Behaviour is identical —
 * same steps, assertions and exit codes — with ONE deliberate
 * substitution: the CLI is spawned as `node <cliPath>` instead of
 * `process.execPath`, because under Deno `process.execPath` is
 * the Deno binary while dist/cli.js is a Node script.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const frameworkRoot = resolve(packageRoot, '..', '..')
const cliPath = join(packageRoot, 'dist', 'cli.js')
const NAME = 'ck-scaffold-proof'

const receipts: string[] = []
let failure: Error | null = null

function step(label: string, command: string, args: string[], cwd: string): void {
  process.stdout.write(`\n=== ${label}\n$ ${command} ${args.join(' ')}  (cwd: ${cwd})\n`)
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.error) {
    receipts.push(`${label}: SPAWN ERROR ${result.error.message}`)
    throw new Error(`${label}: could not run ${command}: ${result.error.message}`)
  }
  receipts.push(`${label}: exit ${result.status}`)
  process.stdout.write(`--- ${label}: exit code ${result.status}\n`)
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`)
  }
}

function assertFile(path: string): void {
  if (!existsSync(path)) {
    throw new Error(`expected scaffolded file to exist: ${path}`)
  }
  receipts.push(`exists: ${path}`)
}

// The link: specs in an external scaffold point at the framework
// packages' built dist output, so the framework must be built
// first (turbo cache makes this a no-op when fresh).
step('precondition: framework build', 'pnpm', ['build'], frameworkRoot)
if (!existsSync(cliPath)) {
  throw new Error(`CLI build output missing at ${cliPath} — run pnpm build first.`)
}

const scratch = mkdtempSync(join(tmpdir(), 'create-katalyst-proof-'))
const target = join(scratch, NAME)
try {
  step(
    'scaffold (CLI, incl. its own pnpm install)',
    'node',
    [cliPath, NAME, '--dir', target, '--framework-path', frameworkRoot],
    scratch,
  )

  for (const rel of [
    'package.json',
    'turbo.json',
    'biome.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    `apps/${NAME}/package.json`,
    `apps/${NAME}/emp-config.ts`,
    `apps/${NAME}/src/pages/MultithreadingPage.tsx`,
    `apps/${NAME}/tests/multithreading.test.tsx`,
  ]) {
    assertFile(join(target, rel))
  }

  step('scaffolded project: build', 'pnpm', ['build'], target)
  step('scaffolded project: lint', 'pnpm', ['lint'], target)
  step('scaffolded project: typecheck', 'pnpm', ['typecheck'], target)
  step('scaffolded project: test', 'pnpm', ['test'], target)
} catch (error) {
  failure = error instanceof Error ? error : new Error(String(error))
} finally {
  rmSync(scratch, { recursive: true, force: true })
  receipts.push(`cleanup: removed ${scratch} (existed after run: ${existsSync(scratch)})`)
}

process.stdout.write(`\n===== scaffold proof receipts =====\n${receipts.join('\n')}\n`)
if (failure) {
  process.stderr.write(`\nSCAFFOLD PROOF FAILED: ${failure.message}\n`)
  process.exit(1)
}
process.stdout.write(
  '\nSCAFFOLD PROOF PASSED: scaffold -> install -> build/lint/typecheck/test all exit 0.\n',
)

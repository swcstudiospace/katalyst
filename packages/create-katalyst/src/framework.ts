import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError } from './errors.js'

/**
 * Locating and verifying the Katalyst framework repo
 * (SPE-46124). The framework packages are not published to npm
 * (the GitHub-home decision is still open), so a scaffold
 * resolves them from a local framework checkout: this CLI ships
 * inside that checkout (`packages/create-katalyst`), which makes
 * the default framework root simply two directories up.
 * `--framework-path` overrides it, and every candidate root is
 * verified by reading the four framework packages' manifests —
 * a wrong path fails loudly here, not at install time.
 */

export interface FrameworkPackage {
  name: string
  /** Directory under the framework repo's `packages/`. */
  dir: string
}

export const FRAMEWORK_PACKAGES: FrameworkPackage[] = [
  { name: '@swcstudio/core', dir: 'core' },
  { name: '@swcstudio/react', dir: 'react' },
  { name: '@swcstudio/ai', dir: 'ai' },
  { name: '@swcstudio/multithreading', dir: 'multithreading' },
  { name: '@swcstudio/ui', dir: 'ui' },
  { name: '@swcstudio/scene', dir: 'scene' },
]

/** The create-katalyst package root (this file lives in src/ or dist/). */
export function packageRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

export function defaultFrameworkRoot(): string {
  return resolve(packageRoot(), '..', '..')
}

export function frameworkPackageDir(frameworkRoot: string, pkg: FrameworkPackage): string {
  return resolve(frameworkRoot, 'packages', pkg.dir)
}

/** Resolve and verify a framework repo root; throws CliError otherwise. */
export function assertFrameworkRoot(root: string): string {
  const resolved = resolve(root)
  for (const pkg of FRAMEWORK_PACKAGES) {
    const manifestPath = resolve(frameworkPackageDir(resolved, pkg), 'package.json')
    if (!existsSync(manifestPath)) {
      throw new CliError(
        `Framework path "${resolved}" is not the Katalyst framework repo: missing packages/${pkg.dir}/package.json. ` +
          'Pass --framework-path <path-to-React-Framework>.',
      )
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
    if (manifest.name !== pkg.name) {
      throw new CliError(
        `Framework path "${resolved}" is not the Katalyst framework repo: packages/${pkg.dir} is "${String(manifest.name)}", expected "${pkg.name}".`,
      )
    }
  }
  return resolved
}

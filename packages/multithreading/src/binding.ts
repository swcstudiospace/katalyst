/**
 * Maintained wrapper concealing the generated napi loader (SPE-46349).
 *
 * Consumers reach the native binding through this module (via the
 * `node` entry or the `./binding` subpath) — never `../index.cjs`
 * directly. That file is REGENERATED on every native build
 * (`pnpm run build:native` → `napi build --js index.cjs`); the `.cjs`
 * extension is load-bearing because the package is `"type": "module"`.
 * Never hand-edit the loader. Loading stays lazy so an unbuilt
 * checkout degrades to the fallback instead of throwing at import.
 */

import { createRequire } from 'node:module'
import { KatalystError } from './errors'
import type { KernelPayload, PoolStats } from './types'

/** Structural surface of one Phase 4 `KatalystPool` handle. */
export interface NativePoolBinding {
  submit(
    kernelId: string,
    data: KernelPayload,
    options?: {
      version?: number
      params?: number[]
      onProgress?: (fraction: number) => void
    },
  ): Promise<unknown>
  stats(): PoolStats
  close(drain?: boolean): void
}

/** Structural surface of the generated napi loader module. */
export interface NativeBindingModule {
  KatalystPool: new (options?: { threads?: number; queueCapacity?: number }) => NativePoolBinding
}

const require = createRequire(import.meta.url)

/** Load the generated loader; throws a build-hint error when unavailable. */
export function loadNativeBinding(): NativeBindingModule {
  try {
    // Loaded via createRequire so bundlers leave it (and its .node
    // resolution) untouched at runtime.
    return require('../index.cjs') as NativeBindingModule
  } catch {
    throw new KatalystError(
      'Kernel',
      "the native binding is unavailable (the package's napi artifact has not been built — run the package build)",
    )
  }
}

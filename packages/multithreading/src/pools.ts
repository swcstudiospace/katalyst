/**
 * The named-pool registry (SPE-46324).
 *
 * v0.1 shipped the engine: one isomorphic {@link Pool} contract
 * over three backends, created anonymously with `createPool`.
 * This module is the naming layer the showcase and the docs build
 * on — pools with stable names, defined once, instantiated
 * lazily, closed explicitly:
 *
 * - `definePool(name, options?)` records a definition. Defining
 *   the same name twice throws {@link PoolAlreadyDefinedError} —
 *   define-once semantics, so two parts of an app can never
 *   silently end up with different pools under one name.
 * - `getPool(name)` returns the pool, creating it on first use
 *   through the entry point's `createPool` — a named pool routes
 *   between the environment's pool backend and the fallback
 *   exactly like an anonymous one. Unknown names throw
 *   {@link PoolNotFoundError}.
 * - `closePool(name)` closes the instance (if one was created)
 *   and removes the definition; the name can then be defined
 *   again. Unknown names reject with `PoolNotFoundError`.
 * - `closeAllPools()` closes every instantiated pool and clears
 *   the registry.
 *
 * The registry itself is environment-agnostic — it holds no
 * backend code. Each export-condition entry registers its own
 * `createPool` as the factory at module init
 * ({@link registerPoolFactory}); that registration is also the
 * seam unit tests use to inject fake pools.
 *
 * Stats stay honest: {@link namedPoolStats} reports each pool's
 * own measured `stats()` — and `null` for a pool that has been
 * defined but never instantiated, because creating threads or
 * workers just to read counters would make the numbers lie about
 * what the app has actually done.
 */

import { KatalystError, PoolAlreadyDefinedError, PoolNotFoundError } from './errors'
import type { Pool, PoolOptions, PoolStats } from './types'

/** Creates a pool from options — the shape of every entry's `createPool`. */
export type PoolFactory = (options?: PoolOptions) => Pool

let factory: PoolFactory | null = null

/**
 * Register the pool factory the registry instantiates through.
 * Called once by each export-condition entry at module init;
 * tests may re-register a fake and restore the real factory
 * afterwards. Not part of the app-facing surface.
 */
export function registerPoolFactory(create: PoolFactory): void {
  factory = create
}

interface PoolDefinition {
  options?: PoolOptions
  instance: Pool | null
}

const definitions = new Map<string, PoolDefinition>()

function assertValidName(name: string): void {
  if (typeof name !== 'string' || name.length === 0) {
    throw new KatalystError('InvalidParams', 'pool name must be a non-empty string')
  }
}

/**
 * Define a named pool. The pool is NOT created yet — creation is
 * lazy, on the first {@link getPool}. Redefining an existing
 * name throws {@link PoolAlreadyDefinedError}; close the pool
 * first if it must be replaced.
 */
export function definePool(name: string, options?: PoolOptions): void {
  assertValidName(name)
  if (definitions.has(name)) {
    throw new PoolAlreadyDefinedError(name)
  }
  definitions.set(name, { options, instance: null })
}

/** Whether a pool is defined under this name (instantiated or not). */
export function hasPool(name: string): boolean {
  return definitions.has(name)
}

/** The names of all defined pools, in definition order. */
export function definedPoolNames(): string[] {
  return [...definitions.keys()]
}

/**
 * The named pool, created on first access through the
 * environment's `createPool` with the options given to
 * {@link definePool}. Every later call returns the same instance.
 * Unknown names throw {@link PoolNotFoundError}.
 */
export function getPool(name: string): Pool {
  const definition = definitions.get(name)
  if (!definition) {
    throw new PoolNotFoundError(name)
  }
  if (!definition.instance) {
    if (!factory) {
      throw new KatalystError(
        'Kernel',
        "no pool factory is registered in this entry — import '@swcstudio/multithreading' through one of its export conditions",
      )
    }
    definition.instance = factory(definition.options)
  }
  return definition.instance
}

/**
 * Close the named pool and remove its definition, so the name
 * can be defined again. `drain` is passed through to the pool's
 * own `close`. Unknown names reject with
 * {@link PoolNotFoundError}.
 */
export async function closePool(name: string, drain = false): Promise<void> {
  const definition = definitions.get(name)
  if (!definition) {
    throw new PoolNotFoundError(name)
  }
  definitions.delete(name)
  if (definition.instance) {
    await definition.instance.close(drain)
  }
}

/**
 * Close every instantiated pool and clear the registry. All
 * closes run even if one rejects; the first rejection is
 * rethrown after the registry has been cleared.
 */
export async function closeAllPools(drain = false): Promise<void> {
  const current = [...definitions.values()]
  definitions.clear()
  const results = await Promise.allSettled(
    current.map((d) => d.instance?.close(drain) ?? Promise.resolve()),
  )
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) {
    throw (failed as PromiseRejectedResult).reason
  }
}

/**
 * Measured stats per defined pool: each instantiated pool's own
 * `stats()` snapshot, keyed by name. Defined-but-never-used
 * pools report `null` — no instance exists, so no measurement
 * exists (see the module docs).
 */
export function namedPoolStats(): Record<string, PoolStats | null> {
  const out: Record<string, PoolStats | null> = {}
  for (const [name, definition] of definitions) {
    out[name] = definition.instance ? definition.instance.stats() : null
  }
  return out
}

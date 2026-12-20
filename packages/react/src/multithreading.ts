/**
 * React hooks over the Katalyst multithreading pools (SPE-46119),
 * shipped as the `@swcstudio/react/multithreading` subpath so the
 * framework's React package owns them and
 * `@swcstudio/multithreading` itself stays React-free.
 *
 * React version note: the repo pins React 18.2, so these hooks are
 * written against the Suspense contract both React 18 and 19
 * honour — a thrown promise suspends, a thrown error reaches the
 * error boundary — without React-19-only APIs (no `use()`). They
 * never touch React's dispatcher; they are ordinary hooks over
 * `useState`/`useEffect` and TanStack Query.
 *
 * Pool lifetime: hooks share one app-singleton pool per
 * environment, created lazily from the default `createPool()` and
 * refcounted by mounted hooks. When the last hook unmounts, the
 * pool closes after a short grace period (250 ms) that absorbs
 * StrictMode-style remounts; a new mount in the grace window
 * reuses the pool. Callers can always inject their own `pool`
 * instead (tests do), which bypasses the singleton entirely.
 */

import {
  type BackendKind,
  CancelledError,
  closePool,
  createPool,
  definePool,
  getPool,
  hasPool,
  type KernelPayload,
  type KernelResult,
  type Pool,
  type PoolOptions,
  type RunOptions,
  type RunOutcome,
} from '@swcstudio/multithreading'
import { type UseSuspenseQueryResult, useSuspenseQuery } from '@tanstack/react-query'
import { createElement, Fragment, type ReactNode, useEffect, useRef, useState } from 'react'

// ---------------------------------------------------------------------------
// The refcounted app-singleton pool
// ---------------------------------------------------------------------------

const CLOSE_GRACE_MS = 250

let sharedPool: Pool | null = null
let sharedRefCount = 0
let closeTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Close the shared pool after the grace period if nobody holds it by then.
 * `drain` lets work already submitted finish: the pool may have been created
 * by a query that never committed, and that query's job is still running.
 */
function armCloseTimer(drain: boolean): void {
  if (closeTimer) {
    clearTimeout(closeTimer)
  }
  const pool = sharedPool
  if (!pool) {
    closeTimer = null
    return
  }
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (sharedRefCount === 0 && sharedPool === pool) {
      sharedPool = null
      void pool.close(drain)
    }
  }, CLOSE_GRACE_MS)
}

/**
 * Create (or return) the shared pool without touching the refcount. A pool
 * nobody acquires (a Suspense render that never commits, a query that runs
 * before its component mounts) is still closed after the grace period.
 */
export function ensureSharedPool(options?: PoolOptions): Pool {
  if (!sharedPool) {
    sharedPool = createPool(options)
  }
  if (sharedRefCount === 0) {
    armCloseTimer(true)
  } else if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
  return sharedPool
}

/** Acquire the shared pool for a mounted hook's lifetime. */
export function acquireSharedPool(options?: PoolOptions): Pool {
  const pool = ensureSharedPool(options)
  sharedRefCount++
  if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
  return pool
}

/** Release one acquisition; closes the pool after the grace period at zero. */
export function releaseSharedPool(): void {
  sharedRefCount = Math.max(0, sharedRefCount - 1)
  if (sharedRefCount === 0 && sharedPool) {
    armCloseTimer(false)
  }
}

/** The current shared pool, if one exists (diagnostics/tests). */
export function peekSharedPool(): Pool | null {
  return sharedPool
}

// ---------------------------------------------------------------------------
// Payload identity for caches and query keys
// ---------------------------------------------------------------------------

/**
 * The documented payload-identity strategy for cache and query
 * keys: a content key of `kernelId@version`, element type, length,
 * the parameter list, and an FNV-1a hash of the payload bytes.
 * Content-equal payloads share an entry; the reference never
 * matters. FNV-1a is fast and non-cryptographic — collisions are
 * possible in principle, so callers with adversarial or
 * correctness-critical data can override the key (`cacheKey` /
 * `payloadKey` / `queryKey` options).
 */
export function payloadCacheKey(
  kernelId: string,
  version: number,
  params: readonly number[] | undefined,
  payload: KernelPayload,
): string {
  const bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
  let hash = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i] as number
    hash = Math.imul(hash, 0x01000193)
  }
  const dtype = payload instanceof Float64Array ? 'f64' : 'i32'
  const paramsKey = (params ?? []).join(',')
  return `${kernelId}@${version}:${dtype}:${payload.length}:${paramsKey}:${(hash >>> 0).toString(16)}`
}

// ---------------------------------------------------------------------------
// useKatalyst
// ---------------------------------------------------------------------------

export interface UseKatalystOptions extends Omit<RunOptions, 'signal' | 'onProgress'> {
  /** Inject a pool (tests, advanced apps). Bypasses the shared singleton. */
  pool?: Pool
  /** Options for creating the shared pool (first mount wins while it lives). */
  poolOptions?: PoolOptions
  /** Auto-run on mount and when the inputs change. Default `true`. */
  enabled?: boolean
  /**
   * Suspense mode: while the run is pending the hook throws its
   * promise (the nearest `<Suspense>` boundary shows the fallback)
   * and a failure throws to the error boundary, instead of
   * returning the status union. A mount-time choice — do not
   * toggle it between renders. Suspense runs are cached by
   * `cacheKey` and shared between consumers, so they are not
   * aborted on unmount (the state path's per-hook cleanup does
   * not apply to a shared cached promise).
   */
  suspense?: boolean
  /** Cache-key override for Suspense mode (see `payloadCacheKey`). */
  cacheKey?: string
}

export type UseKatalystState =
  | {
      status: 'idle'
      data: null
      error: null
      backend: null
      durationMs: null
    }
  | {
      status: 'pending'
      data: null
      error: null
      backend: null
      durationMs: null
    }
  | {
      status: 'success'
      data: KernelResult
      error: null
      backend: BackendKind
      durationMs: number
    }
  | {
      status: 'error'
      data: null
      error: Error
      backend: null
      durationMs: null
    }

export type UseKatalystResult = UseKatalystState & {
  /** Latest progress fraction in `0..=1` (chunk-boundary reports). */
  progress: number
  /** Re-run the kernel with the current inputs. */
  run: () => void
}

interface SuspenseEntry {
  status: 'pending' | 'success' | 'error'
  promise: Promise<RunOutcome>
  outcome?: RunOutcome
  durationMs?: number
  error?: unknown
}

const suspenseCache = new Map<string, SuspenseEntry>()

function readSuspenseEntry(
  key: string,
  factory: () => Promise<RunOutcome>,
): { outcome: RunOutcome; durationMs: number } {
  let entry = suspenseCache.get(key)
  if (!entry) {
    const startedAt = performance.now()
    const created: SuspenseEntry = {
      status: 'pending',
      promise: factory().then(
        (outcome) => {
          created.status = 'success'
          created.outcome = outcome
          created.durationMs = performance.now() - startedAt
          return outcome
        },
        (err: unknown) => {
          created.status = 'error'
          created.error = err
          throw err
        },
      ),
    }
    // The thrown promise is React's to await; swallow the
    // rejection on this branch so it never surfaces as an
    // unhandled rejection alongside the error boundary's copy.
    created.promise.catch(() => {})
    entry = created
    suspenseCache.set(key, entry)
  }
  if (entry.status === 'success') {
    return { outcome: entry.outcome as RunOutcome, durationMs: entry.durationMs ?? 0 }
  }
  if (entry.status === 'error') {
    throw entry.error
  }
  throw entry.promise
}

/**
 * Run a kernel from a component. Returns a discriminated status
 * union (`idle` / `pending` / `success` / `error`) plus `run()`;
 * with `suspense: true` it suspends instead. Inputs are the kernel
 * id, the payload (identity by reference — memoise it), and
 * options; changing any of them re-runs. Unmounting (or an input
 * change) aborts the in-flight run, and no state is ever set after
 * unmount.
 */
export function useKatalyst(
  kernelId: string,
  payload: KernelPayload,
  options?: UseKatalystOptions,
): UseKatalystResult {
  const suspense = options?.suspense === true
  const [state, setState] = useState<UseKatalystState>({
    status: 'idle',
    data: null,
    error: null,
    backend: null,
    durationMs: null,
  })
  const [progress, setProgress] = useState(0)
  const [runId, setRunId] = useState(0)
  const optionsRef = useRef(options)
  optionsRef.current = options

  // Refcount the shared pool for this hook's mounted lifetime
  // (both modes; an injected pool is the caller's to manage).
  useEffect(() => {
    if (optionsRef.current?.pool) {
      return
    }
    acquireSharedPool(optionsRef.current?.poolOptions)
    return () => releaseSharedPool()
  }, [])

  const version = options?.version ?? 1
  const paramsKey = JSON.stringify(options?.params ?? [])
  const enabled = options?.enabled !== false

  useEffect(() => {
    if (suspense || (!enabled && runId === 0)) {
      return
    }
    const opts = optionsRef.current
    const pool = opts?.pool ?? ensureSharedPool(opts?.poolOptions)
    const controller = new AbortController()
    let mounted = true
    setState({ status: 'pending', data: null, error: null, backend: null, durationMs: null })
    setProgress(0)
    const started = performance.now()
    pool
      .runDetailed(kernelId, payload, {
        version,
        params: JSON.parse(paramsKey) as number[],
        signal: controller.signal,
        backend: opts?.backend,
        preferPool: opts?.preferPool,
        onProgress: (fraction) => {
          if (mounted) {
            setProgress(fraction)
          }
        },
      })
      .then((outcome) => {
        if (mounted) {
          setProgress(1)
          setState({
            status: 'success',
            data: outcome.result,
            error: null,
            backend: outcome.backend,
            durationMs: performance.now() - started,
          })
        }
      })
      .catch((err: unknown) => {
        // Aborts (unmount / input change) are not errors: the
        // effect's next run owns the state now.
        if (mounted && !(err instanceof CancelledError)) {
          setState({
            status: 'error',
            data: null,
            error: err instanceof Error ? err : new Error(String(err)),
            backend: null,
            durationMs: null,
          })
        }
      })
    return () => {
      mounted = false
      controller.abort()
    }
  }, [kernelId, payload, version, paramsKey, enabled, runId, suspense])

  const run = () => {
    if (suspense) {
      const key =
        optionsRef.current?.cacheKey ??
        payloadCacheKey(kernelId, version, optionsRef.current?.params, payload)
      suspenseCache.delete(key)
    }
    setRunId((id) => id + 1)
  }

  if (suspense) {
    if (!enabled && runId === 0) {
      return {
        status: 'idle',
        data: null,
        error: null,
        backend: null,
        durationMs: null,
        progress: 0,
        run,
      }
    }
    const key = options?.cacheKey ?? payloadCacheKey(kernelId, version, options?.params, payload)
    const pool = options?.pool ?? ensureSharedPool(options?.poolOptions)
    const { outcome, durationMs } = readSuspenseEntry(key, () =>
      pool.runDetailed(kernelId, payload, {
        version,
        params: options?.params,
        backend: options?.backend,
        preferPool: options?.preferPool,
      }),
    )
    return {
      status: 'success',
      data: outcome.result,
      error: null,
      backend: outcome.backend,
      durationMs,
      progress: 1,
      run,
    }
  }

  return { ...state, progress, run }
}

// ---------------------------------------------------------------------------
// useKatalystQuery
// ---------------------------------------------------------------------------

export interface UseKatalystQueryOptions extends Omit<RunOptions, 'signal'> {
  /** Inject a pool (tests, advanced apps). Bypasses the shared singleton. */
  pool?: Pool
  /** Options for creating the shared pool (first mount wins while it lives). */
  poolOptions?: PoolOptions
  /** Full query-key override. Default: `['katalyst', kernelId, version, params, payloadKey]`. */
  queryKey?: readonly unknown[]
  /** Payload-key override (see `payloadCacheKey` for the default strategy). */
  payloadKey?: string
  /** TanStack Query staleTime for the result. */
  staleTime?: number
}

/**
 * The TanStack Query bridge: a Suspense-aware query whose `queryFn`
 * runs the kernel on a pool. It suspends while pending and throws
 * failures to the error boundary (that's `useSuspenseQuery`); the
 * result `data` is the full `RunOutcome` (result + executing
 * backend). TanStack's own AbortSignal is wired into the run, so
 * query cancellation cancels the kernel. The query key is
 * `['katalyst', kernelId, version, paramsKey, payloadKey]` where
 * `payloadKey` defaults to the documented content key
 * (`payloadCacheKey`) — equal payloads share a cache entry,
 * different payloads never collide silently.
 */
export function useKatalystQuery(
  kernelId: string,
  payload: KernelPayload,
  options?: UseKatalystQueryOptions,
): UseSuspenseQueryResult<RunOutcome, Error> {
  const optionsRef = useRef(options)
  optionsRef.current = options

  // Refcount the shared pool for this hook's mounted lifetime.
  useEffect(() => {
    if (optionsRef.current?.pool) {
      return
    }
    acquireSharedPool(optionsRef.current?.poolOptions)
    return () => releaseSharedPool()
  }, [])

  const version = options?.version ?? 1
  const paramsKey = JSON.stringify(options?.params ?? [])
  const queryKey = options?.queryKey ?? [
    'katalyst',
    kernelId,
    version,
    paramsKey,
    options?.payloadKey ?? payloadCacheKey(kernelId, version, options?.params, payload),
  ]

  return useSuspenseQuery<RunOutcome, Error>({
    queryKey,
    staleTime: options?.staleTime,
    queryFn: async ({ signal }) => {
      const pool = options?.pool ?? ensureSharedPool(options?.poolOptions)
      return pool.runDetailed(kernelId, payload, {
        version,
        params: options?.params,
        signal,
        backend: options?.backend,
        preferPool: options?.preferPool,
        onProgress: options?.onProgress,
      })
    },
  })
}

// ---------------------------------------------------------------------------
// Named pools: PoolsProvider + useNamedPool (SPE-46325)
// ---------------------------------------------------------------------------

/** One pool a {@link PoolsProvider} defines: a name, or a name + options. */
export type PoolDefinition = string | { name: string; options?: PoolOptions }

export interface PoolsProviderProps {
  pools: readonly PoolDefinition[]
  children: ReactNode
}

/**
 * Names a provider defined (as opposed to names defined manually
 * outside React, which providers borrow but never close).
 */
const providerDefinedNames = new Set<string>()
const namedPoolRefCounts = new Map<string, number>()
const namedPoolCloseTimers = new Map<string, ReturnType<typeof setTimeout>>()

function retainNamedPool(name: string): void {
  const timer = namedPoolCloseTimers.get(name)
  if (timer) {
    clearTimeout(timer)
    namedPoolCloseTimers.delete(name)
  }
  namedPoolRefCounts.set(name, (namedPoolRefCounts.get(name) ?? 0) + 1)
}

function releaseNamedPool(name: string): void {
  const refs = Math.max(0, (namedPoolRefCounts.get(name) ?? 0) - 1)
  if (refs > 0) {
    namedPoolRefCounts.set(name, refs)
    return
  }
  namedPoolRefCounts.delete(name)
  if (!providerDefinedNames.has(name)) {
    return
  }
  // The same grace period as the shared singleton: a StrictMode
  // remount (or a quick route change) re-retains the name and
  // cancels this close instead of churning the pool.
  const timer = setTimeout(() => {
    namedPoolCloseTimers.delete(name)
    if ((namedPoolRefCounts.get(name) ?? 0) === 0 && providerDefinedNames.has(name)) {
      providerDefinedNames.delete(name)
      void closePool(name).catch(() => {
        // Already closed manually — nothing to do.
      })
    }
  }, CLOSE_GRACE_MS)
  namedPoolCloseTimers.set(name, timer)
}

/**
 * Define a set of named pools for a subtree and close them when
 * the last provider using them unmounts.
 *
 * Definitions happen during render, deliberately: child effects
 * run before parent effects on mount, so defining in an effect
 * would be too late for a child's first {@link useNamedPool}.
 * `definePool` is define-once and lazy (no pool instance exists
 * until the first `getPool`), so defining in render is cheap and
 * safe across StrictMode re-renders — a name that is already
 * defined (by an ancestor provider, or manually via
 * `definePool`) is borrowed, never redefined and never closed by
 * this provider.
 *
 * Lifetime is refcounted across providers, mirroring the shared
 * singleton above: when the last provider naming a pool
 * unmounts, the pool closes after the 250 ms grace period.
 */
export function PoolsProvider({ pools, children }: PoolsProviderProps): ReactNode {
  const names: string[] = []
  for (const definition of pools) {
    const name = typeof definition === 'string' ? definition : definition.name
    const options = typeof definition === 'string' ? undefined : definition.options
    names.push(name)
    if (!hasPool(name)) {
      definePool(name, options)
      providerDefinedNames.add(name)
    }
  }
  const namesKey = names.join('\n')
  useEffect(() => {
    const list = namesKey === '' ? [] : namesKey.split('\n')
    for (const name of list) {
      retainNamedPool(name)
    }
    return () => {
      for (const name of list) {
        releaseNamedPool(name)
      }
    }
  }, [namesKey])
  return createElement(Fragment, null, children)
}

/**
 * The pool defined under `name` by an ancestor
 * {@link PoolsProvider} (or by a manual `definePool`). Throws
 * the registry's typed `PoolNotFoundError` during render when no
 * pool is defined under the name — surface it with an error
 * boundary, like any other render failure.
 */
export function useNamedPool(name: string): Pool {
  return getPool(name)
}

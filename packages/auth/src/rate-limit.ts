import { AuthError } from './errors'

/**
 * Rate limiting (v0.5.0): fixed-window counters keyed by
 * caller identity (IP, user id, API key — the key is the
 * caller's choice). Storage is an injected two-method store
 * (`get`/`set` with a TTL), structurally a subset of the
 * `@swcstudio/cache` `Cache` interface, so the limiter runs
 * in-process for a single node and over Redis when the app
 * passes its shared cache. No store given → an in-memory map
 * with lazy expiry under the injected clock.
 *
 * `check` never throws on an over-limit caller; it reports
 * `allowed`, `remaining`, `retryAfterMs` and `resetAt` so the
 * middleware can emit standard `RateLimit-*` / `Retry-After`
 * headers. Store failures fail closed (deny) — a limiter that
 * cannot count must not wave traffic through.
 */

export class RateLimitError extends AuthError {
  readonly result: RateLimitResult

  constructor(result: RateLimitResult) {
    super('rate_limited', 'Too many requests')
    this.name = 'RateLimitError'
    this.result = result
  }
}

export interface RateLimitStore {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T, options?: { ttlMs?: number }): Promise<void>
  /**
   * Atomic increment-and-read for the fixed window. Stores that can
   * do this (e.g. Redis `INCR` + expiry) should implement it so
   * concurrent `check` calls cannot lose counts across processes;
   * without it the limiter serialises per key within this process.
   */
  increment?(key: string, windowMs: number, nowMs: number): Promise<WindowCounter>
}

export interface RateLimiterOptions {
  /** Max requests per window per key. */
  limit: number
  /** Window length in ms. */
  windowMs: number
  store?: RateLimitStore
  /** Key namespace inside the store. Default `katalyst:rate-limit:`. */
  keyPrefix?: string
  now?: () => Date
  /** Max distinct keys tracked by the built-in in-memory store. Default 10,000. Ignored for custom stores. */
  maxTrackedKeys?: number
  /**
   * When true, the built-in in-memory store fails closed (denies new keys) at
   * capacity instead of evicting live counters, so key rotation cannot reset
   * a counter. Use for trusted/session-keyed limiters; the default eviction
   * preserves availability for untrusted anonymous keys behind an aggregate cap.
   */
  failClosedOnFull?: boolean
}

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  /** Ms until the window resets (0 when allowed and under limit bookkeeping). */
  retryAfterMs: number
  resetAt: number
}

export interface RateLimiter {
  check(key: string): Promise<RateLimitResult>
  /** Guard form: throws `RateLimitError` when the caller is over limit. */
  assert(key: string): Promise<RateLimitResult>
}

interface WindowCounter {
  count: number
  resetAt: number
}

const DEFAULT_MAX_TRACKED_KEYS = 10_000
const SWEEP_MIN_INTERVAL_MS = 1_000
const PERIODIC_SWEEP_MS = 60_000

class MemoryStore implements RateLimitStore {
  readonly #entries = new Map<string, { value: unknown; expiresAt: number }>()
  readonly #now: () => Date
  readonly #maxKeys: number
  readonly #failClosedOnFull: boolean
  #lastSweepAt = 0

  constructor(
    now: () => Date,
    maxKeys: number = DEFAULT_MAX_TRACKED_KEYS,
    failClosedOnFull = false,
  ) {
    this.#now = now
    this.#maxKeys = Math.max(1, Math.floor(maxKeys))
    this.#failClosedOnFull = failClosedOnFull
  }

  #sweep(nowMs: number): void {
    this.#lastSweepAt = nowMs
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= nowMs) {
        this.#entries.delete(key)
      }
    }
  }

  /**
   * Make room for a NEW key. Distinct keys are capped so rotating
   * callers cannot grow the map (and sweep cost) without bound
   * within a window. At capacity a throttled sweep first drops
   * expired entries; if still full, the least-recently-used entry
   * (Map insertion order, refreshed on every hit) is evicted.
   * Evicting — rather than refusing the new key fail-closed —
   * keeps one caller's key rotation from denying service to every
   * legitimate new caller (cross-tenant DoS via store exhaustion);
   * the evicted caller's counter simply restarts, bounded by any
   * aggregate ceiling the caller composes above this limiter.
   */
  #makeRoomForNewKey(nowMs: number): void {
    if (this.#entries.size < this.#maxKeys) {
      if (nowMs - this.#lastSweepAt >= PERIODIC_SWEEP_MS) {
        this.#sweep(nowMs)
      }
      return
    }
    if (nowMs - this.#lastSweepAt >= SWEEP_MIN_INTERVAL_MS) {
      this.#sweep(nowMs)
    }
    if (this.#entries.size >= this.#maxKeys && this.#failClosedOnFull) {
      // Fail closed: Limiter.check turns a store throw into a denial, so
      // rotating keys cannot evict/reset live (e.g. session) counters.
      throw new Error('rate-limit store full')
    }
    while (this.#entries.size >= this.#maxKeys) {
      const oldest = this.#entries.keys().next().value
      if (oldest === undefined) {
        break
      }
      this.#entries.delete(oldest)
    }
  }

  get<T>(key: string): Promise<T | undefined> {
    const entry = this.#entries.get(key)
    if (entry === undefined) {
      return Promise.resolve(undefined)
    }
    if (entry.expiresAt <= this.#now().getTime()) {
      this.#entries.delete(key)
      return Promise.resolve(undefined)
    }
    return Promise.resolve(entry.value as T)
  }

  set<T>(key: string, value: T, options?: { ttlMs?: number }): Promise<void> {
    const nowMs = this.#now().getTime()
    const existing = this.#entries.get(key)
    const isNew = existing === undefined || existing.expiresAt <= nowMs
    if (isNew) {
      this.#makeRoomForNewKey(nowMs)
    } else {
      // Refresh LRU position on hits.
      this.#entries.delete(key)
    }
    this.#entries.set(key, {
      value,
      expiresAt: options?.ttlMs === undefined ? Number.POSITIVE_INFINITY : nowMs + options.ttlMs,
    })
    return Promise.resolve()
  }

  increment(key: string, windowMs: number, nowMs: number): Promise<WindowCounter> {
    // Synchronous read-modify-write: no await between read and write,
    // so concurrent callers on this store cannot interleave.
    const entry = this.#entries.get(key)
    if (
      entry !== undefined &&
      entry.expiresAt > nowMs &&
      (entry.value as WindowCounter).resetAt > nowMs
    ) {
      const existing = entry.value as WindowCounter
      const counter = { count: existing.count + 1, resetAt: existing.resetAt }
      // Refresh LRU position so hot keys are evicted last.
      this.#entries.delete(key)
      this.#entries.set(key, { value: counter, expiresAt: counter.resetAt })
      return Promise.resolve(counter)
    }
    if (entry !== undefined) {
      this.#entries.delete(key)
    }
    this.#makeRoomForNewKey(nowMs)
    const counter = { count: 1, resetAt: nowMs + windowMs }
    this.#entries.set(key, { value: counter, expiresAt: counter.resetAt })
    return Promise.resolve(counter)
  }
}

class Limiter implements RateLimiter {
  readonly #limit: number
  readonly #windowMs: number
  readonly #store: RateLimitStore
  readonly #prefix: string
  readonly #now: () => Date
  readonly #locks = new Map<string, Promise<void>>()

  constructor(options: RateLimiterOptions) {
    if (!Number.isInteger(options.limit) || options.limit < 1) {
      throw new AuthError('rate_limit_config', 'Rate limit must be a positive integer')
    }
    if (!(options.windowMs > 0)) {
      throw new AuthError('rate_limit_config', 'Rate limit windowMs must be positive')
    }
    this.#limit = options.limit
    this.#windowMs = options.windowMs
    this.#now = options.now ?? (() => new Date())
    this.#store =
      options.store ??
      new MemoryStore(
        this.#now,
        options.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS,
        options.failClosedOnFull ?? false,
      )
    this.#prefix = options.keyPrefix ?? 'katalyst:rate-limit:'
  }

  async check(key: string): Promise<RateLimitResult> {
    const nowMs = this.#now().getTime()
    const storeKey = `${this.#prefix}${key}`
    let counter: WindowCounter
    try {
      counter = await this.#increment(storeKey, nowMs)
    } catch {
      // Fail closed: an uncountable request is a denied request.
      return {
        allowed: false,
        limit: this.#limit,
        remaining: 0,
        retryAfterMs: this.#windowMs,
        resetAt: nowMs + this.#windowMs,
      }
    }
    const allowed = counter.count <= this.#limit
    return {
      allowed,
      limit: this.#limit,
      remaining: Math.max(0, this.#limit - counter.count),
      retryAfterMs: allowed ? 0 : Math.max(0, counter.resetAt - nowMs),
      resetAt: counter.resetAt,
    }
  }

  async #increment(storeKey: string, nowMs: number): Promise<WindowCounter> {
    if (this.#store.increment) {
      return this.#store.increment(storeKey, this.#windowMs, nowMs)
    }
    // Fallback for get/set-only stores: serialise per key in-process
    // so concurrent checks cannot read the same count.
    const previous = this.#locks.get(storeKey) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = previous.then(() => mine)
    this.#locks.set(storeKey, chained)
    try {
      await previous
      const existing = await this.#store.get<WindowCounter>(storeKey)
      const counter =
        existing === undefined || existing.resetAt <= nowMs
          ? { count: 1, resetAt: nowMs + this.#windowMs }
          : { count: existing.count + 1, resetAt: existing.resetAt }
      await this.#store.set(storeKey, counter, {
        ttlMs: Math.max(1, counter.resetAt - nowMs),
      })
      return counter
    } finally {
      release()
      if (this.#locks.get(storeKey) === chained) {
        this.#locks.delete(storeKey)
      }
    }
  }

  async assert(key: string): Promise<RateLimitResult> {
    const result = await this.check(key)
    if (!result.allowed) {
      throw new RateLimitError(result)
    }
    return result
  }
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  return new Limiter(options)
}

/** Standard rate-limit response headers for a check result. */
export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    'ratelimit-limit': String(result.limit),
    'ratelimit-remaining': String(result.remaining),
    'ratelimit-reset': String(Math.ceil(result.resetAt / 1000)),
  }
  if (!result.allowed) {
    headers['retry-after'] = String(Math.ceil(result.retryAfterMs / 1000))
  }
  return headers
}

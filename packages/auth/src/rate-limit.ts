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

class MemoryStore implements RateLimitStore {
  readonly #entries = new Map<string, { value: unknown; expiresAt: number }>()
  readonly #now: () => Date
  #lastSweepAt = 0
  #opsSinceSweep = 0

  constructor(now: () => Date) {
    this.#now = now
  }

  #sweep(nowMs: number): void {
    this.#lastSweepAt = nowMs
    this.#opsSinceSweep = 0
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= nowMs) {
        this.#entries.delete(key)
      }
    }
  }

  #maybeSweep(nowMs: number): void {
    this.#opsSinceSweep += 1
    // Sweep on op count / age only. A size trigger would re-fire
    // on every op while >1024 unexpired keys remain (the sweep
    // removes nothing), making each op O(n). Op-count triggering
    // bounds sweeps to one per 256 ops.
    if (this.#opsSinceSweep >= 256 || nowMs - this.#lastSweepAt >= 60_000) {
      this.#sweep(nowMs)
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
    this.#maybeSweep(this.#now().getTime())
    this.#entries.set(key, {
      value,
      expiresAt:
        options?.ttlMs === undefined
          ? Number.POSITIVE_INFINITY
          : this.#now().getTime() + options.ttlMs,
    })
    return Promise.resolve()
  }

  increment(key: string, windowMs: number, nowMs: number): Promise<WindowCounter> {
    // Synchronous read-modify-write: no await between read and write,
    // so concurrent callers on this store cannot interleave.
    this.#maybeSweep(nowMs)
    const entry = this.#entries.get(key)
    let counter: WindowCounter
    if (
      entry === undefined ||
      entry.expiresAt <= nowMs ||
      (entry.value as WindowCounter).resetAt <= nowMs
    ) {
      counter = { count: 1, resetAt: nowMs + windowMs }
    } else {
      const existing = entry.value as WindowCounter
      counter = { count: existing.count + 1, resetAt: existing.resetAt }
    }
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
    this.#store = options.store ?? new MemoryStore(this.#now)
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

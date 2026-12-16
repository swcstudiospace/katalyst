/**
 * Caching (SPE-47630). One `Cache` interface — get/set/delete,
 * per-entry TTL, invalidation by tag — with the embedded in-memory
 * adapter. The eviction policy is LRU: when the cache is full, the
 * least-recently-used entry goes (a `get` counts as use). Expiry
 * is lazy — an expired entry is a miss the next time it is
 * touched, and is swept then — so behaviour is fully determined
 * by the injectable clock and no timers run.
 *
 * The Redis adapter (`./redis`, v0.5.0) implements the same
 * surface against a shared server and runs the shared contract
 * in `test/contract.ts`.
 */
export {
  createRedisCache,
  createRedisExecutor,
  type RedisCache,
  type RedisCacheOptions,
  type RedisConnectionOptions,
  type RedisExecutor,
} from './redis'

export interface CacheClock {
  now(): number
}

export interface SetOptions {
  /** Time to live for this entry; falls back to the cache default, else no expiry. */
  ttlMs?: number
  tags?: ReadonlyArray<string>
}

export interface CacheStats {
  size: number
  hits: number
  misses: number
  evictions: number
  expirations: number
}

export interface Cache {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T, options?: SetOptions): Promise<void>
  delete(key: string): Promise<boolean>
  has(key: string): Promise<boolean>
  /**
   * Read-through: returns the cached value, or runs `factory`
   * once (concurrent callers share the in-flight call), caches
   * its result, and returns it. A rejected factory caches nothing.
   *
   * A cached `undefined` is a miss (legacy semantics): `getOrSet`
   * re-runs `factory` instead of serving the stored `undefined`
   * forever. Use `has()` to distinguish a stored `undefined`
   * from absence.
   */
  getOrSet<T>(key: string, factory: () => Promise<T> | T, options?: SetOptions): Promise<T>
  /** Remove every entry carrying `tag`; returns how many were removed. */
  invalidateTag(tag: string): Promise<number>
  clear(): Promise<void>
  stats(): CacheStats
}

export interface MemoryCacheOptions {
  /** LRU capacity. Default 1000. */
  maxEntries?: number
  defaultTtlMs?: number
  clock?: CacheClock
}

interface Entry {
  value: unknown
  expiresAt: number
  tags: ReadonlyArray<string>
}

class MemoryCache implements Cache {
  readonly #entries = new Map<string, Entry>()
  readonly #tagIndex = new Map<string, Set<string>>()
  // Inflight carries the leader's SetOptions so a waiter restoring
  // the leader's value re-stores under the leader's TTL/tags, not
  // the waiter's own (F-7).
  readonly #inflight = new Map<
    string,
    { promise: Promise<unknown>; options: SetOptions | undefined }
  >()
  readonly #maxEntries: number
  readonly #defaultTtlMs: number | undefined
  readonly #clock: CacheClock
  #hits = 0
  #misses = 0
  #evictions = 0
  #expirations = 0

  constructor(options: MemoryCacheOptions) {
    this.#maxEntries = options.maxEntries ?? 1000
    this.#defaultTtlMs = options.defaultTtlMs
    this.#clock = options.clock ?? { now: () => Date.now() }
  }

  #isExpired(entry: Entry): boolean {
    return entry.expiresAt <= this.#clock.now()
  }

  #remove(key: string): boolean {
    const entry = this.#entries.get(key)
    if (!entry) {
      return false
    }
    this.#entries.delete(key)
    for (const tag of entry.tags) {
      const keys = this.#tagIndex.get(tag)
      if (keys) {
        keys.delete(key)
        if (keys.size === 0) {
          this.#tagIndex.delete(tag)
        }
      }
    }
    return true
  }

  /** Fetch a live entry, sweeping (and counting) it if expired. */
  #live(key: string): Entry | undefined {
    const entry = this.#entries.get(key)
    if (!entry) {
      return undefined
    }
    if (this.#isExpired(entry)) {
      this.#remove(key)
      this.#expirations += 1
      return undefined
    }
    return entry
  }

  /** Live entry moved to the recent end; the single LRU-touch path shared by get()/getOrSet() (F-10). */
  #liveTouch(key: string): Entry | undefined {
    const entry = this.#live(key)
    if (entry !== undefined) {
      this.#entries.delete(key)
      this.#entries.set(key, entry)
    }
    return entry
  }

  get<T>(key: string): Promise<T | undefined> {
    const entry = this.#liveTouch(key)
    if (!entry) {
      this.#misses += 1
      return Promise.resolve(undefined)
    }
    this.#hits += 1
    return Promise.resolve(entry.value as T)
  }

  set<T>(key: string, value: T, options?: SetOptions): Promise<void> {
    const rawTtl = options?.ttlMs ?? this.#defaultTtlMs
    // F-16: +Infinity means no expiry (legacy expiresAt=Infinity semantics);
    // NaN/-Infinity are rejected instead of being conflated into a dead
    // store that silently deletes a prior live entry.
    if (rawTtl !== undefined && rawTtl !== Number.POSITIVE_INFINITY && !Number.isFinite(rawTtl)) {
      return Promise.reject(new RangeError(`ttlMs must be finite or Infinity: ${rawTtl}`))
    }
    const ttlMs = rawTtl === Number.POSITIVE_INFINITY ? undefined : rawTtl
    // Align with the Redis adapter (F-1/F-12): positive fractional
    // ttls round up (0.5 -> 1ms, never a dead truncate); a ttl
    // rounding to <=0 or non-finite is already dead — remove any
    // prior entry, store nothing, and count an expiration only if
    // that prior entry was itself expired.
    // One dead-store path for both triggers (dead ttl, zero
    // capacity): #remove is the single purge (entry + tag index),
    // so the expiration is counted at most once — only when the
    // prior entry was itself expired — and no second purge can
    // touch membership a concurrent re-set may have installed.
    const deadPx = ttlMs === undefined ? undefined : Math.ceil(ttlMs)
    // F-26/F-18: reject TTLs beyond Redis' PX int64 range in both adapters instead of silently accepting/exp overflow.
    // 2^63 is the smallest JS number beyond int64 max (2^63-1 rounds to it), so the bound is >= 2^63.
    // Return a rejected Promise (not a synchronous throw) to match RedisCache.set()'s async contract (F-15).
    if (deadPx !== undefined && Number.isFinite(deadPx) && deadPx >= 2 ** 63) {
      return Promise.reject(new RangeError(`ttlMs is too large: ${ttlMs}`))
    }
    if (
      (deadPx !== undefined && (!Number.isFinite(deadPx) || deadPx <= 0)) ||
      this.#maxEntries <= 0
    ) {
      const old = this.#entries.get(key)
      const wasExpired = old !== undefined && old.expiresAt <= this.#clock.now()
      this.#remove(key)
      if (wasExpired) {
        this.#expirations += 1
      } else if (old !== undefined) {
        // F-10: a dead store discarding a live entry is visible in
        // stats (an eviction), not silently uncounted.
        this.#evictions += 1
      }
      return Promise.resolve()
    }
    const entry: Entry = {
      value,
      expiresAt:
        ttlMs === undefined ? Number.POSITIVE_INFINITY : this.#clock.now() + Math.ceil(ttlMs),
      tags: options?.tags ?? [],
    }
    // F-15: overwriting an already-expired entry counts that
    // expiration here (mirroring the dead-store path above and the
    // Redis adapter's #setImpl): #remove drops the old entry, so
    // stats() could never recount it afterwards.
    const prior = this.#entries.get(key)
    const wasExpired = prior !== undefined && prior.expiresAt <= this.#clock.now()
    this.#remove(key)
    if (wasExpired) {
      this.#expirations += 1
    }
    this.#entries.set(key, entry)
    for (const tag of entry.tags) {
      let keys = this.#tagIndex.get(tag)
      if (!keys) {
        keys = new Set()
        this.#tagIndex.set(tag, keys)
      }
      keys.add(key)
    }
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next().value as string
      this.#remove(oldest)
      this.#evictions += 1
    }
    return Promise.resolve()
  }

  delete(key: string): Promise<boolean> {
    if (!this.#live(key)) {
      return Promise.resolve(false)
    }
    return Promise.resolve(this.#remove(key))
  }

  async has(key: string): Promise<boolean> {
    return this.#live(key) !== undefined
  }

  async getOrSet<T>(key: string, factory: () => Promise<T> | T, options?: SetOptions): Promise<T> {
    for (;;) {
      // A cached `undefined` counts as a miss (legacy semantics,
      // F-14): recompute below rather than serving it forever.
      // Probe with #live (no touch): a cached-undefined miss must
      // not move to the MRU end, matching Redis #peek — only a
      // value actually returned touches LRU (F-17).
      const live = this.#live(key)
      if (live !== undefined && live.value !== undefined) {
        this.#entries.delete(key)
        this.#entries.set(key, live)
        this.#hits += 1
        return live.value as T
      }
      const existing = this.#inflight.get(key)
      if (existing) {
        try {
          const waited = (await existing.promise) as T
          // Read-your-write under concurrent invalidation: prefer
          // the currently cached value (a concurrent set may have
          // replaced the leader's) — checked synchronously after
          // the await, so no delete/set can interleave here.
          // #live (not touch) first: a cached-undefined must not
          // move to MRU (F-17); touch only when returning it.
          const liveNow = this.#live(key)
          if (liveNow !== undefined && liveNow.value !== undefined) {
            this.#entries.delete(key)
            this.#entries.set(key, liveNow)
            return liveNow.value as T
          }
          // Concurrent delete: return the leader's produced value
          // rather than recomputing (factory must run once).
          if (liveNow === undefined) return waited
          // Live entry here is a concurrent explicit set(key, undefined)
          // that landed after the leader's store: last-write-wins, so
          // return the currently cached value (undefined) and never
          // overwrite it by restoring the leader's value (F-16).
          return liveNow.value as T
        } catch (error) {
          // Share the leader's rejection (F-15): concurrent callers
          // in this cohort must not become a new leader and run the
          // factory a second time. A later sequential call retries.
          if (this.#inflight.get(key)?.promise === existing.promise) this.#inflight.delete(key)
          throw error
        }
      }
      this.#misses += 1
      const pending = (async () => {
        const value = await factory()
        await this.set(key, value, options)
        return value
      })()
      this.#inflight.set(key, { promise: pending, options })
      try {
        const produced = (await pending) as T
        // As the waiter path: return the currently cached value
        // when a concurrent set replaced ours between the store
        // inside `pending` and this continuation. No touch on a
        // cached-undefined probe (F-17).
        const liveNow = this.#live(key)
        if (liveNow !== undefined && liveNow.value !== undefined) {
          this.#entries.delete(key)
          this.#entries.set(key, liveNow)
          return liveNow.value as T
        }
        // Concurrent delete during the store: return the produced
        // value instead of running factory a second time.
        if (liveNow === undefined) return produced
        // Live entry here is a concurrent explicit set(key, undefined)
        // that replaced our store after it landed: last-write-wins —
        // return the cached value and never restore over it (F-16).
        return liveNow.value as T
      } finally {
        if (this.#inflight.get(key)?.promise === pending) {
          this.#inflight.delete(key)
        }
      }
    }
  }

  invalidateTag(tag: string): Promise<number> {
    const keys = [...(this.#tagIndex.get(tag) ?? [])]
    let removed = 0
    for (const key of keys) {
      if (this.#remove(key)) {
        removed += 1
      }
    }
    return Promise.resolve(removed)
  }

  clear(): Promise<void> {
    this.#entries.clear()
    this.#tagIndex.clear()
    return Promise.resolve()
  }

  stats(): CacheStats {
    // Report only live entries; sweep expired ones lazily here too.
    for (const key of [...this.#entries.keys()]) {
      this.#live(key)
    }
    return {
      size: this.#entries.size,
      hits: this.#hits,
      misses: this.#misses,
      evictions: this.#evictions,
      expirations: this.#expirations,
    }
  }
}

export function createMemoryCache(options: MemoryCacheOptions = {}): Cache {
  return new MemoryCache(options)
}

import type { Socket } from 'node:net'
import type { Cache, CacheStats, MemoryCacheOptions, SetOptions } from './index'

/**
 * Redis adapter (v0.5.0). Values are JSON-serialised into Redis
 * strings; TTL, tags and the capacity bound are maintained in
 * Redis sorted sets / sets under the same key prefix, so the
 * `Cache` contract semantics (lazy expiry under the injected
 * clock, tag invalidation, LRU eviction where a read counts as
 * use) hold against a shared server, not just in-process.
 *
 * Breaking-change note: the `maxEntries` bound and `stats().size`
 * are per-instance (each instance owns its LRU/expiry indexes), so
 * N instances sharing one server/prefix can hold up to
 * N*maxEntries entries in total. Sharing a server does not share
 * capacity. Consequently `stats().size` counts only keys this
 * instance has touched (it cannot query Redis synchronously),
 * entries written by a dead instance are reclaimed only by their
 * TTL, by `clear()` on their owner, or lazily when a live
 * instance touches/invalidates the same key or tag — orphaned
 * `t:*` membership for dead instances is dropped by
 * `invalidateTag`, not eagerly swept.
 *
 * Transport is dependency-free: pass any `RedisExecutor` (an
 * existing client wrapper, or a test double), or let the
 * adapter open its own RESP connection from `connection`
 * options. `stats()` is synchronous in the `Cache` interface,
 * so counters and the live-key count are tracked locally for
 * the keys this instance has touched.
 */

export interface RedisExecutor {
  execute(args: ReadonlyArray<string>): Promise<unknown>
  close?: () => Promise<void> | void
}

export interface RedisConnectionOptions {
  /** e.g. `redis://user:pass@host:6379/0` or `rediss://…` for TLS. */
  url?: string
  host?: string
  port?: number
  username?: string
  password?: string
  database?: number
  tls?: boolean
  /** Per-command timeout for the built-in TCP executor (default 10s; 0 disables). */
  commandTimeoutMs?: number
}

export interface RedisCacheOptions extends MemoryCacheOptions {
  executor?: RedisExecutor
  connection?: RedisConnectionOptions
  /** Prefix for every Redis key this cache owns. Default `katalyst:cache:`. */
  keyPrefix?: string
}

export interface RedisCache extends Cache {
  close(): Promise<void>
}

interface Envelope {
  v: string | null
  u?: 1
  e: number | null
  t: Array<string>
  /** Per-store token (the storing leader's lock token): fencing undo deletes only an entry bearing its own token, never a concurrent leader's identical value. */
  o?: string
}

function asString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'string') {
    return value
  }
  if (value instanceof Uint8Array) {
    return new TextDecoder().decode(value)
  }
  return String(value)
}

function asNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(asString(value))
  return Number.isFinite(n) ? n : 0
}

function asArray(value: unknown): Array<string> {
  // Drop null elements (F-14) instead of coercing them to '' keys.
  return Array.isArray(value)
    ? value.flatMap((item) => (item === null || item === undefined ? [] : [asString(item) ?? '']))
    : []
}

/** Escape a user key/tag for embedding in a Redis key: base64url carries no glob (`*?[]`) or namespace characters, so user input can never collide with the `v:`/`t:`/`lock:` segments or break SCAN MATCH patterns. */
function encSegment(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url')
}

const LOCK_RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end"
const LOCK_RENEW_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end"
/** Compare-and-delete: DEL only when the current raw value is still exactly the envelope the caller read (F-16). */
const CAS_DEL_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end"

/**
 * Corruption of a stored envelope, distinguished by type (not by
 * message substring) so every read path — get/has/delete/clear/
 * invalidateTag and the set()/getOrSet() store paths that read the
 * old envelope — handles corrupt entries the same way, while real
 * transport/executor errors still propagate instead of being
 * mistaken for corruption (or vice versa).
 */
class CorruptEntryError extends Error {}

function isCorruptEntryError(error: unknown): boolean {
  return error instanceof CorruptEntryError
}

/** Parse/validate one raw stored string (single GET, no second read). */
function parseEnvelope(raw: string, key: string): Envelope {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new CorruptEntryError(
      `Redis cache entry for "${key}" is corrupt (invalid JSON envelope)`,
    )
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CorruptEntryError(`Redis cache entry for "${key}" is corrupt (non-object envelope)`)
  }
  const env = parsed as Partial<Envelope>
  const valid =
    'v' in env &&
    'e' in env &&
    't' in env &&
    ((typeof env.v === 'string' && env.u === undefined) || (env.v === null && env.u === 1)) &&
    (env.e === null || typeof env.e === 'number') &&
    Array.isArray(env.t) &&
    env.t.every((tag) => typeof tag === 'string') &&
    (env.o === undefined || typeof env.o === 'string')
  if (!valid) {
    throw new CorruptEntryError(
      `Redis cache entry for "${key}" is corrupt (invalid envelope shape)`,
    )
  }
  return {
    v: env.v as string | null,
    ...(env.u === 1 ? { u: 1 as const } : {}),
    e: env.e as number | null,
    t: [...(env.t as Array<string>)],
    ...(typeof env.o === 'string' ? { o: env.o } : {}),
  }
}

function envelopesEqual(a: Envelope, b: Envelope): boolean {
  return (
    a.v === b.v &&
    a.u === b.u &&
    a.e === b.e &&
    a.o === b.o &&
    a.t.length === b.t.length &&
    a.t.every((tag, i) => tag === b.t[i])
  )
}

class RedisCacheImpl implements RedisCache {
  readonly #executor: RedisExecutor
  readonly #prefix: string
  readonly #clock: { now(): number }
  readonly #defaultTtlMs: number | undefined
  readonly #maxEntries: number
  readonly #inflight = new Map<string, Promise<unknown>>()
  readonly #keys = new Set<string>()
  // maxEntries is a per-instance bound: the LRU sorted set is scoped
  // to this instance so eviction never removes another instance's
  // entries that happen to share the same key prefix/server.
  readonly #instanceId: string
  #setTail: Promise<void> = Promise.resolve()
  #hits = 0
  #misses = 0
  #evictions = 0
  #expirations = 0

  constructor(options: RedisCacheOptions) {
    this.#executor = options.executor ?? new TcpRedisExecutor(options.connection ?? {})
    this.#prefix = options.keyPrefix ?? 'katalyst:cache:'
    this.#clock = options.clock ?? { now: () => Date.now() }
    this.#defaultTtlMs = options.defaultTtlMs
    this.#maxEntries = options.maxEntries ?? 1000
    const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.()
    this.#instanceId = uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }

  #entryKey(key: string): string {
    return `${this.#prefix}v:${encSegment(key)}`
  }

  /** Unique per-store token (F-21): every stored envelope carries one, so a concurrently replaced entry is never byte-identical to the envelope a deleter read and CAS/GETDEL claims cannot mistake it for the original. */
  #newStoreToken(): string {
    const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.()
    return uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }

  #tagKey(tag: string): string {
    return `${this.#prefix}t:${encSegment(tag)}`
  }

  get #lruKey(): string {
    return `${this.#prefix}lru:${this.#instanceId}`
  }

  /** Per-instance like the LRU set: sweeping/cleanup on a miss only ever touches expiry membership this instance created, never a foreign instance's shared index entry. */
  get #expKey(): string {
    return `${this.#prefix}exp:${this.#instanceId}`
  }

  get #seqKey(): string {
    return `${this.#prefix}seq`
  }

  async #cmd(...args: Array<string>): Promise<unknown> {
    return this.#executor.execute(args)
  }

  async #readRaw(key: string): Promise<Envelope | undefined> {
    const raw = asString(await this.#cmd('GET', this.#entryKey(key)))
    if (raw === null) {
      return undefined
    }
    return parseEnvelope(raw, key)
  }

  /** #readRaw with the one corrupt-tolerant policy shared by every store path: corrupt reads as absent, transport errors propagate. */
  async #readRawTolerant(key: string): Promise<Envelope | undefined> {
    try {
      return await this.#readRaw(key)
    } catch (error) {
      if (isCorruptEntryError(error)) return undefined
      throw error
    }
  }

  /** Removal of orphan membership for a missing entry (F-3): own LRU/expiry indexes plus every shared `t:*` set, re-checking the entry is still gone before each SREM so a concurrent re-set keeps its membership. */
  async #purgeStaleMembership(key: string): Promise<void> {
    // Own indexes only (F-6): a full SCAN of every `t:*` set on each
    // first-time set/miss is O(N) on the hot path. Stale tag
    // membership is dropped lazily by invalidateTag, which re-reads
    // the envelope before removing.
    // F-19: re-check the entry is still gone before removing
    // membership, so a key concurrently re-set between the caller's
    // GET-null and here keeps the membership its re-set installed.
    if ((await this.#readRawTolerant(key)) !== undefined) return
    await this.#cmd('ZREM', this.#lruKey, key)
    await this.#cmd('ZREM', this.#expKey, key)
    this.#keys.delete(key)
  }

  /** SREM `tags` only when the current envelope (re-read now) does not carry the tag, so a stale envelope cannot strip a concurrent re-set's tag membership (F-5). */
  async #dropStaleTagMembership(key: string, tags: ReadonlyArray<string>): Promise<void> {
    if (tags.length === 0) return
    const current = await this.#readRawTolerant(key)
    for (const tag of tags) {
      if (!current?.t.includes(tag)) {
        await this.#cmd('SREM', this.#tagKey(tag), key)
      }
    }
  }

  async #remove(key: string, envelope?: Envelope): Promise<boolean> {
    // Single-GET CAS (F-16): parse the envelope from the exact raw
    // string the CAS compares against, and only delete when it is
    // still the envelope the caller read. `true` therefore means
    // this call deleted that exact envelope — never a concurrent
    // replacement, and never via purge when the entry merely
    // vanished (concurrent delete/PX expiry) — so callers may
    // count an expiration/eviction only on `true`.
    const entryKey = this.#entryKey(key)
    const raw = asString(await this.#cmd('GET', entryKey))
    if (raw === null) {
      await this.#purgeStaleMembership(key)
      return false
    }
    let env: Envelope | undefined
    try {
      env = parseEnvelope(raw, key)
    } catch (error) {
      if (!isCorruptEntryError(error)) throw error
      env = undefined
    }
    if (envelope !== undefined && (env === undefined || !envelopesEqual(env, envelope))) {
      return false
    }
    let deleted = false
    try {
      deleted = asNumber(await this.#cmd('EVAL', CAS_DEL_SCRIPT, '1', entryKey, raw)) > 0
    } catch {
      // No Lua CAS (F-21): fail closed — claim nothing and delete
      // nothing. A GET+DEL (or GETDEL-and-discard) fallback cannot
      // prove the value it removes is still the envelope read: a
      // concurrently replaced entry deleted that way was counted as
      // this caller's expiration/eviction (and lost). Returning
      // false keeps stats() exact; a later touch retries the Lua CAS.
      return false
    }
    if (!deleted) {
      const current = asString(await this.#cmd('GET', entryKey))
      if (current !== null) return false
      // Vanished without us deleting it: purge stale membership
      // for the envelope we read, but return false so no caller
      // counts an expiration/eviction for another deleter's work.
      return this.#purgeRemoved(key, env, false)
    }
    return this.#purgeRemoved(key, env, true)
  }

  async #purgeRemoved(key: string, env: Envelope | undefined, deleted = false): Promise<boolean> {
    for (const tag of env?.t ?? []) {
      await this.#cmd('SREM', this.#tagKey(tag), key)
    }
    await this.#cmd('ZREM', this.#lruKey, key)
    await this.#cmd('ZREM', this.#expKey, key)
    this.#keys.delete(key)
    return deleted
  }

  /** Fetch a live envelope, sweeping (and counting) it if expired. A corrupt envelope is a miss: delete it on a mutating read (get(), F-1) so one bad key cannot permanently break get() for that key; a read-only probe (has(), F-10) passes deleteCorrupt:false and leaves the corrupt evidence in place. */
  async #live(key: string, options?: { deleteCorrupt?: boolean }): Promise<Envelope | undefined> {
    let env: Envelope | undefined
    try {
      env = await this.#readRaw(key)
    } catch (error) {
      if (isCorruptEntryError(error)) {
        if (options?.deleteCorrupt !== false) {
          await this.#remove(key)
        }
        return undefined
      }
      throw error
    }
    if (env === undefined) {
      await this.#purgeStaleMembership(key)
      return undefined
    }
    if (env.e !== null && env.e <= this.#clock.now()) {
      if (await this.#remove(key, env)) {
        this.#expirations += 1
      }
      return undefined
    }
    this.#keys.add(key)
    return env
  }

  async #sweepExpired(except?: string): Promise<void> {
    const now = this.#clock.now()
    const expired = asArray(await this.#cmd('ZRANGEBYSCORE', this.#expKey, '-inf', String(now)))
    for (const key of expired) {
      if (key === except) {
        continue
      }
      // Corrupt entries are DELeted here too (F-7) so one bad key
      // cannot abort the whole sweep/set path. Only CorruptEntryError
      // may DEL: transport errors propagate instead of being masked
      // as a clean sweep with a DEL for a never-read entry (F-2).
      let env: Envelope | undefined
      try {
        env = await this.#readRaw(key)
      } catch (error) {
        if (isCorruptEntryError(error)) {
          await this.#remove(key)
          continue
        }
        throw error
      }
      if (env !== undefined && env.e !== null && env.e <= now) {
        if (await this.#remove(key, env)) {
          this.#expirations += 1
        }
        // CAS failed => concurrently re-set; stale exp member is
        // dropped by the live-env branch on a later sweep (F-18).
      } else if (env !== undefined) {
        // Live envelope (no expiry or future expiry from a
        // cross-instance overwrite): drop this instance's stale
        // exp member so it is not re-read on every sweep (F-18).
        await this.#cmd('ZREM', this.#expKey, key)
      } else {
        await this.#purgeStaleMembership(key)
      }
    }
  }

  async #touch(key: string): Promise<void> {
    // F-6: every LRU touch registers the key locally, so #keys never
    // diverges from LRU membership (e.g. #peek touch:true on a key
    // written by another instance).
    this.#keys.add(key)
    const seq = asNumber(await this.#cmd('INCR', this.#seqKey))
    await this.#cmd('ZADD', this.#lruKey, String(seq), key)
  }

  async get<T>(key: string): Promise<T | undefined> {
    const env = await this.#live(key)
    if (env === undefined) {
      this.#misses += 1
      return undefined
    }
    if (env.u === 1) {
      this.#hits += 1
      await this.#touch(key)
      return undefined
    }
    let value: T
    try {
      value = JSON.parse(env.v as string) as T
    } catch {
      await this.#remove(key, env)
      this.#misses += 1
      return undefined
    }
    this.#hits += 1
    await this.#touch(key)
    return value
  }

  async set<T>(key: string, value: T, options?: SetOptions): Promise<void> {
    return this.#setQueued(key, value, options)
  }

  /** Serialized write path; `storeToken` (getOrSet leader fencing) is stamped into the envelope by #setImpl. */
  #setQueued<T>(key: string, value: T, options?: SetOptions, storeToken?: string): Promise<void> {
    // Serialize writes on this instance so concurrent set() calls
    // cannot race the sweep/eviction accounting below.
    const run = this.#setTail.then(() => this.#setImpl(key, value, options, storeToken))
    this.#setTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async #setImpl<T>(
    key: string,
    value: T,
    options?: SetOptions,
    storeToken?: string,
  ): Promise<void> {
    const ttlMs = options?.ttlMs ?? this.#defaultTtlMs
    // Single rounded-up snapshot drives both the envelope expiry
    // and the PX argument, so they cannot diverge (F-12: a positive
    // fractional ttl such as 0.5 rounds up to 1ms instead of
    // truncating to a dead 0 that silently deletes a live entry;
    // MemoryCache rounds up identically). A ttl rounding to <=0 (or
    // non-finite) is already dead and must never be sent as
    // PX 0/Infinity, which Redis rejects.
    const px = ttlMs === undefined ? undefined : Math.ceil(ttlMs)
    if (px !== undefined && (!Number.isFinite(px) || px <= 0)) {
      // Already dead: checked before serialising, and never store a
      // persistent string (PX 0 is also rejected by Redis) or count
      // it in LRU/expiry indexes. Count an expiration only when the
      // prior entry was itself already expired (F-1): removing a
      // live entry via an explicit dead set is a delete, not an expiry.
      const old = await this.#readRawTolerant(key)
      // Count only on #remove true (F-16): a CAS mismatch, PX-expired
      // entry or EVAL failure means this call removed nothing.
      if (await this.#remove(key, old)) {
        if (old !== undefined && old.e !== null && old.e <= this.#clock.now()) {
          this.#expirations += 1
        } else if (old !== undefined) {
          this.#evictions += 1
        }
      }
      return
    }
    const expiresAt = px === undefined ? null : this.#clock.now() + px
    const tags = [...new Set(options?.tags ?? [])]
    let payload: string | undefined
    if (value !== undefined) {
      payload = JSON.stringify(value)
      if (payload === undefined) {
        throw new TypeError(`Redis cache cannot store a non-JSON-serialisable value for "${key}"`)
      }
    }
    const envelope: Envelope = {
      v: payload ?? null,
      ...(value === undefined ? { u: 1 as const } : {}),
      e: expiresAt,
      t: tags,
      // F-21: always stamp a unique per-store token (the leader's
      // fencing token when given), never a bare value-identical
      // envelope a concurrent replacement could collide with.
      o: storeToken ?? this.#newStoreToken(),
    }
    const old = await this.#readRawTolerant(key)
    if (this.#maxEntries <= 0) {
      // Capacity zero stores nothing: reuse the already-read envelope (F-2).
      // #remove is the single purge (own indexes + stale tags); count
      // an expiration only when the prior entry was itself expired,
      // exactly once — mirroring the dead-ttl branch above and
      // MemoryCache, with no second purge path to double-count.
      // Count only on #remove true (F-16), as in the dead-TTL branch.
      if (await this.#remove(key, old)) {
        if (old !== undefined && old.e !== null && old.e <= this.#clock.now()) {
          this.#expirations += 1
        } else if (old !== undefined) {
          this.#evictions += 1
        }
      }
      return
    }
    const staleTags = (old?.t ?? []).filter((tag) => !tags.includes(tag))
    if (old === undefined) {
      await this.#purgeStaleMembership(key)
    }
    const setArgs = ['SET', this.#entryKey(key), JSON.stringify(envelope)]
    // Always PX (F-4): Redis-side physical expiry backstops the envelope's logical expiry, so entries cannot live indefinitely when an injected clock is skewed/replaced.
    if (px !== undefined) {
      setArgs.push('PX', String(px))
    }
    await this.#cmd(...setArgs)
    await this.#touch(key)
    if (expiresAt === null) {
      await this.#cmd('ZREM', this.#expKey, key)
    } else {
      await this.#cmd('ZADD', this.#expKey, String(expiresAt), key)
    }
    for (const tag of tags) {
      await this.#cmd('SADD', this.#tagKey(tag), key)
    }
    await this.#dropStaleTagMembership(key, staleTags)
    this.#keys.add(key)
    await this.#sweepExpired(key)
    // Re-read ZCARD each round: #remove may find the entry already
    // gone (PX-expired) while concurrent touches change the set, so a
    // locally decremented size can diverge from the actual count.
    const attemptedEvictions = new Set<string>()
    while (asNumber(await this.#cmd('ZCARD', this.#lruKey)) > this.#maxEntries) {
      // F-17: pick the oldest not-yet-attempted candidate instead of
      // always re-reading index 0 — a candidate whose envelope kept
      // changing (both CAS attempts failed against a live replacement)
      // is skipped this round and the next-oldest is evicted, so the
      // bound is still enforced rather than breaking with ZCARD high.
      const candidates = asArray(await this.#cmd('ZRANGE', this.#lruKey, '0', '-1'))
      const oldest = candidates.find((candidate) => !attemptedEvictions.has(candidate))
      if (oldest === undefined) {
        break
      }
      attemptedEvictions.add(oldest)
      if (await this.#remove(oldest)) {
        this.#evictions += 1
        continue
      }
      // #remove false may mean the entry was concurrently replaced
      // (live, CAS mismatch) — never purge a live key's LRU
      // membership. Re-read and retry once with the current envelope;
      // purge only when the entry is actually gone.
      const current = await this.#readRawTolerant(oldest)
      if (current === undefined) {
        await this.#purgeStaleMembership(oldest)
        continue
      }
      if (await this.#remove(oldest, current)) {
        this.#evictions += 1
        continue
      }
      const again = await this.#readRawTolerant(oldest)
      if (again === undefined) {
        await this.#purgeStaleMembership(oldest)
        continue
      }
      if (!envelopesEqual(again, current)) {
        // Changed live envelope: leave it (and its membership) alone
        // and evict the next-oldest candidate this round (F-17).
        continue
      }
      // Same envelope proven by two re-reads but Lua CAS unavailable
      // (e.g. ACL-denied EVAL): delete the value itself — not just
      // LRU membership — so get() cannot still read it and values do
      // not accumulate past the per-instance bound while stats()
      // reports evictions (F-17). Count only when DEL removed it.
      const deleted = asNumber(await this.#cmd('DEL', this.#entryKey(oldest)))
      if (await this.#purgeRemoved(oldest, current, deleted > 0)) {
        this.#evictions += 1
      }
    }
  }

  async delete(key: string): Promise<boolean> {
    // Explicit removal DELs a corrupt entry (F-7) and reports it
    // removed, even though #live now treats corruption as a
    // delete-on-read miss for get()/has().
    let env: Envelope | undefined
    try {
      env = await this.#readRaw(key)
    } catch (error) {
      if (isCorruptEntryError(error)) {
        return this.#remove(key)
      }
      throw error
    }
    if (env === undefined) {
      await this.#purgeStaleMembership(key)
      return false
    }
    if (env.e !== null && env.e <= this.#clock.now()) {
      if (await this.#remove(key, env)) {
        this.#expirations += 1
      }
      return false
    }
    return this.#remove(key, env)
  }

  async has(key: string): Promise<boolean> {
    // Read-only probe (F-10): a corrupt entry reports false but
    // is not DELeted here — destroying it is get()'s documented
    // delete-on-read miss, not a silent side effect of probing.
    return (await this.#live(key, { deleteCorrupt: false })) !== undefined
  }

  /** Internal probe: deliberately stat-neutral. The getOrSet facade counts exactly one hit (served from cache) or one miss (factory ran) per call, not one per poll. */
  async #peek<T>(
    key: string,
    options?: { touch?: boolean },
  ): Promise<{ found: true; value: T } | { found: false }> {
    // Stat-neutral and side-effect-free: read the raw envelope
    // without #live's expiration counting/purging, so repeated
    // polls (including over an expired entry) count nothing and
    // purge nothing. Expiry is observed and counted once by the
    // next real get()/set() that encounters the dead entry.
    let env: Envelope | undefined
    try {
      env = await this.#readRaw(key)
    } catch (error) {
      // Corrupt entry is a miss for getOrSet (F-1): the leader's
      // store overwrites it. Stay side-effect-free here (no DEL).
      if (isCorruptEntryError(error)) return { found: false }
      throw error
    }
    if (env === undefined) return { found: false }
    if (env.e !== null && env.e <= this.#clock.now()) return { found: false }
    // Cached undefined is a miss for getOrSet (legacy semantics, F-14).
    if (env.u === 1) return { found: false }
    let value: T
    try {
      value = JSON.parse(env.v as string) as T
    } catch {
      return { found: false }
    }
    // Only a value actually returned touches LRU (F-7): misses
    // above (cached undefined, corrupt inner value) must not
    // INCR/ZADD and distort LRU order. Polling callers also pass
    // touch:false (F-4) so repeated polls stay side-effect-free.
    if (options?.touch !== false) await this.#touch(key)
    return { found: true, value }
  }

  async getOrSet<T>(key: string, factory: () => Promise<T> | T, options?: SetOptions): Promise<T> {
    let countedHit = false
    // Final-hit path (F-2/F-4): counts exactly one hit for THIS
    // call and touches LRU once. Polling peeks stay touch:false;
    // only a value actually returned to this caller touches.
    const hit = async (value: T): Promise<T> => {
      if (!countedHit) {
        countedHit = true
        this.#hits += 1
        this.#keys.add(key)
        await this.#touch(key)
      }
      return value
    }
    // Loop (F-2): the #inflight check below and the .set() after
    // the leader IIFE are in one synchronous segment (no await
    // between them in this iteration), so exactly one caller
    // becomes leader. Waiters whose leader failed `continue` to
    // re-peek/re-check instead of falling through past an await,
    // which let several waiters each create a competing pending.
    for (;;) {
      const cached = await this.#peek<T>(key, { touch: false })
      if (cached.found) return hit(cached.value)
      const existing = this.#inflight.get(key)
      if (existing) {
        try {
          // Waiter on a same-instance leader: no hit counted (F-5),
          // matching MemoryCache — the leader already counted the
          // single miss for this factory run; counting a hit per
          // waiter inflated hits for a concurrent-miss cohort.
          // A later sequential call peeks the cached value and hits.
          const waited = (await existing) as T
          return waited
        } catch (error) {
          this.#misses += 1
          // Share the leader's rejection (F-15): this cohort must
          // not retry as a new leader. A later sequential call retries.
          // The waiter never deletes #inflight (F-20): the leader's
          // finally is the sole deleter (guarded on its own pending
          // promise), so a waiter arriving after the leader rejected
          // but before that finally runs cannot delete a new leader's
          // entry installed after this cohort's entry is cleared.
          throw error
        }
      }
      const pending = (async (): Promise<T> => {
        // Cross-instance leader election: SET NX PX lock in Redis,
        // renewed while the leader works and released with an atomic
        // Lua compare-and-delete. Non-leaders poll the entry (and the
        // lock, so a failed leader is retried promptly on release)
        // instead of running factory.
        const lockKey = `${this.#prefix}lock:${encSegment(key)}`
        const token =
          (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.() ??
          `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
        const lockMs = 10_000
        // Inactivity deadline (F-1): renewed only when the lock
        // token *changes* (a new leader took over — progress), not
        // on every sighting of the same leader renewing its lock.
        // A stuck leader renewing forever therefore hits the 30s
        // deadline instead of extending it indefinitely.
        let deadline = Date.now() + 30_000
        let seenLockToken: string | null = null
        // Absolute cap independent of lock liveness, checked before
        // sleeping: token churn must not keep waiters polling forever.
        const absoluteDeadline = Date.now() + 300_000
        // F-19: exponential backoff with jitter between polls, so
        // Redis command load does not scale as a fixed 5ms per waiter;
        // reset when a new leader token is observed (progress).
        let pollDelayMs = 5
        let acquired = false
        for (;;) {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          try {
            const r = await this.#cmd('SET', lockKey, token, 'NX', 'PX', String(lockMs))
            if (asString(r) === 'OK') {
              acquired = true
              break
            }
          } catch (error) {
            // A Redis error is not "no lock" (F-4): fail closed
            // instead of running factory unlocked alongside a leader.
            throw error
          }
          if (Date.now() > deadline || Date.now() > absoluteDeadline) break
          await new Promise((resolve) =>
            setTimeout(resolve, pollDelayMs + Math.random() * pollDelayMs),
          )
          pollDelayMs = Math.min(pollDelayMs * 2, 250)
          const after = await this.#peek<T>(key, { touch: false })
          if (after.found) return hit(after.value)
          const lockAlive = asString(await this.#cmd('GET', lockKey).catch(() => null))
          if (lockAlive === null) {
            // Observed a leader lock that vanished with no stored
            // value: that leader failed (F-15). Share its failure
            // instead of becoming a second leader for this cohort.
            if (seenLockToken !== null) {
              // The leader may have stored (especially a stored
              // undefined, which #peek always reports as a miss) and
              // released the lock after the post-sleep peek above:
              // re-read the raw envelope before declaring failure.
              const stored = await this.#readRawTolerant(key)
              // F-18: only a live (unexpired) just-stored entry is
              // served, exactly as #peek decides — an entry expired
              // by the injected clock is a miss even when it bears
              // this cohort leader's store token, never served stale.
              // A cached-undefined returns stat-neutrally only when
              // it bears this cohort leader's store token (its
              // lock token, F-15): like the same-instance waiter
              // (F-5: no hit for a waiter), whose waited value is
              // provably the leader's. A pre-existing cached-
              // undefined the failed leader never overwrote has a
              // different token — serving it would mask the leader
              // failure and skip the legacy recompute, so it falls
              // through to become the next leader below.
              if (stored !== undefined && (stored.e === null || stored.e > this.#clock.now())) {
                if (stored.u === 1 && stored.o === seenLockToken) return undefined as T
                // A non-matching cached-undefined must not reach the
                // parse below (JSON.parse(null) would yield a hit on
                // null): it falls through to become the next leader.
                if (stored.u !== 1) {
                  try {
                    return hit(JSON.parse(stored.v as string) as T)
                  } catch {
                    // Unparseable value: fall through to leader failure.
                  }
                }
              }
              // No live parseable value (leader failed without
              // storing, expired by the injected clock/PX race,
              // cached-undefined since expired, unparseable, or a
              // pre-existing cached-undefined bearing another
              // store token): no leader remains, so do not break to
              // a lock-timeout that stalls this cohort until a later
              // sequential call (F-15). Continue the election loop
              // and become the next leader; the deadline checks at
              // the top of the loop still bound repeated failed
              // elections. Only a cached-undefined bearing this
              // cohort leader's own store token was returned above,
              // so a just-finished leader's undefined is not
              // recomputed, while a stale one is.
              if (Date.now() > deadline || Date.now() > absoluteDeadline) break
              continue
            }
            continue
          }
          // Only a token *change* (a new leader took over) renews
          // the inactivity deadline; the same leader renewing its
          // own lock forever must hit the deadline, not extend it.
          if (lockAlive !== seenLockToken) {
            seenLockToken = lockAlive
            deadline = Date.now() + 30_000
            pollDelayMs = 5
          }
          if (Date.now() > deadline || Date.now() > absoluteDeadline) break
        }
        if (!acquired) {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          throw new Error(`Timed out waiting for cache lock for "${key}"; retry the call`)
        }
        try {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          this.#misses += 1
          let renewTimer: ReturnType<typeof setInterval> | undefined
          let lockLost = false
          if (acquired) {
            renewTimer = setInterval(() => {
              void (async () => {
                try {
                  const r = await this.#cmd(
                    'EVAL',
                    LOCK_RENEW_SCRIPT,
                    '1',
                    lockKey,
                    token,
                    String(lockMs),
                  )
                  if (asNumber(r) === 0) {
                    lockLost = true
                  }
                } catch {
                  lockLost = true
                }
              })()
            }, lockMs / 3)
            renewTimer.unref?.()
          }
          try {
            const value = await factory()
            // Fencing (F-3/F-6): keep renewing through the token
            // check AND the store below — stopping renewal first
            // let a slow set() (sweep/eviction) outlive the PX and
            // let a stale leader overwrite a re-acquired lock's
            // value. The finally clears the timer after the store.
            if (lockLost) {
              throw new Error(
                `Cache lock for "${key}" was lost while factory ran; refusing to store`,
              )
            }
            const currentLock = asString(await this.#cmd('GET', lockKey).catch(() => null))
            if (currentLock !== token) {
              throw new Error(
                `Cache lock for "${key}" was lost while factory ran; refusing to store`,
              )
            }
            await this.#setQueued(key, value, options, token)
            // Re-verify after the store: if the lock was lost while
            // set() ran, undo only our own value (never a new
            // leader's different value) and fail instead of
            // returning a stale store as success.
            let lostAfterStore = lockLost
            if (!lostAfterStore) {
              try {
                lostAfterStore = asString(await this.#cmd('GET', lockKey)) !== token
              } catch {
                // Fail closed, exactly like the pre-store check: an
                // unverifiable lock after the store is treated as
                // lost, so a stale leader cannot keep a store made
                // while its lock state was unknown.
                lostAfterStore = true
              }
            }
            if (lostAfterStore) {
              const stored = await this.#readRawTolerant(key)
              // Per-store token, not value equality: a concurrent new
              // leader may have stored an identical value under its
              // own token, and that entry is not ours to delete.
              const ours = stored !== undefined && stored.o === token
              if (ours) await this.#remove(key, stored)
              throw new Error(
                `Cache lock for "${key}" was lost while factory ran; refusing to store`,
              )
            }
            return value
          } finally {
            if (renewTimer !== undefined) clearInterval(renewTimer)
          }
        } finally {
          if (acquired) {
            try {
              await this.#cmd('EVAL', LOCK_RELEASE_SCRIPT, '1', lockKey, token)
            } catch {
              // best-effort lock release; PX expiry is the backstop
            }
          }
        }
      })()
      this.#inflight.set(key, pending)
      try {
        return await pending
      } catch (error) {
        // A lock-timeout failure ran no factory and served no hit:
        // count it once as a miss for this caller (F-22).
        if (error instanceof Error && error.message.includes('Timed out waiting for cache lock')) {
          this.#misses += 1
        }
        throw error
      } finally {
        if (this.#inflight.get(key) === pending) this.#inflight.delete(key)
      }
    }
  }

  async invalidateTag(tag: string): Promise<number> {
    const keys = asArray(await this.#cmd('SMEMBERS', this.#tagKey(tag)))
    let removed = 0
    for (const key of keys) {
      // Corrupt entry (F-7): DEL it and drop this tag's membership
      // instead of aborting invalidateTag on the first bad key. Only
      // CorruptEntryError takes this path (F-6): a transient transport
      // failure on this read must propagate, never delete a live entry
      // whose re-read inside #remove happens to succeed.
      let env: Envelope | undefined
      try {
        env = await this.#readRaw(key)
      } catch (error) {
        if (!isCorruptEntryError(error)) {
          throw error
        }
        if (await this.#remove(key)) {
          removed += 1
        } else {
          await this.#purgeStaleMembership(key)
        }
        // The corrupt envelope's tags are unknown, so #remove could
        // not SREM this tag (F-7): drop its membership explicitly.
        await this.#cmd('SREM', this.#tagKey(tag), key)
        continue
      }
      if (env?.t.includes(tag)) {
        if (await this.#remove(key, env)) {
          removed += 1
        }
      } else if (env !== undefined) {
        // Stale tag membership (entry re-set without this tag, or its
        // value expired via PX and was replaced): drop only the member.
        await this.#cmd('SREM', this.#tagKey(tag), key)
      } else {
        // Envelope gone: drop only this tag's membership (the tag
        // invalidateTag was asked for), plus own-instance indexes.
        await this.#cmd('SREM', this.#tagKey(tag), key)
        await this.#purgeStaleMembership(key)
      }
    }
    return removed
  }

  async clear(): Promise<void> {
    // Scoped to keys this instance owns (its touched-key set + its
    // own LRU members): never DELs another instance's LRU/expiry/seq
    // or lock keys that merely share the prefix.
    const owned = new Set<string>([
      ...this.#keys,
      ...asArray(await this.#cmd('ZRANGE', this.#lruKey, '0', '-1')),
    ])
    for (const key of owned) {
      // Corrupt entry (F-7): DEL it and keep clearing the rest —
      // one bad key must not abort clear() midway. Only
      // CorruptEntryError takes that path (F-6): a transient
      // transport/executor failure propagates instead of being
      // swallowed as corruption (which could DEL based on a
      // failed re-read or report success while entries remain),
      // matching invalidateTag()/delete().
      let env: Envelope | undefined
      try {
        env = await this.#readRaw(key)
      } catch (error) {
        if (!isCorruptEntryError(error)) {
          throw error
        }
        await this.#remove(key)
        continue
      }
      if (env === undefined) {
        await this.#purgeStaleMembership(key)
      } else {
        await this.#remove(key, env)
      }
    }
    await this.#cmd('DEL', this.#lruKey, this.#expKey)
    this.#keys.clear()
  }

  stats(): CacheStats {
    return {
      size: this.#keys.size,
      hits: this.#hits,
      misses: this.#misses,
      evictions: this.#evictions,
      expirations: this.#expirations,
    }
  }

  async close(): Promise<void> {
    await this.#executor.close?.()
  }
}

export function createRedisCache(options: RedisCacheOptions = {}): RedisCache {
  return new RedisCacheImpl(options)
}

/* ------------------------------------------------------------------ */
/* Minimal RESP2 TCP executor (lazy node:net / node:tls import).       */
/* ------------------------------------------------------------------ */

type RespValue = string | number | Buffer | null | Array<RespValue>

interface Waiter {
  socket: Socket
  resolve(value: unknown): void
  reject(error: Error): void
}

function encodeCommand(args: ReadonlyArray<string>): Buffer {
  const parts: Array<Buffer> = [Buffer.from(`*${args.length}\r\n`, 'utf8')]
  for (const arg of args) {
    const body = Buffer.from(arg, 'utf8')
    parts.push(Buffer.from(`$${body.length}\r\n`, 'utf8'), body, Buffer.from('\r\n', 'utf8'))
  }
  return Buffer.concat(parts)
}

/** Caps against a compromised/buggy server forcing unbounded memory/CPU (F-7). */
const MAX_RESP_BULK_BYTES = 64 * 1024 * 1024
const MAX_RESP_ARRAY_ITEMS = 1_000_000
const MAX_RESP_DEPTH = 32
const MAX_BUFFERED_BYTES = 64 * 1024 * 1024

/** Line end accepting CRLF or bare LF; a trailing '\r' with no '\n' yet is incomplete (split CRLF across chunks just waits). */
function respLineEnd(
  buffer: Buffer,
  offset: number,
): { lineEnd: number; afterLine: number } | null {
  const lf = buffer.indexOf(0x0a, offset)
  if (lf === -1) return null
  return { lineEnd: lf > offset && buffer[lf - 1] === 0x0d ? lf - 1 : lf, afterLine: lf + 1 }
}

function parseResp(
  buffer: Buffer,
  offset: number,
  depth = 0,
): { value: RespValue | Error; next: number } | null {
  if (depth > MAX_RESP_DEPTH) {
    // Protocol error: consume the whole buffer so no tail bytes
    // can be reparsed as replies on this socket before it is destroyed.
    return {
      value: new Error('Redis protocol error: array nesting too deep'),
      next: buffer.length,
    }
  }
  if (offset >= buffer.length) {
    return null
  }
  const type = String.fromCharCode(buffer[offset] ?? 0)
  const le = respLineEnd(buffer, offset)
  if (le === null) {
    return null
  }
  const lineEnd = le.lineEnd
  const line = buffer.toString('utf8', offset + 1, lineEnd)
  const afterLine = le.afterLine
  if (type === '+') {
    return { value: line, next: afterLine }
  }
  if (type === '-') {
    return { value: new Error(`Redis error: ${line}`), next: afterLine }
  }
  if (type === ':') {
    if (!/^-?\d+$/.test(line)) {
      return {
        value: new Error(`Redis protocol error: invalid integer: ${line}`),
        next: buffer.length,
      }
    }
    return { value: Number(line), next: afterLine }
  }
  if (type === '$') {
    // F-6: only -1 (null) or a non-negative integer length is
    // valid; anything else is a protocol error on this reply,
    // not a (misaligned) value.
    if (!/^-?\d+$/.test(line)) {
      return {
        value: new Error(`Redis protocol error: invalid bulk length: ${line}`),
        next: buffer.length,
      }
    }
    const length = Number(line)
    if (length === -1) {
      return { value: null, next: afterLine }
    }
    if (length < -1 || length > MAX_RESP_BULK_BYTES) {
      return {
        value: new Error(`Redis protocol error: invalid bulk length: ${line}`),
        next: buffer.length,
      }
    }
    const payloadEnd = afterLine + length
    if (buffer.length <= payloadEnd) {
      return null
    }
    // Terminator is CRLF per spec; accept bare LF from lax servers.
    // A lone trailing '\r' is incomplete (split CRLF) — wait.
    const termByte = buffer[payloadEnd] as number
    const termLen = termByte === 0x0d ? 2 : termByte === 0x0a ? 1 : 0
    if (termLen === 0) {
      return {
        value: new Error('Redis protocol error: invalid bulk terminator'),
        next: buffer.length,
      }
    }
    if (buffer.length < payloadEnd + termLen) {
      return null
    }
    return {
      // Bulk strings are bytes: copy them out as a Buffer so
      // non-UTF8 payloads survive and multi-byte characters split
      // across chunks are only decoded by callers once complete.
      value: Buffer.from(buffer.subarray(afterLine, afterLine + length)),
      next: payloadEnd + termLen,
    }
  }
  if (type === '*') {
    if (!/^-?\d+$/.test(line) || Number(line) < -1) {
      return {
        value: new Error(`Redis protocol error: invalid array length: ${line}`),
        next: buffer.length,
      }
    }
    const count = Number(line)
    if (count === -1) {
      return { value: null, next: afterLine }
    }
    if (count > MAX_RESP_ARRAY_ITEMS) {
      return {
        value: new Error(`Redis protocol error: invalid array length: ${line}`),
        next: buffer.length,
      }
    }
    const items: Array<RespValue> = []
    let cursor = afterLine
    let firstError: Error | undefined
    for (let i = 0; i < count; i += 1) {
      const item = parseResp(buffer, cursor, depth + 1)
      if (item === null) {
        // A nested protocol error already consumed the buffer:
        // surface it now instead of treating the tail as incomplete
        // and reparsing it as top-level replies on this socket.
        return firstError !== undefined ? { value: firstError, next: buffer.length } : null
      }
      // Consume every remaining element before surfacing a nested
      // error: returning at the error element would leave the rest
      // of this array to be parsed as top-level replies, settling
      // unrelated FIFO waiters out of order.
      if (item.value instanceof Error) {
        firstError ??= item.value
      } else {
        items.push(item.value)
      }
      cursor = item.next
    }
    return firstError !== undefined
      ? { value: firstError, next: cursor }
      : { value: items, next: cursor }
  }
  return { value: new Error(`Unknown RESP type byte: ${type}`), next: buffer.length }
}

/** Byte length of the reply at `start` when cheaply known, else null. Relative to `start`. Handles nested arrays recursively (F-22): an incomplete nested element with a declared bulk length yields the whole reply's total, so #onData waits without concat/reparse per chunk instead of returning null for any non-bulk element. */
function expectedReplyBytes(buffer: Buffer, start: number): number | null {
  return expectedReplyBytesAt(buffer, start, 0)
}

function expectedReplyBytesAt(buffer: Buffer, start: number, depth: number): number | null {
  if (depth > MAX_RESP_DEPTH) return null
  if (start >= buffer.length) return null
  const le = respLineEnd(buffer, start)
  if (le === null) return null
  const type = String.fromCharCode(buffer[start] ?? 0)
  const afterLine = le.afterLine - start
  if (type === '+' || type === '-' || type === ':') return afterLine
  if (type === '$') {
    // Validate exactly like parseResp (F-2): parseInt acceptance of
    // trailing junk ('12x') or huge/negative lengths would pin
    // `expected` out of reach, suppressing concat/reparse and
    // walking to MAX_BUFFERED instead of the prompt protocol
    // error parseResp raises. Invalid -> null forces reparse.
    const line = buffer.toString('utf8', start + 1, le.lineEnd)
    if (!/^-?\d+$/.test(line)) return null
    const length = Number(line)
    if (length === -1) return afterLine
    if (length < -1 || length > MAX_RESP_BULK_BYTES) return null
    // A complete payload with a bad terminator is a protocol error:
    // return null to force the reparse that raises it.
    const payloadEnd = le.afterLine + length
    if (buffer.length > payloadEnd) {
      const termByte = buffer[payloadEnd] as number
      if (termByte !== 0x0d && termByte !== 0x0a) return null
    }
    // Minimum terminator (F-4): bare-LF servers use 1 byte, CRLF
    // uses 2. Returning +1 lets #onData reparse as soon as a
    // bare-LF reply is complete; for CRLF, parseResp returns null
    // on the lone '\r' and the next chunk completes it.
    return afterLine + length + 1
  }
  if (type === '*') {
    const line = buffer.toString('utf8', start + 1, le.lineEnd)
    if (!/^-?\d+$/.test(line)) return null
    const count = Number(line)
    if (count === -1) return afterLine
    if (count < -1 || count > MAX_RESP_ARRAY_ITEMS) return null
    let cursor = start + afterLine
    for (let i = 0; i < count; i += 1) {
      if (cursor >= buffer.length) return null
      const elemBytes = expectedReplyBytesAt(buffer, cursor, depth + 1)
      if (elemBytes === null) return null
      // Incomplete element (declared total beyond the buffer): its
      // end is a watermark even when it is not the last element
      // (F-18). Remaining elements have no headers yet, so the
      // whole array's total is unknowable, but #onData only needs
      // a lower bound: returning elemEnd makes it wait for this
      // element to complete instead of concat/reparsing the
      // buffered prefix on every chunk. Once reached, the reparse
      // advances to the next element and recomputes a watermark.
      const elemEnd = cursor + elemBytes
      if (buffer.length < elemEnd) {
        // F-17: for a non-last element elemEnd-start would truncate
        // the watermark — the reply necessarily continues past this
        // element, so reparsing the moment it completes (only to
        // recompute an unknown total while awaiting the next
        // header) wastes a concat/reparse per element. Watermark
        // one byte past the element instead: #onData keeps waiting
        // until at least the next element's first byte arrives,
        // then reparses once. The last element's end is the exact
        // reply total.
        return i === count - 1 ? elemEnd - start : elemEnd - start + 1
      }
      cursor = elemEnd
    }
    return cursor - start
  }
  return null
}

interface ResolvedConnection {
  host: string
  port: number
  username?: string
  password?: string
  database: number
  tls: boolean
  commandTimeoutMs: number
}

function assertDatabaseIndex(value: unknown, source: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid Redis database index from ${source}: ${String(value)}`)
  }
  return value
}

function safeDecodeURIComponent(value: string, source: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // Userinfo only (F-16): a literal `%` in a password placed raw
    // in the URL is not valid percent-encoding; pass it through
    // untouched instead of failing/double-decoding. Database-index
    // segments still fail the /^\d+$/ check in the caller.
    return value
  }
}

function resolveConnection(options: RedisConnectionOptions): ResolvedConnection {
  let fromUrl: Partial<ResolvedConnection> = {}
  if (options.url) {
    const url = new URL(options.url)
    let database = 0
    if (url.pathname.length > 1) {
      const segment = safeDecodeURIComponent(url.pathname.slice(1), 'URL')
      // Fail fast in the constructor: Number('/abc')/Number('/1.5')
      // would otherwise be sent as `SELECT NaN`/`SELECT 1.5` on
      // first use, far from the bad URL.
      if (!/^\d+$/.test(segment)) {
        throw new Error(`Invalid Redis database index in connection URL: /${segment}`)
      }
      database = assertDatabaseIndex(Number(segment), 'connection URL')
    }
    fromUrl = {
      host: url.hostname,
      port: url.port ? Number(url.port) : 6379,
      username: url.username ? safeDecodeURIComponent(url.username, 'URL userinfo') : undefined,
      password: url.password ? safeDecodeURIComponent(url.password, 'URL userinfo') : undefined,
      database,
      tls: url.protocol === 'rediss:',
    }
  }
  const host = options.host ?? fromUrl.host ?? '127.0.0.1'
  const port = options.port ?? fromUrl.port ?? 6379
  if (!host) {
    throw new Error('Invalid Redis host: host must not be empty')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid Redis port: ${String(port)} (expected an integer 1-65535)`)
  }
  return {
    host,
    port,
    username: options.username ?? fromUrl.username,
    password: options.password ?? fromUrl.password,
    database:
      options.database !== undefined
        ? assertDatabaseIndex(options.database, 'connection options')
        : (fromUrl.database ?? 0),
    tls: options.tls ?? fromUrl.tls ?? false,
    commandTimeoutMs: options.commandTimeoutMs ?? 10_000,
  }
}

class TcpRedisExecutor implements RedisExecutor {
  readonly #connection: ResolvedConnection
  #socket: Socket | undefined
  #connectingSocket: Socket | undefined
  #connecting: Promise<Socket> | undefined
  // (F-4) Chunks are accumulated without concatenating/reparsing
  // on every arrival; `expected` is the byte length of the first
  // incomplete reply when it is cheaply known (bulk/simple), so a
  // large incomplete reply is only materialised once complete.
  readonly #buffers = new Map<
    Socket,
    { chunks: Array<Buffer>; length: number; expected: number | null }
  >()
  readonly #waiters: Array<Waiter> = []
  #pending = 0
  #closed = false

  #refSocket(socket: Socket): void {
    try {
      socket.ref()
    } catch {
      // already destroyed
    }
  }

  #maybeUnref(socket: Socket): void {
    if (this.#pending === 0 && !this.#closed) {
      try {
        socket.unref()
      } catch {
        // already destroyed
      }
    }
  }

  constructor(options: RedisConnectionOptions) {
    this.#connection = resolveConnection(options)
  }

  async #ensure(): Promise<Socket> {
    if (this.#closed) {
      throw new Error('Redis executor is closed')
    }
    if (this.#socket) {
      return this.#socket
    }
    if (this.#connecting) {
      const joining = this.#connecting
      try {
        return await joining
      } catch (error) {
        if (this.#connecting === joining) this.#connecting = undefined
        throw error
      }
    }
    this.#connecting = (async () => {
      const { host, port, tls } = this.#connection
      const socket: Socket = tls
        ? (await import('node:tls')).connect({ host, port, servername: host })
        : (await import('node:net')).connect({ host, port })
      // Register synchronously on creation (F-7) so close() can destroy this socket even before the connect handshake starts.
      this.#connectingSocket = socket
      if (this.#closed) {
        this.#connectingSocket = undefined
        socket.destroy()
        throw new Error('Redis executor is closed')
      }
      this.#refSocket(socket)
      socket.on('data', (chunk: Buffer) => this.#onData(socket, chunk))
      socket.on('error', (error: Error) => this.#onSocketDown(socket, error))
      socket.on('close', () => this.#onSocketDown(socket, new Error('Redis connection closed')))
      await new Promise<void>((resolve, reject) => {
        // commandTimeoutMs=0 disables the connect timeout too, matching the documented per-command semantics (F-8); the socket itself is ref'd until connect settles.
        const timeoutMs = this.#connection.commandTimeoutMs
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                socket.destroy(new Error('Redis connection timed out'))
                reject(new Error('Redis connection timed out'))
              }, timeoutMs)
            : undefined
        const clear = () => {
          if (timer !== undefined) clearTimeout(timer)
        }
        socket.once('connect', () => {
          clear()
          resolve()
        })
        socket.once('error', (error: Error) => {
          clear()
          reject(error)
        })
        socket.once('close', () => {
          clear()
          reject(new Error('Redis connection closed'))
        })
      })
      if (this.#closed) {
        socket.destroy()
        throw new Error('Redis executor is closed')
      }
      // Authenticate/select on the local socket first; only publish
      // it as #socket once ready, so a failure cannot leave an
      // unauthenticated socket cached for later commands. Handshake
      // commands go through the same generation-checked #rawOn as
      // user commands, and user commands cannot be written until
      // #ensure() resolves (after the AUTH/SELECT replies have been
      // consumed from the FIFO waiter queue), so reply ordering is
      // preserved across the handshake and across reconnects.
      try {
        const { username, password, database } = this.#connection
        if (password !== undefined) {
          await this.#rawOn(socket, username ? ['AUTH', username, password] : ['AUTH', password])
        }
        if (database !== 0) {
          await this.#rawOn(socket, ['SELECT', String(database)])
        }
      } catch (error) {
        this.#buffers.delete(socket)
        socket.destroy()
        throw error
      }

      // F-5: publish only if still the current generation — close()
      // clears #connectingSocket/#closed, so a setup racing close
      // must never cache a destroyed socket. Check+assign together.
      if (this.#closed || socket.destroyed || this.#connectingSocket !== socket) {
        socket.destroy()
        throw new Error('Redis executor is closed')
      }
      this.#connectingSocket = undefined
      this.#socket = socket
      this.#connecting = undefined
      this.#maybeUnref(socket)
      return socket
    })()
    const connecting = this.#connecting
    try {
      return await connecting
    } catch (error) {
      if (this.#connecting === connecting) this.#connecting = undefined
      throw error
    }
  }

  /** Reject only this generation's waiters now (F-6), without the generation-pointer check #onSocketDown applies. */
  #rejectSocketWaiters(socket: Socket, error: Error): void {
    for (let i = this.#waiters.length - 1; i >= 0; i -= 1) {
      const waiter = this.#waiters[i] as Waiter
      if (waiter.socket === socket) {
        this.#waiters.splice(i, 1)
        waiter.reject(error)
      }
    }
  }

  #onSocketDown(socket: Socket, error: Error): void {
    // Also handle a socket still handshaking (AUTH/SELECT pending,
    // not yet published as #socket): rejecting its waiters is what
    // settles the #connecting promise instead of hanging it.
    if (this.#socket !== socket && this.#connectingSocket !== socket) {
      return
    }
    const established = this.#socket === socket
    this.#socket = undefined
    if (this.#connectingSocket === socket) {
      this.#connectingSocket = undefined
    }
    if (established) {
      this.#connecting = undefined
    }
    this.#buffers.delete(socket)
    // Reject only this generation's waiters (F-1): a newer socket's
    // queue must not be settled by a stale socket going down.
    for (let i = this.#waiters.length - 1; i >= 0; i -= 1) {
      const waiter = this.#waiters[i] as Waiter
      if (waiter.socket === socket) {
        this.#waiters.splice(i, 1)
        waiter.reject(error)
      }
    }
  }

  #onData(socket: Socket, chunk: Buffer): void {
    // Ignore late replies from a stale generation (F-1): they must
    // never consume a waiter queued on the current socket.
    if (this.#socket !== socket && this.#connectingSocket !== socket) {
      return
    }
    let state = this.#buffers.get(socket)
    if (state === undefined) {
      state = { chunks: [], length: 0, expected: null }
      this.#buffers.set(socket, state)
    }
    state.chunks.push(chunk)
    state.length += chunk.length
    if (state.length > MAX_BUFFERED_BYTES) {
      this.#buffers.delete(socket)
      const overflow = new Error('Redis protocol error: buffered reply exceeds maximum size')
      this.#rejectSocketWaiters(socket, overflow)
      socket.destroy(overflow)
      return
    }
    // Known-incomplete reply: wait for the rest without any
    // concat/reparse of the already-buffered prefix (F-4).
    if (state.expected !== null && state.length < state.expected) {
      return
    }
    const buffer = Buffer.concat(state.chunks, state.length)
    state.chunks = []
    state.length = buffer.length
    state.expected = null
    let offset = 0
    for (;;) {
      const parsed = parseResp(buffer, offset)
      if (parsed === null) {
        state.chunks = [buffer.subarray(offset)]
        state.length = buffer.length - offset
        state.expected = expectedReplyBytes(buffer, offset)
        return
      }
      offset = parsed.next
      // Protocol errors desync the stream (F-12): destroy the socket
      // so every waiter on it rejects, instead of settling one
      // waiter and reparsing the reply tail as new replies. Server
      // `-ERR` replies stay per-command errors (stream-aligned).
      if (
        parsed.value instanceof Error &&
        (parsed.value.message.startsWith('Redis protocol error') ||
          parsed.value.message.startsWith('Unknown RESP'))
      ) {
        this.#buffers.delete(socket)
        // Reject this generation's waiters synchronously (F-6):
        // destroy() emits 'close' asynchronously, and by then a
        // new socket generation may be published, making
        // #onSocketDown's generation check drop the rejection and
        // strand old waiters until their per-command timeout.
        this.#rejectSocketWaiters(socket, parsed.value)
        socket.destroy(parsed.value)
        return
      }
      // Bind replies to their socket generation (F-5): only the first waiter queued on this socket may consume this reply.
      const waiterIndex = this.#waiters.findIndex((w) => w.socket === socket)
      if (waiterIndex === -1) {
        // Extra reply with no pending command (F-22): the server
        // is desynced; silently dropping it would shift FIFO
        // alignment for every later command. Destroy the socket
        // and reject this generation's waiters instead.
        const desync = new Error('Redis protocol error: reply with no pending command')
        this.#buffers.delete(socket)
        this.#rejectSocketWaiters(socket, desync)
        socket.destroy(desync)
        return
      }
      const waiter = this.#waiters[waiterIndex] as Waiter
      this.#waiters.splice(waiterIndex, 1)
      if (parsed.value instanceof Error) {
        waiter.reject(parsed.value)
      } else {
        waiter.resolve(parsed.value)
      }
    }
  }

  /**
   * Queue `args` on one specific socket generation. The waiter is
   * pushed and the write issued in the same synchronous block, so
   * no other command can interleave between them; a command only
   * ever targets the socket whose replies the FIFO #waiters queue
   * is currently draining. A failed write removes its waiter so it
   * cannot consume a later reply out of order.
   */
  #rawOn(socket: Socket, args: ReadonlyArray<string>): Promise<unknown> {
    if (this.#socket !== socket && this.#connectingSocket !== socket) {
      return Promise.reject(new Error('Redis socket is not connected'))
    }
    this.#pending += 1
    this.#refSocket(socket)
    return new Promise<unknown>((resolvePromise, rejectPromise) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (fn: (v: never) => void, v: never) => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        this.#pending -= 1
        fn(v)
        this.#maybeUnref(socket)
      }
      const waiter: Waiter = {
        socket,
        resolve: (value) => settle(resolvePromise as (v: never) => void, value as never),
        reject: (error) => settle(rejectPromise as (v: never) => void, error as never),
      }
      const fail = (error: Error) => {
        const index = this.#waiters.indexOf(waiter)
        if (index !== -1) {
          this.#waiters.splice(index, 1)
        }
        waiter.reject(error)
        // Destroy this generation so later commands reconnect instead of queueing behind a half-open socket.
        try {
          socket.destroy(error)
        } catch {
          // already destroyed
        }
      }
      this.#waiters.push(waiter)
      const timeoutMs = this.#connection.commandTimeoutMs
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          fail(new Error(`Redis command timed out after ${timeoutMs}ms: ${args[0] ?? ''}`))
        }, timeoutMs)
        timer.unref?.()
      }
      try {
        const flushed = socket.write(encodeCommand(args), (error?: Error | null) => {
          if (error) fail(error)
        })
        if (!flushed) {
          // Backpressure: Node buffers the write and the reply stays
          // FIFO-ordered; the per-command timeout above bounds a stall
          // where drain never happens.
          socket.once('drain', () => undefined)
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  async execute(args: ReadonlyArray<string>): Promise<unknown> {
    // Generation retries (F-3) are not attempt-counted: each loop
    // awaits #ensure(), which only resolves once a new socket has
    // completed its handshake, and rejects when closed/broken.
    // Counting would drop commands during reconnect storms that a
    // plain await-ensure + write would complete. #rawOn's
    // not-connected rejection happens before any byte is written,
    // so retrying it cannot duplicate a sent command.
    let attempts = 0
    for (;;) {
      if (this.#closed) {
        throw new Error('Redis executor is closed')
      }
      // Bounded generation retries (F-13): an accept-then-close
      // server must not pin the caller in a tight reconnect loop.
      if (++attempts > 10) {
        throw new Error('Redis socket is not connected after reconnect attempts')
      }
      // Await the (single, shared) handshake, then write only on
      // the socket generation #ensure() resolved with. If that
      // socket died or was replaced in between, retry on the next
      // generation instead of writing to a stale socket or pushing
      // this waiter behind a new handshake's AUTH waiter.
      const socket = await this.#ensure()
      if (this.#closed) {
        throw new Error('Redis executor is closed')
      }
      if (this.#socket === socket) {
        try {
          return await this.#rawOn(socket, args)
        } catch (error) {
          // Socket died between #ensure() and #rawOn: retry on the next generation like the mismatch branch below (F-8).
          if (
            error instanceof Error &&
            error.message.includes('socket is not connected') &&
            !this.#closed
          ) {
            // Back off: #ensure() may hand back a fresh socket that
            // dies before #rawOn every time; retrying is attempt-
            // counted above, but must not tight-loop reconnects.
            await new Promise((resolve) => setTimeout(resolve, Math.min(100, attempts * 10)))
            continue
          }
          throw error
        }
      }
      // Socket was replaced after #ensure() resolved: loop and
      // await the new generation's handshake (with backoff, so a
      // replace-on-every-ensure server cannot spin this loop).
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, attempts * 10)))
    }
  }

  async close(): Promise<void> {
    this.#closed = true
    // Clear generation pointers first (F-2), then destroy with an
    // error so a connect-wait still pending in #ensure settles via
    // its close listener instead of hanging on a silent destroy.
    const sockets = [this.#socket, this.#connectingSocket]
    this.#socket = undefined
    this.#connectingSocket = undefined
    this.#connecting = undefined
    this.#buffers.clear()
    for (const socket of sockets) {
      try {
        socket?.destroy(new Error('Redis executor is closed'))
      } catch {
        // already destroyed
      }
    }
    for (const waiter of this.#waiters.splice(0)) {
      waiter.reject(new Error('Redis executor is closed'))
    }
  }
}

export function createRedisExecutor(options: RedisConnectionOptions = {}): RedisExecutor {
  return new TcpRedisExecutor(options)
}

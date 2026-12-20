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
  /**
   * Grace period (ms) on this instance's LRU and expiry sorted sets. They are
   * kept alive at least until every entry this instance wrote can expire, plus
   * this period, so a process that dies leaves Redis able to reclaim them
   * without ever dropping index membership of a live entry. An entry with no
   * TTL persists them under a stable `instanceId`; under the default random id
   * (whose indexes no later process can reach) it only slides the grace period
   * forward from the write. Reads slide it forward too. Shared tag sets carry
   * no TTL. Default 7 days.
   */
  indexTtlMs?: number
  /**
   * Stable identity of this cache's LRU/expiry indexes. By default every
   * instance gets a random id, so a restarted process starts empty indexes and
   * `maxEntries` only bounds what that process wrote. Set the same id across
   * restarts (e.g. the deployment name) to keep one index, so the bound and
   * eviction order hold across restarts. Give each concurrently running
   * instance its own id.
   */
  instanceId?: string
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

function rawBytes(value: unknown): Uint8Array | null {
  if (value === null || value === undefined) return null
  if (value instanceof Uint8Array) return value
  return Buffer.from(asString(value) ?? '', 'utf8')
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && Buffer.from(a).equals(Buffer.from(b))
}

/** True only when `text` re-encodes to the exact executor bytes (F-17): non-fatal UTF-8 decoding of invalid/BOM/overlong bytes is lossy, so a CAS built from it can never match the server bytes. */
function isLosslessUtf8(value: unknown, text: string): boolean {
  if (value instanceof Uint8Array) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(value)
      return decoded === text && Buffer.from(decoded, 'utf8').equals(Buffer.from(value))
    } catch {
      return false
    }
  }
  return Buffer.from(text, 'utf8').toString('utf8') === text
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
class CorruptEntryError extends Error {
  readonly rawValue?: unknown
  constructor(message: string, rawValue?: unknown) {
    super(message)
    this.rawValue = rawValue
  }
}

function isCorruptEntryError(error: unknown): error is CorruptEntryError {
  return error instanceof CorruptEntryError
}

function parseEnvelope(raw: string, key: string): Envelope {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new CorruptEntryError(`Redis cache entry for "${key}" is corrupt (invalid JSON envelope)`)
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

function envelopeEquals(a: Envelope, b: Envelope): boolean {
  return (
    a.v === b.v &&
    a.u === b.u &&
    a.e === b.e &&
    a.o === b.o &&
    a.t.length === b.t.length &&
    a.t.every((tag, i) => tag === b.t[i])
  )
}

const DEFAULT_INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000

class RedisCacheImpl implements RedisCache {
  readonly #executor: RedisExecutor
  readonly #prefix: string
  readonly #clock: { now(): number }
  readonly #clockIsInjected: boolean
  readonly #defaultTtlMs: number | undefined
  readonly #maxEntries: number
  readonly #inflight = new Map<string, Promise<unknown>>()
  readonly #keys = new Set<string>()
  // maxEntries is a per-instance bound: the LRU sorted set is scoped
  // to this instance so eviction never removes another instance's
  // entries that happen to share the same key prefix/server.
  readonly #instanceId: string
  readonly #indexTtlMs: number
  /** Time (this cache's clock) the LRU/expiry index keys are known to live until; +Infinity once persisted. */
  #indexExpiresAt = Number.NEGATIVE_INFINITY
  /** False until the TTL a stable `instanceId`'s indexes already carry in Redis has been read. */
  #indexExpiryLoaded: boolean
  /** True for a caller-supplied `instanceId`: its indexes outlive the process, so no-TTL entries may persist them. */
  readonly #stableInstanceId: boolean
  #indexExpiryLoad: Promise<void> | undefined
  #setTail: Promise<void> = Promise.resolve()
  #hits = 0
  #misses = 0
  #evictions = 0
  #expirations = 0

  constructor(options: RedisCacheOptions) {
    this.#executor = options.executor ?? new TcpRedisExecutor(options.connection ?? {})
    this.#prefix = options.keyPrefix ?? 'katalyst:cache:'
    this.#clockIsInjected = options.clock !== undefined
    this.#clock = options.clock ?? { now: () => Date.now() }
    this.#defaultTtlMs = options.defaultTtlMs
    this.#maxEntries = options.maxEntries ?? 1000
    this.#indexTtlMs = options.indexTtlMs ?? DEFAULT_INDEX_TTL_MS
    // A random id cannot name indexes left by an earlier process.
    this.#stableInstanceId = options.instanceId !== undefined
    this.#indexExpiryLoaded = !this.#stableInstanceId
    const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.()
    this.#instanceId =
      options.instanceId ??
      uuid ??
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }

  #entryKey(key: string): string {
    return `${this.#prefix}v:${encSegment(key)}`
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
    const rawValue = await this.#cmd('GET', this.#entryKey(key))
    const raw = asString(rawValue)
    if (raw === null) {
      return undefined
    }
    try {
      return parseEnvelope(raw, key)
    } catch (error) {
      // Carry the bytes actually read so corrupt-path CAS deletes (F-19) target them, not a re-read.
      if (isCorruptEntryError(error)) throw new CorruptEntryError(error.message, rawValue)
      throw error
    }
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

  /** Snapshot for CAS removal (F-34): the envelope/read bytes actually observed (rawValue null = proven absence; non-null with no envelope = corrupt bytes), so #remove never re-reads and deletes a concurrent re-set. */
  async #readSnapshot(key: string): Promise<{ envelope: Envelope | undefined; rawValue: unknown }> {
    const rawValue = await this.#cmd('GET', this.#entryKey(key))
    const raw = asString(rawValue)
    if (raw === null) return { envelope: undefined, rawValue: null }
    try {
      return { envelope: parseEnvelope(raw, key), rawValue }
    } catch (error) {
      if (isCorruptEntryError(error)) return { envelope: undefined, rawValue }
      throw error
    }
  }

  /** Removal of orphan membership for a missing entry (F-3): own LRU/expiry indexes plus every shared `t:*` set, re-checking the entry is still gone before each SREM so a concurrent re-set keeps its membership. */
  async #purgeStaleMembership(key: string): Promise<void> {
    // Own indexes only (F-6): a full SCAN of every `t:*` set on each
    // first-time set/miss is O(N) on the hot path. Stale tag
    // membership is dropped lazily by invalidateTag, which re-reads
    // the envelope before removing.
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

  async #remove(key: string, envelope?: Envelope, expectedValue?: unknown): Promise<boolean> {
    // Corrupt-tolerant (F-7): a corrupt envelope must still be
    // DEL-able. Compare-and-delete (F-16): DEL only when the
    // current raw value is still the envelope the caller read, so
    // a concurrent cross-instance re-set landing after that read
    // is never deleted (or counted as expired/evicted by callers
    // checking this return). Tag/index cleanup runs only after a
    // successful CAS (or when the entry is now gone), never
    // against a replacement envelope.
    let env = envelope
    let expectedRaw: string | undefined
    if (env !== undefined) {
      // CAS against the bytes actually observed (F-39): when the
      // caller supplied its snapshot (`expectedValue`, incl. absent/
      // corrupt snapshots from #readSnapshot), that exact value is
      // the expected raw — never a re-read, which could pick up a
      // concurrent cross-instance re-set landing after the snapshot
      // and delete it as if it were the expected envelope. Only
      // callers with no snapshot fall back to a fresh read.
      const rawValue =
        expectedValue !== undefined ? expectedValue : await this.#cmd('GET', this.#entryKey(key))
      const raw = asString(rawValue)
      if (raw === null) {
        return this.#purgeRemoved(key, env, false)
      }
      let current: Envelope
      try {
        current = parseEnvelope(raw, key)
      } catch {
        return false
      }
      if (!envelopeEquals(current, env)) return false
      // Lossy bytes can never match an EVAL CAS argument (F-17): byte-check + DEL instead.
      if (!isLosslessUtf8(rawValue, raw)) {
        return this.#delIfUnchanged(key, rawBytes(rawValue), env)
      }
      expectedRaw = raw
    } else {
      // CAS against the bytes the caller actually read when supplied (F-19 corrupt paths), not a re-read that could delete a valid re-set.
      const rawValue =
        expectedValue !== undefined ? expectedValue : await this.#cmd('GET', this.#entryKey(key))
      const raw = asString(rawValue)
      if (raw === null) {
        await this.#cmd('ZREM', this.#lruKey, key)
        await this.#cmd('ZREM', this.#expKey, key)
        this.#keys.delete(key)
        return false
      }
      expectedRaw = raw
      // F-17: derive the envelope from the raw bytes just fetched
      // (single GET) instead of re-reading: a second read widened
      // the CAS race and a corrupt/raced second read lost the tag
      // membership this purge must SREM. Corrupt here is explicitly
      // env=undefined (tags unknown; callers such as invalidateTag
      // SREM the tag they know).
      try {
        env = parseEnvelope(raw, key)
      } catch {
        env = undefined
      }
      // Lossy bytes (a corrupt non-UTF-8 entry) can never match an EVAL
      // CAS argument (F-17): byte-check + DEL so delete/clear/invalidateTag
      // can still remove the poisoned entry instead of leaving it forever.
      if (!isLosslessUtf8(rawValue, raw)) {
        return this.#delIfUnchanged(key, rawBytes(rawValue), env)
      }
    }
    let deleted = false
    try {
      deleted =
        asNumber(await this.#cmd('EVAL', CAS_DEL_SCRIPT, '1', this.#entryKey(key), expectedRaw)) > 0
    } catch {
      // Executor without Lua CAS (F-39): fail closed. A re-GET+DEL
      // fallback is non-atomic — a concurrent cross-instance re-set
      // landing between that GET and the DEL would be deleted — so
      // never DEL here; only purge local indexes if already gone.
      const current = asString(await this.#cmd('GET', this.#entryKey(key)))
      return current === null ? this.#purgeRemoved(key, env) : false
    }
    if (!deleted) {
      const current = asString(await this.#cmd('GET', this.#entryKey(key)))
      if (current !== null) return false
    }
    return this.#purgeRemoved(key, env, deleted)
  }

  /** Byte-exact re-check + DEL for entries whose stored bytes are not losslessly UTF-8 text (F-17), where an EVAL CAS argument built from asString() could never match the server bytes. */
  async #delIfUnchanged(
    key: string,
    expected: Uint8Array | null,
    env: Envelope | undefined,
  ): Promise<boolean> {
    if (expected === null) return false
    const currentValue = await this.#cmd('GET', this.#entryKey(key))
    if (currentValue === null || currentValue === undefined) {
      return this.#purgeRemoved(key, env, false)
    }
    const currentBytes = rawBytes(currentValue)
    if (currentBytes === null || !bytesEqual(currentBytes, expected)) return false
    const deleted = asNumber(await this.#cmd('DEL', this.#entryKey(key))) > 0
    return this.#purgeRemoved(key, env, deleted)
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
          await this.#remove(key, undefined, error.rawValue)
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
          await this.#remove(key, undefined, error.rawValue)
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

  /** `coverUntil`: when the touched entry can expire (+Infinity for no TTL); reads only need the index alive now. */
  async #touch(key: string, coverUntil = this.#clock.now()): Promise<void> {
    // F-6: every LRU touch registers the key locally, so #keys never
    // diverges from LRU membership (e.g. #peek touch:true on a key
    // written by another instance).
    this.#keys.add(key)
    await this.#indexExpiryReady()
    const seq = asNumber(await this.#cmd('INCR', this.#seqKey))
    await this.#cmd('ZADD', this.#lruKey, String(seq), key)
    await this.#extendIndexTtl(coverUntil)
  }

  /** Must precede the first ZADD to an index: it creates a fresh persistent key, indistinguishable from a persisted one. */
  async #indexExpiryReady(): Promise<void> {
    if (this.#indexExpiryLoaded) return
    this.#indexExpiryLoad ??= this.#loadIndexExpiry()
    await this.#indexExpiryLoad
  }

  /** Adopt the TTL a stable instanceId's indexes already carry, so a restart never shortens it below a previous process's entries. */
  async #loadIndexExpiry(): Promise<void> {
    try {
      const now = this.#clock.now()
      let expiresAt = Number.NEGATIVE_INFINITY
      for (const indexKey of [this.#lruKey, this.#expKey]) {
        // -1: persistent (may index entries with no TTL); -2: absent.
        const pttl = asNumber(await this.#cmd('PTTL', indexKey))
        if (pttl === -1) expiresAt = Number.POSITIVE_INFINITY
        else if (pttl >= 0) expiresAt = Math.max(expiresAt, now + pttl)
      }
      this.#indexExpiresAt = Math.max(this.#indexExpiresAt, expiresAt)
      this.#indexExpiryLoaded = true
    } finally {
      this.#indexExpiryLoad = undefined
    }
  }

  /**
   * Keep this instance's LRU and expiry indexes alive until `coverUntil` plus
   * `indexTtlMs` (PERSIST for +Infinity), so they never expire under a live
   * entry. Only extends, and only once the current TTL covers less than three
   * quarters of the grace period, so steady traffic pays the round trip about
   * once per quarter `indexTtlMs`.
   */
  async #extendIndexTtl(coverUntil: number): Promise<void> {
    const previous = this.#indexExpiresAt
    if (coverUntil + (this.#indexTtlMs * 3) / 4 <= previous) {
      return
    }
    const target = coverUntil + this.#indexTtlMs
    // Claimed before the commands are issued so concurrent touches skip or extend further, never shorten.
    this.#indexExpiresAt = target
    const indexKeys = [this.#lruKey, this.#expKey]
    try {
      if (target === Number.POSITIVE_INFINITY) {
        await Promise.all(indexKeys.map((indexKey) => this.#cmd('PERSIST', indexKey)))
      } else {
        const ttl = String(Math.ceil(target - this.#clock.now()))
        await Promise.all(indexKeys.map((indexKey) => this.#cmd('PEXPIRE', indexKey, ttl)))
      }
    } catch (error) {
      if (this.#indexExpiresAt === target) this.#indexExpiresAt = previous
      throw error
    }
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
    // F-17: +Infinity means no expiry (no PX); NaN/-Infinity reject
    // rather than silently deleting a prior live entry.
    if (ttlMs !== undefined && ttlMs !== Number.POSITIVE_INFINITY && !Number.isFinite(ttlMs)) {
      throw new RangeError(`ttlMs must be finite or Infinity: ${ttlMs}`)
    }
    const px =
      ttlMs === undefined || ttlMs === Number.POSITIVE_INFINITY ? undefined : Math.ceil(ttlMs)
    // F-18: 9223372036854775807 (2^63-1) rounds to 2^63 as a JS number, so >= 2^63 is the correct bound.
    if (px !== undefined && Number.isFinite(px) && px >= 2 ** 63) {
      throw new RangeError(`ttlMs is too large: ${ttlMs}`)
    }
    if (px !== undefined && (!Number.isFinite(px) || px <= 0)) {
      // Already dead: checked before serialising, and never store a
      // persistent string (PX 0 is also rejected by Redis) or count
      // it in LRU/expiry indexes. Count an expiration only when the
      // prior entry was itself already expired (F-1): removing a
      // live entry via an explicit dead set is a delete, not an expiry.
      const snap = await this.#readSnapshot(key)
      const old = snap.envelope
      const removed = await this.#remove(key, snap.envelope, snap.rawValue)
      if (removed && old !== undefined && old.e !== null && old.e <= this.#clock.now()) {
        this.#expirations += 1
      } else if (removed && old !== undefined) {
        this.#evictions += 1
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
      ...(storeToken !== undefined ? { o: storeToken } : {}),
    }
    const old = await this.#readRawTolerant(key)
    if (this.#maxEntries <= 0) {
      // Capacity zero stores nothing: reuse the already-read envelope (F-2).
      // #remove is the single purge (own indexes + stale tags); count
      // an expiration only when the prior entry was itself expired,
      // exactly once — mirroring the dead-ttl branch above and
      // MemoryCache, with no second purge path to double-count.
      const snap = await this.#readSnapshot(key)
      const removed = await this.#remove(key, snap.envelope, snap.rawValue)
      if (
        removed &&
        snap.envelope !== undefined &&
        snap.envelope.e !== null &&
        snap.envelope.e <= this.#clock.now()
      ) {
        this.#expirations += 1
      } else if (removed && snap.envelope !== undefined) {
        this.#evictions += 1
      }
      return
    }
    const staleTags = (old?.t ?? []).filter((tag) => !tags.includes(tag))
    if (old === undefined) {
      await this.#purgeStaleMembership(key)
    }
    // F-2: a store that replaces an expired envelope is the next real set
    // that encounters the dead entry; #peek is side-effect-free, so this
    // is where that expiration is counted (exactly once).
    // F-17: only count it when the envelope being replaced is still the
    // one read above — re-read immediately before the SET so a
    // cross-instance re-set/replace landing in between (which this SET
    // now overwrites as last-write) is not charged this instance an
    // expiration belonging to a since-replaced envelope.
    const current = await this.#readRawTolerant(key)
    const stillOld =
      (old === undefined && current === undefined) ||
      (old !== undefined && current !== undefined && envelopeEquals(current, old))
    if (stillOld && old !== undefined && old.e !== null && old.e <= this.#clock.now()) {
      this.#expirations += 1
    }
    const setArgs = ['SET', this.#entryKey(key), JSON.stringify(envelope)]
    // PX backstop (F-4) only under the default real clock (F-15): physical PX runs on the server's real time, so against an injected (e.g. frozen/manual) clock it would expire a logically-live entry once real elapsed time passes px, diverging from MemoryCache. With an injected clock the envelope expiry (enforced lazily on read/sweep) is authoritative and no PX is sent; with the default clock both run on real time and PX backstops the envelope.
    if (px !== undefined && !this.#clockIsInjected) {
      setArgs.push('PX', String(px))
    }
    await this.#cmd(...setArgs)
    try {
      // Expiry index first, so it exists when #touch sets the index TTL.
      await this.#indexExpiryReady()
      if (expiresAt === null) {
        await this.#cmd('ZREM', this.#expKey, key)
      } else {
        await this.#cmd('ZADD', this.#expKey, String(expiresAt), key)
      }
      // A random id's indexes are unreachable once this process dies: never PERSIST them (they would leak).
      await this.#touch(
        key,
        expiresAt ?? (this.#stableInstanceId ? Number.POSITIVE_INFINITY : this.#clock.now()),
      )
      for (const tag of tags) {
        await this.#cmd('SADD', this.#tagKey(tag), key)
      }
      await this.#dropStaleTagMembership(key, staleTags)
      this.#keys.add(key)
      await this.#sweepExpired(key)
      // Re-read ZCARD each round: #remove may find the entry already
      // gone (PX-expired) while concurrent touches change the set, so a
      // locally decremented size can diverge from the actual count.
      while (asNumber(await this.#cmd('ZCARD', this.#lruKey)) > this.#maxEntries) {
        const [oldest] = asArray(await this.#cmd('ZRANGE', this.#lruKey, '0', '0'))
        if (oldest === undefined) {
          break
        }
        const snap = await this.#readSnapshot(oldest)
        if (await this.#remove(oldest, snap.envelope, snap.rawValue)) {
          this.#evictions += 1
        } else {
          // F-16: #remove failed its CAS because a concurrently replaced
          // envelope must not be deleted, so the entry and its LRU member
          // both survive — re-picking the same oldest would spin forever
          // under continued writes to that key. Drop only this instance's
          // LRU membership (the live replacement stays readable) so ZCARD
          // strictly decreases and the loop always progresses.
          await this.#cmd('ZREM', this.#lruKey, oldest)
          this.#keys.delete(oldest)
        }
      }
    } catch (error) {
      // F-18: roll back the just-stored envelope (CAS on its exact
      // envelope) so a failed set() never leaves a readable value
      // with partially updated indexes.
      try {
        await this.#remove(key, envelope)
      } catch {
        // best-effort rollback; original error still propagates
      }
      throw error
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
        return this.#remove(key, undefined, error.rawValue)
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
          return (await existing) as T
        } catch (error) {
          // Share the leader's rejection (F-15): this cohort must
          // not retry as a new leader. A later sequential call retries.
          if (this.#inflight.get(key) === existing) this.#inflight.delete(key)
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
        let deadline = this.#clock.now() + 30_000
        let seenLockToken: string | null = null
        // Every lock token actually observed (F-23/F-24): a stored
        // envelope proves commitment only if its token is in this set.
        // A tokened envelope bearing a different leader's token, and
        // any tokenless envelope, never proves commitment.
        const seenLockTokens = new Set<string>()
        // F-29/F-38: provenance requires the stored token to equal a lock
        // token actually observed by this waiter. Token presence / change
        // since a baseline does not prove the observed leader wrote it — an
        // unrelated concurrent writer's tokened value also satisfies
        // that. No observed token => fail closed (leader-failed) rather
        // than serve an unproven commit; a legit leader commit missed by
        // capture is retried by the caller.
        const leaderTokenMatches = (stored: Envelope | undefined): boolean =>
          stored !== undefined && stored.o !== undefined && seenLockTokens.has(stored.o)
        // Absolute cap independent of lock liveness, checked before
        // sleeping: token churn must not keep waiters polling forever.
        const absoluteDeadline = this.#clock.now() + 300_000
        let acquired = false
        // F-6: set once a SET NX finds the lock held. A waiter that has seen a
        // live leader must fail closed rather than run factory after its release.
        let sawLeader = false
        for (;;) {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          // F-4: a Redis error is not an unlocked state: deliberately no catch here, so the error propagates and the caller fails closed instead of running the factory unlocked alongside a leader.
          {
            const r = await this.#cmd('SET', lockKey, token, 'NX', 'PX', String(lockMs))
            if (asString(r) === 'OK') {
              acquired = true
              break
            }
            sawLeader = true
            // F-19: capture the leader's lock token now, while it is
            // still held — waiting until a later poll reads it means
            // the first lock-vanished observation (seenLockToken still
            // null) can never match the leader's stored envelope.
            const currentLock = asString(await this.#cmd('GET', lockKey))
            if (currentLock !== null) {
              seenLockToken = currentLock
              seenLockTokens.add(currentLock)
            }
          }
          if (this.#clock.now() > deadline || this.#clock.now() > absoluteDeadline) break
          await new Promise((resolve) => setTimeout(resolve, 5))
          const after = await this.#peek<T>(key, { touch: false })
          if (after.found) return hit(after.value)
          const lockAlive = asString(await this.#cmd('GET', lockKey))
          if (lockAlive === null) {
            // Observed a leader lock that vanished with no stored value: that
            // leader failed (F-15). This branch is reachable only after a failed
            // SET NX in this iteration, so a live leader was observed (F-6: fail
            // closed, never a second leader for this cohort). The leader may have
            // stored (especially a stored undefined, which #peek reports as a miss)
            // and released after the post-sleep peek: re-read before declaring failure.
            const stored = await this.#readRawTolerant(key)
            // F-15: only serve a stored value the observed leader actually
            // committed — its envelope carries its lock token (`o`); a
            // mismatched token is another leader's value. A stored
            // `undefined` is never served as this caller's hit: it is
            // indistinguishable from a leader that stored then lost its
            // lock and undoes the store, which would split the cohort
            // (leader rejects lock-lost, waiter succeeds with undefined).
            // Cached-undefined is a miss (legacy semantics): fail closed
            // for a retry instead.
            // F-18/F-29: only serve a value the observed leader stored
            // through the fencing path: its envelope token must equal
            // a lock token actually seen. Tokenless envelopes (plain
            // set()/foreign writes) and tokened envelopes from any
            // writer whose lock token was never observed here are
            // never served here.
            const tokenMatches = leaderTokenMatches(stored)
            if (
              stored !== undefined &&
              tokenMatches &&
              (stored.e === null || stored.e > this.#clock.now())
            ) {
              // A stored `undefined` matching tokenMatches (F-15) proves a leader committed it: serve
              // undefined (matching MemoryCache/same-instance waiters)
              // instead of failing and re-running factory on retry.
              if (stored.u === 1) {
                return hit(undefined as T)
              } else {
                try {
                  return hit(JSON.parse(stored.v as string) as T)
                } catch {
                  // Unparseable value: fall through to leader failure.
                }
              }
            }
            throw new Error(
              `Cache leader for "${key}" failed without storing a value; retry the call`,
            )
          }
          // Only a token *change* (a new leader took over) renews
          // the inactivity deadline; the same leader renewing its
          // own lock forever must hit the deadline, not extend it.
          if (lockAlive !== seenLockToken) {
            seenLockToken = lockAlive
            seenLockTokens.add(lockAlive)
            deadline = this.#clock.now() + 30_000
          }
          if (this.#clock.now() > deadline || this.#clock.now() > absoluteDeadline) break
        }
        if (!acquired) {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          throw new Error(`Timed out waiting for cache lock for "${key}"; retry the call`)
        }
        try {
          const peeked = await this.#peek<T>(key, { touch: false })
          if (peeked.found) return hit(peeked.value)
          // F-6: this call already observed a live leader, and the lock is free
          // now with no stored value: that leader failed. Fail closed (the lock is
          // released by the outer finally) rather than run factory a second time.
          if (!sawLeader) {
            // F-38: #peek reports a stored undefined as a miss, so a
            // tokened commit landing and releasing before our SET NX
            // succeeds would be missed. Serve it only when its token
            // was actually observed by this waiter (leaderTokenMatches);
            // any other tokened envelope — e.g. an unrelated writer's —
            // is not this cohort's proven commit, so fall through and
            // run factory instead of serving it.
            const stored = await this.#readRawTolerant(key)
            const tokenMatches = leaderTokenMatches(stored)
            if (
              stored !== undefined &&
              tokenMatches &&
              (stored.e === null || stored.e > this.#clock.now())
            ) {
              if (stored.u === 1) {
                return hit(undefined as T)
              }
              try {
                return hit(JSON.parse(stored.v as string) as T)
              } catch {
                // Unparseable value: fall through and run factory.
              }
            }
          }
          if (sawLeader) {
            // F-16: #peek reports a stored `undefined` as a miss, so
            // reaching here after acquiring the lock does not prove
            // the leader failed — it may have stored undefined and
            // released before we acquired. Re-read like the
            // lock-vanished branch and serve a token-matched stored
            // value (incl. undefined) instead of throwing.
            const stored = await this.#readRawTolerant(key)
            const tokenMatches = leaderTokenMatches(stored)
            if (
              stored !== undefined &&
              tokenMatches &&
              (stored.e === null || stored.e > this.#clock.now())
            ) {
              if (stored.u === 1) {
                return hit(undefined as T)
              } else {
                try {
                  return hit(JSON.parse(stored.v as string) as T)
                } catch {
                  // Unparseable value: fall through to leader failure.
                }
              }
            }
            throw new Error(
              `Cache leader for "${key}" failed without storing a value; retry the call`,
            )
          }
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
                  // F-23: a transient renewal error does not prove
                  // loss — the pre-store GET token check decides.
                }
              })()
            }, lockMs / 3)
            // F-15: do not unref the renewal timer — it may be the
            // only thing keeping a leader awaiting a long factory
            // (and its lock) alive.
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
            const currentLock = asString(await this.#cmd('GET', lockKey))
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
        if (await this.#remove(key, undefined, error.rawValue)) {
          removed += 1
          // The corrupt envelope's tags are unknown, so #remove could
          // not SREM this tag (F-7): drop its membership explicitly.
          await this.#cmd('SREM', this.#tagKey(tag), key)
        } else {
          await this.#purgeStaleMembership(key)
          // F-16: #remove also returns false when its CAS protected a
          // concurrent replacement envelope. Only drop this tag's
          // membership when the current entry is gone/corrupt or does
          // not carry the tag — never strip it from a replacement
          // that legitimately carries the tag.
          const current = await this.#readRawTolerant(key)
          if (!current?.t.includes(tag)) {
            await this.#cmd('SREM', this.#tagKey(tag), key)
          }
        }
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
        await this.#remove(key, undefined, error.rawValue)
        continue
      }
      if (env === undefined) {
        await this.#purgeStaleMembership(key)
      } else {
        await this.#remove(key, env)
      }
    }
    await this.#cmd('DEL', this.#lruKey, this.#expKey)
    this.#indexExpiresAt = Number.NEGATIVE_INFINITY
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
const MAX_BUFFERED_BYTES = MAX_RESP_BULK_BYTES + 1024 * 1024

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
    // A CR terminator must be followed by LF (F-17): consuming any
    // other byte as the second terminator byte misframes the stream.
    if (termByte === 0x0d && buffer[payloadEnd + 1] !== 0x0a) {
      return {
        value: new Error('Redis protocol error: invalid bulk terminator'),
        next: buffer.length,
      }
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
        // and reparsing it as top-level replies on this socket. A
        // nested server -ERR does not: the later element is merely
        // incomplete, so return null to keep the whole reply buffered
        // (returning the error with next=buffer.length would discard
        // its prefix and reparse the next chunk mid-element).
        if (firstError === undefined) {
          return null
        }
        const isProtocolError =
          firstError.message.startsWith('Redis protocol error') ||
          firstError.message.startsWith('Unknown RESP')
        return isProtocolError ? { value: firstError, next: buffer.length } : null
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

/** Byte length of the reply at `start` when cheaply known ($ bulk / + - : lines), else null. Relative to `start`. */
function expectedReplyBytes(buffer: Buffer, start: number): number | null {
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
    // Minimum terminator (F-4): bare-LF servers use 1 byte, CRLF
    // uses 2. Returning +1 lets #onData reparse as soon as a
    // bare-LF reply is complete; for CRLF, parseResp returns null
    // on the lone '\r' and the next chunk completes it.
    return afterLine + length + 1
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

function safeDecodeURIComponent(value: string): string {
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
      const segment = safeDecodeURIComponent(url.pathname.slice(1))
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
      username: url.username ? safeDecodeURIComponent(url.username) : undefined,
      password: url.password ? safeDecodeURIComponent(url.password) : undefined,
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
    // F-22: unref only when idle — no pending command on this socket
    // and no queued waiters for it — so an idle executor does not pin
    // process exit after cache use (close() still destroys it), while
    // any in-flight command re-refs via #rawOn and lock-renewal timers
    // keep a running leader alive during a long factory.
    if (this.#closed || socket.destroyed) return
    if (this.#pending > 0) return
    if (this.#waiters.some((w) => w.socket === socket)) return
    try {
      socket.unref()
    } catch {
      // already destroyed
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
        const onReady = () => {
          clear()
          resolve()
        }
        // TLS completes its handshake via 'secureConnect', not 'connect' (F-15).
        if (tls) {
          ;(socket as unknown as import('node:tls').TLSSocket).once('secureConnect', onReady)
        } else {
          socket.once('connect', onReady)
        }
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
    // F-26: overflow is judged on the leftover after complete replies
    // are parsed out, never on the raw chunk window — one chunk (or a
    // pipelined run) holding many valid replies totalling over the cap
    // must parse, not overflow. Only an incomplete reply still buffered
    // past the cap is an overflow.
    const failOverflow = (): void => {
      this.#buffers.delete(socket)
      const overflow = new Error('Redis protocol error: buffered reply exceeds maximum size')
      const established = this.#socket === socket
      if (this.#socket === socket) this.#socket = undefined
      if (this.#connectingSocket === socket) this.#connectingSocket = undefined
      if (established) this.#connecting = undefined
      this.#rejectSocketWaiters(socket, overflow)
      socket.destroy(overflow)
    }
    // Known-incomplete reply: wait for the rest without any
    // concat/reparse of the already-buffered prefix (F-4).
    if (state.expected !== null && state.length < state.expected) {
      if (state.length > MAX_BUFFERED_BYTES) failOverflow()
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
        if (buffer.length - offset > MAX_BUFFERED_BYTES) {
          failOverflow()
          return
        }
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
        continue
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
          // Socket died between #ensure() and #rawOn settling: retry
          // on the next generation like the mismatch branch below
          // (F-8). The 'socket is not connected' precheck cannot fire
          // here (the synchronous #socket===socket check above just
          // passed), so a dying socket instead surfaces write/close
          // errors (EPIPE, ECONNRESET, 'Redis connection closed', …,
          // i.e. an error carrying a Node socket `code` or a
          // connection-closed message) with this generation gone or
          // destroyed (F-17). Server -ERR replies, protocol errors
          // and command timeouts carry no socket code and the socket
          // is not gone for the first two, so they still propagate.
          const code = (error as { code?: unknown } | null)?.code
          const socketError =
            error instanceof Error &&
            (typeof code === 'string' ||
              error.message.includes('socket is not connected') ||
              error.message.includes('connection closed') ||
              error.message.includes('Socket is closed') ||
              error.message.includes('write after destroy'))
          const generationGone = this.#socket !== socket || socket.destroyed
          // F-27: a lost reply may mean the command already executed;
          // retry only idempotent commands, never INCR/EVAL/LPUSH etc.
          // F-17: a conditional SET NX must not be retried — if the first
          // attempt executed but its reply was lost, the retry sees the
          // caller's own lock and returns nil instead of becoming leader.
          const command = (args[0] ?? '').toUpperCase()
          // F-18: SET flags start at index 3 (command, key, value); only
          // those positions are NX/XX modifiers. Scanning every argument
          // misclassifies an unconditional `SET k NX` (value literally
          // "NX") as conditional and wrongly skips its retry.
          const conditionalSet =
            command === 'SET' && args.slice(3).some((arg) => arg.toUpperCase() === 'NX')
          const idempotent =
            !conditionalSet &&
            new Set([
              'GET',
              'SET',
              'DEL',
              'ZRANGE',
              'ZRANGEBYSCORE',
              'ZCARD',
              'SMEMBERS',
              'ZADD',
              'SADD',
              'ZREM',
              'SREM',
              'PEXPIRE',
            ]).has(command)
          if (
            error instanceof Error &&
            socketError &&
            generationGone &&
            idempotent &&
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

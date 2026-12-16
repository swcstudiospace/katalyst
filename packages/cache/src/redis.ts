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
  return Array.isArray(value) ? value.map((item) => asString(item) ?? '') : []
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
    const uuid = (
      globalThis as { crypto?: { randomUUID?: () => string } }
    ).crypto?.randomUUID?.()
    this.#instanceId =
      uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }

  #entryKey(key: string): string {
    return `${this.#prefix}v:${key}`
  }

  #tagKey(tag: string): string {
    return `${this.#prefix}t:${tag}`
  }

  get #lruKey(): string {
    return `${this.#prefix}lru:${this.#instanceId}`
  }

  get #expKey(): string {
    return `${this.#prefix}exp`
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
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return undefined
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return undefined
    }
    const env = parsed as Partial<Envelope>
    if (
      (env.v !== undefined && env.v !== null && typeof env.v !== 'string') ||
      (env.e !== undefined && env.e !== null && typeof env.e !== 'number')
    ) {
      return undefined
    }
    return {
      v: typeof env.v === 'string' ? env.v : null,
      ...(env.u === 1 ? { u: 1 as const } : {}),
      e: typeof env.e === 'number' ? env.e : null,
      t: Array.isArray(env.t) ? env.t.filter((tag) => typeof tag === 'string') : [],
    }
  }

  /** Best-effort removal of orphan LRU/expiry/tag membership for a missing entry. */
  async #purgeStaleMembership(key: string): Promise<void> {
    await this.#cmd('ZREM', this.#lruKey, key)
    await this.#cmd('ZREM', this.#expKey, key)
    try {
      let cursor = '0'
      do {
        const result = await this.#cmd(
          'SCAN',
          cursor,
          'MATCH',
          `${this.#prefix}t:*`,
          'COUNT',
          '100',
        )
        if (!Array.isArray(result)) {
          break
        }
        cursor = asString(result[0]) ?? '0'
        for (const tagKey of asArray(result[1])) {
          await this.#cmd('SREM', tagKey, key)
        }
      } while (cursor !== '0')
    } catch {
      // Tag-set cleanup via SCAN is best-effort; invalidateTag also
      // guards against stale members by checking the live envelope.
    }
    this.#keys.delete(key)
  }

  async #remove(key: string, envelope?: Envelope): Promise<boolean> {
    const env = envelope ?? (await this.#readRaw(key))
    const deleted = asNumber(await this.#cmd('DEL', this.#entryKey(key))) > 0
    await this.#cmd('ZREM', this.#lruKey, key)
    await this.#cmd('ZREM', this.#expKey, key)
    for (const tag of env?.t ?? []) {
      await this.#cmd('SREM', this.#tagKey(tag), key)
    }
    this.#keys.delete(key)
    return deleted
  }

  /** Fetch a live envelope, sweeping (and counting) it if expired. */
  async #live(key: string): Promise<Envelope | undefined> {
    const env = await this.#readRaw(key)
    if (env === undefined) {
      this.#keys.delete(key)
      // Orphaned index membership (e.g. value expired via PX): drop
      // LRU/expiry entries so they cannot drive eviction or sweeps.
      await this.#cmd('ZREM', this.#lruKey, key)
      await this.#cmd('ZREM', this.#expKey, key)
      return undefined
    }
    if (env.e !== null && env.e <= this.#clock.now()) {
      await this.#remove(key, env)
      this.#expirations += 1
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
      const env = await this.#readRaw(key)
      if (env !== undefined && env.e !== null && env.e <= now) {
        await this.#remove(key, env)
        this.#expirations += 1
      } else if (env === undefined) {
        await this.#purgeStaleMembership(key)
      }
    }
  }

  async #touch(key: string): Promise<void> {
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
    // Serialize writes on this instance so concurrent set() calls
    // cannot race the sweep/eviction accounting below.
    const run = this.#setTail.then(() => this.#setImpl(key, value, options))
    this.#setTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async #setImpl<T>(key: string, value: T, options?: SetOptions): Promise<void> {
    const ttlMs = options?.ttlMs ?? this.#defaultTtlMs
    const expiresAt = ttlMs === undefined ? null : this.#clock.now() + ttlMs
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
    }
    if (ttlMs !== undefined && Math.trunc(ttlMs) <= 0) {
      // Already dead: never store a persistent string (PX 0 is also
      // rejected by Redis) and never count it in LRU/expiry indexes.
      const old = await this.#readRaw(key)
      await this.#remove(key, old)
      if (old === undefined) {
        await this.#purgeStaleMembership(key)
      }
      this.#expirations += 1
      return
    }
    const old = await this.#readRaw(key)
    for (const tag of old?.t ?? []) {
      await this.#cmd('SREM', this.#tagKey(tag), key)
    }
    if (old === undefined) {
      // Value may have expired via PX, leaving orphan tag membership
      // that the (missing) old envelope cannot name.
      await this.#purgeStaleMembership(key)
    }
    const setArgs = ['SET', this.#entryKey(key), JSON.stringify(envelope)]
    if (ttlMs !== undefined) {
      setArgs.push('PX', String(Math.trunc(ttlMs)))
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
    this.#keys.add(key)
    await this.#sweepExpired(key)
    let size = asNumber(await this.#cmd('ZCARD', this.#lruKey))
    while (size > this.#maxEntries) {
      const [oldest] = asArray(await this.#cmd('ZRANGE', this.#lruKey, '0', '0'))
      if (oldest === undefined) {
        break
      }
      if (await this.#remove(oldest)) {
        this.#evictions += 1
      }
      size -= 1
    }
  }

  async delete(key: string): Promise<boolean> {
    const env = await this.#live(key)
    if (env === undefined) {
      return false
    }
    return this.#remove(key, env)
  }

  async has(key: string): Promise<boolean> {
    return (await this.#live(key)) !== undefined
  }

  async getOrSet<T>(key: string, factory: () => Promise<T> | T, options?: SetOptions): Promise<T> {
    const cached = await this.get<T>(key)
    if (cached !== undefined) {
      return cached
    }
    const existing = this.#inflight.get(key)
    if (existing) {
      return existing as Promise<T>
    }
    const pending = (async () => {
      const value = await factory()
      await this.set(key, value, options)
      return value
    })()
    this.#inflight.set(key, pending)
    try {
      return await pending
    } finally {
      this.#inflight.delete(key)
    }
  }

  async invalidateTag(tag: string): Promise<number> {
    const keys = asArray(await this.#cmd('SMEMBERS', this.#tagKey(tag)))
    let removed = 0
    for (const key of keys) {
      const env = await this.#readRaw(key)
      if (env !== undefined && env.t.includes(tag)) {
        if (await this.#remove(key, env)) {
          removed += 1
        }
      } else if (env !== undefined) {
        // Stale tag membership (entry re-set without this tag, or its
        // value expired via PX and was replaced): drop only the member.
        await this.#cmd('SREM', this.#tagKey(tag), key)
      } else {
        await this.#purgeStaleMembership(key)
      }
    }
    return removed
  }

  async clear(): Promise<void> {
    let cursor = '0'
    do {
      const result = await this.#cmd('SCAN', cursor, 'MATCH', `${this.#prefix}*`, 'COUNT', '100')
      if (!Array.isArray(result)) {
        break
      }
      cursor = asString(result[0]) ?? '0'
      const keys = asArray(result[1])
      if (keys.length > 0) {
        await this.#cmd('DEL', ...keys)
      }
    } while (cursor !== '0')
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

type RespValue = string | number | null | Array<RespValue>

interface Waiter {
  resolve(value: unknown): void
  reject(error: Error): void
}

function encodeCommand(args: ReadonlyArray<string>): string {
  let out = `*${args.length}\r\n`
  for (const arg of args) {
    out += `$${Buffer.byteLength(arg, 'utf8')}\r\n${arg}\r\n`
  }
  return out
}

function parseResp(
  buffer: Buffer,
  offset: number,
): { value: RespValue | Error; next: number } | null {
  if (offset >= buffer.length) {
    return null
  }
  const type = String.fromCharCode(buffer[offset] ?? 0)
  const lineEnd = buffer.indexOf('\r\n', offset)
  if (lineEnd === -1) {
    return null
  }
  const line = buffer.toString('utf8', offset + 1, lineEnd)
  const afterLine = lineEnd + 2
  if (type === '+') {
    return { value: line, next: afterLine }
  }
  if (type === '-') {
    return { value: new Error(`Redis error: ${line}`), next: afterLine }
  }
  if (type === ':') {
    return { value: Number(line), next: afterLine }
  }
  if (type === '$') {
    const length = Number(line)
    if (length === -1) {
      return { value: null, next: afterLine }
    }
    if (buffer.length < afterLine + length + 2) {
      return null
    }
    return {
      value: buffer.toString('utf8', afterLine, afterLine + length),
      next: afterLine + length + 2,
    }
  }
  if (type === '*') {
    const count = Number(line)
    if (count === -1) {
      return { value: null, next: afterLine }
    }
    const items: Array<RespValue> = []
    let cursor = afterLine
    for (let i = 0; i < count; i += 1) {
      const item = parseResp(buffer, cursor)
      if (item === null) {
        return null
      }
      if (item.value instanceof Error) {
        return { value: item.value, next: item.next }
      }
      items.push(item.value)
      cursor = item.next
    }
    return { value: items, next: cursor }
  }
  return { value: new Error(`Unknown RESP type byte: ${type}`), next: afterLine }
}

interface ResolvedConnection {
  host: string
  port: number
  username?: string
  password?: string
  database: number
  tls: boolean
}

function resolveConnection(options: RedisConnectionOptions): ResolvedConnection {
  let fromUrl: Partial<ResolvedConnection> = {}
  if (options.url) {
    const url = new URL(options.url)
    fromUrl = {
      host: url.hostname,
      port: url.port ? Number(url.port) : 6379,
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      database: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
      tls: url.protocol === 'rediss:',
    }
  }
  return {
    host: options.host ?? fromUrl.host ?? '127.0.0.1',
    port: options.port ?? fromUrl.port ?? 6379,
    username: options.username ?? fromUrl.username,
    password: options.password ?? fromUrl.password,
    database: options.database ?? fromUrl.database ?? 0,
    tls: options.tls ?? fromUrl.tls ?? false,
  }
}

class TcpRedisExecutor implements RedisExecutor {
  readonly #connection: ResolvedConnection
  #socket: Socket | undefined
  #connectingSocket: Socket | undefined
  #connecting: Promise<Socket> | undefined
  #buffer: Buffer = Buffer.alloc(0)
  readonly #waiters: Array<Waiter> = []
  #closed = false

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
      return this.#connecting
    }
    this.#connecting = (async () => {
      const { host, port, tls } = this.#connection
      const socket: Socket = tls
        ? (await import('node:tls')).connect({ host, port, servername: host })
        : (await import('node:net')).connect({ host, port })
      if (this.#closed) {
        socket.destroy()
        throw new Error('Redis executor is closed')
      }
      socket.unref()
      this.#connectingSocket = socket
      socket.on('data', (chunk: Buffer) => this.#onData(chunk))
      socket.on('error', (error: Error) => this.#onSocketDown(socket, error))
      socket.on('close', () => this.#onSocketDown(socket, new Error('Redis connection closed')))
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve)
        socket.once('error', reject)
        socket.once('close', () => reject(new Error('Redis connection closed')))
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
          await this.#rawOn(
            socket,
            username ? ['AUTH', username, password] : ['AUTH', password],
          )
        }
        if (database !== 0) {
          await this.#rawOn(socket, ['SELECT', String(database)])
        }
      } catch (error) {
        socket.destroy()
        throw error
      }
      if (this.#closed) {
        socket.destroy()
        throw new Error('Redis executor is closed')
      }
      this.#connectingSocket = undefined
      this.#socket = socket
      this.#connecting = undefined
      return socket
    })()
    try {
      return await this.#connecting
    } catch (error) {
      this.#connecting = undefined
      throw error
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
    this.#buffer = Buffer.alloc(0)
    for (const waiter of this.#waiters.splice(0)) {
      waiter.reject(error)
    }
  }

  #onData(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk])
    for (;;) {
      const parsed = parseResp(this.#buffer, 0)
      if (parsed === null) {
        return
      }
      this.#buffer = this.#buffer.subarray(parsed.next)
      const waiter = this.#waiters.shift()
      if (waiter === undefined) {
        continue
      }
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
    return new Promise<unknown>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject }
      this.#waiters.push(waiter)
      try {
        socket.write(encodeCommand(args))
      } catch (error) {
        const index = this.#waiters.indexOf(waiter)
        if (index !== -1) {
          this.#waiters.splice(index, 1)
        }
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  async execute(args: ReadonlyArray<string>): Promise<unknown> {
    for (;;) {
      if (this.#closed) {
        throw new Error('Redis executor is closed')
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
        return this.#rawOn(socket, args)
      }
    }
  }

  async close(): Promise<void> {
    this.#closed = true
    this.#socket?.destroy()
    this.#connectingSocket?.destroy()
    this.#socket = undefined
    this.#connectingSocket = undefined
    this.#connecting = undefined
    for (const waiter of this.#waiters.splice(0)) {
      waiter.reject(new Error('Redis executor is closed'))
    }
  }
}

export function createRedisExecutor(options: RedisConnectionOptions = {}): RedisExecutor {
  return new TcpRedisExecutor(options)
}

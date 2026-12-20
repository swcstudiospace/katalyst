import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Object storage (SPE-47627). One adapter interface —
 * put/get/delete/list/stat plus HMAC capability URLs — with two
 * embedded adapters: in-memory (`./memory`) and local disk
 * (`./disk`, sandboxed under a root directory), and an
 * S3-compatible adapter (`./s3`, SigV4-signed, SDK-free) for
 * hosted object stores. Every adapter must pass the same
 * contract suite (`test/contract.ts`).
 *
 * Keys are the security boundary: a key is a relative,
 * slash-separated path with no empty, `.` or `..` segments, no
 * backslashes and no NUL. Every adapter validates keys through
 * `assertValidKey` before touching any backing store, and the
 * disk adapter additionally verifies the resolved path stays
 * under its root.
 */

export { createDiskStorage, type DiskStorageOptions } from './disk'
export { createMemoryStorage } from './memory'
export { createS3Storage, type S3Fetch, type S3Response, type S3StorageOptions } from './s3'

export interface PutOptions {
  contentType?: string
}

export interface StoredObject {
  key: string
  size: number
  contentType: string | null
  updatedAt: Date
}

export interface StorageAdapter {
  put(key: string, data: Uint8Array | string, options?: PutOptions): Promise<StoredObject>
  /** Object bytes, or null when the key does not exist. */
  get(key: string): Promise<Uint8Array | null>
  /** True when an object was removed. */
  delete(key: string): Promise<boolean>
  /** All keys under `prefix` (default: everything), sorted. */
  list(prefix?: string): Promise<Array<string>>
  stat(key: string): Promise<StoredObject | null>
  /**
   * A signed, expiring capability URL for the key, or null when
   * the adapter was created without a capability secret.
   */
  capabilityUrl(key: string, options?: { expiresInMs?: number }): Promise<string | null>
  /** Resolve a capability URL back to its key, or null if invalid/expired. */
  verifyCapabilityUrl(url: string): Promise<{ key: string } | null>
}

export class StorageError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'StorageError'
    this.code = code
  }
}

export class InvalidKeyError extends StorageError {
  constructor(key: string) {
    super('invalid_key', `Invalid storage key: ${JSON.stringify(key)}`)
    this.name = 'InvalidKeyError'
  }
}

export function assertValidKey(key: string): void {
  if (key.length === 0 || key.length > 512 || key.includes('\0') || key.includes('\\')) {
    throw new InvalidKeyError(key)
  }
  for (const segment of key.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new InvalidKeyError(key)
    }
  }
}

export function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data
}

const CAPABILITY_SCHEME = 'katalyst-cap://v1/'
const DEFAULT_CAPABILITY_TTL_MS = 5 * 60 * 1000

/**
 * The capability-URL machinery shared by the adapters:
 * `katalyst-cap://v1/<base64url(key)>?exp=<epochMs>&sig=<hmac>`,
 * where the HMAC-SHA256 covers `<key>.<exp>` under the adapter's
 * secret. Verification is constant-time and expiry-aware.
 */
export class CapabilitySigner {
  readonly #secret: string | undefined
  readonly #now: () => Date

  constructor(secret: string | undefined, now: () => Date = () => new Date()) {
    this.#secret = secret
    this.#now = now
  }

  get enabled(): boolean {
    return this.#secret !== undefined && this.#secret !== ''
  }

  sign(key: string, expiresInMs: number = DEFAULT_CAPABILITY_TTL_MS): string | null {
    if (!this.enabled) {
      return null
    }
    if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) {
      throw new RangeError('expiresInMs must be a positive, finite number of milliseconds')
    }
    const exp = this.#now().getTime() + expiresInMs
    const sig = this.#signature(key, exp)
    const encoded = Buffer.from(key, 'utf8').toString('base64url')
    return `${CAPABILITY_SCHEME}${encoded}?exp=${exp}&sig=${sig}`
  }

  verify(url: string): { key: string } | null {
    if (!this.enabled || !url.startsWith(CAPABILITY_SCHEME)) {
      return null
    }
    const rest = url.slice(CAPABILITY_SCHEME.length)
    const queryAt = rest.indexOf('?')
    if (queryAt === -1) {
      return null
    }
    const encoded = rest.slice(0, queryAt)
    const params = new URLSearchParams(rest.slice(queryAt + 1))
    const expRaw = params.get('exp')
    const sig = params.get('sig')
    if (expRaw === null || sig === null) {
      return null
    }
    const exp = Number(expRaw)
    if (!Number.isInteger(exp) || exp <= this.#now().getTime()) {
      return null
    }
    let key: string
    try {
      key = Buffer.from(encoded, 'base64url').toString('utf8')
    } catch {
      return null
    }
    const expected = Buffer.from(this.#signature(key, exp), 'hex')
    const provided = Buffer.from(sig, 'hex')
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return null
    }
    try {
      assertValidKey(key)
    } catch {
      return null
    }
    return { key }
  }

  #signature(key: string, exp: number): string {
    return createHmac('sha256', this.#secret as string)
      .update(`${key}.${exp}`)
      .digest('hex')
  }
}

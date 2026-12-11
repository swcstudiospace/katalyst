import {
  assertValidKey,
  CapabilitySigner,
  type PutOptions,
  type StorageAdapter,
  type StoredObject,
  toBytes,
} from './index'

interface MemoryEntry {
  data: Uint8Array
  contentType: string | null
  updatedAt: Date
}

/**
 * The in-memory embedded adapter (SPE-47627): the contract suite's
 * reference implementation and the right shape for tests and
 * ephemeral single-process apps.
 */
export function createMemoryStorage(options?: {
  capabilitySecret?: string
  now?: () => Date
}): StorageAdapter {
  const now = options?.now ?? (() => new Date())
  const signer = new CapabilitySigner(options?.capabilitySecret, now)
  const entries = new Map<string, MemoryEntry>()

  return {
    async put(key, data, putOptions?: PutOptions): Promise<StoredObject> {
      assertValidKey(key)
      const bytes = toBytes(data)
      const entry: MemoryEntry = {
        data: bytes,
        contentType: putOptions?.contentType ?? null,
        updatedAt: now(),
      }
      entries.set(key, entry)
      return Promise.resolve({
        key,
        size: bytes.byteLength,
        contentType: entry.contentType,
        updatedAt: entry.updatedAt,
      })
    },
    async get(key): Promise<Uint8Array | null> {
      assertValidKey(key)
      return Promise.resolve(entries.get(key)?.data ?? null)
    },
    async delete(key): Promise<boolean> {
      assertValidKey(key)
      return Promise.resolve(entries.delete(key))
    },
    async list(prefix = ''): Promise<Array<string>> {
      const keys = [...entries.keys()].filter((key) => key.startsWith(prefix))
      keys.sort()
      return Promise.resolve(keys)
    },
    async stat(key): Promise<StoredObject | null> {
      assertValidKey(key)
      const entry = entries.get(key)
      if (entry === undefined) {
        return Promise.resolve(null)
      }
      return Promise.resolve({
        key,
        size: entry.data.byteLength,
        contentType: entry.contentType,
        updatedAt: entry.updatedAt,
      })
    },
    async capabilityUrl(key, urlOptions?: { expiresInMs?: number }): Promise<string | null> {
      assertValidKey(key)
      return Promise.resolve(signer.sign(key, urlOptions?.expiresInMs))
    },
    async verifyCapabilityUrl(url): Promise<{ key: string } | null> {
      return Promise.resolve(signer.verify(url))
    },
  }
}

import { randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import {
  assertValidKey,
  CapabilitySigner,
  InvalidKeyError,
  type PutOptions,
  type StorageAdapter,
  type StoredObject,
  toBytes,
} from './index'

export interface DiskStorageOptions {
  /** Sandbox root. Every object lives under it; nothing escapes. */
  root: string
  capabilitySecret?: string
  now?: () => Date
}

interface Sidecar {
  contentType: string | null
}

/**
 * File names the adapter writes for itself: content-type sidecars and
 * in-flight temp files. No key segment may take one of these shapes, so
 * a caller can never address the adapter's own files. Case-insensitive
 * because some filesystems are.
 */
const RESERVED_NAME = /(\.kmeta\.json|\.tmp-\d+-[0-9a-f-]{36})$/i

/**
 * The local-disk embedded adapter (SPE-47627). Objects are files
 * under `root`; each object's content type rides in a
 * `<file>.kmeta.json` sidecar (excluded from listings, and reserved:
 * such a key is rejected). Writes go
 * to a temporary file in the same directory and rename into place,
 * so a reader never sees a half-written object. The resolved path
 * is verified to stay under the root after key validation — two
 * independent traversal defences, both contract-tested.
 */
export function createDiskStorage(options: DiskStorageOptions): StorageAdapter {
  const root = resolve(options.root)
  const now = options.now ?? (() => new Date())
  const signer = new CapabilitySigner(options.capabilitySecret, now)

  function pathFor(key: string): string {
    assertValidKey(key)
    const segments = key.split('/')
    if (segments.some((segment) => RESERVED_NAME.test(segment))) {
      throw new InvalidKeyError(key)
    }
    const path = resolve(join(root, ...segments))
    if (path !== root && !path.startsWith(root + sep)) {
      throw new Error(`Storage key escapes the root: ${key}`)
    }
    return path
  }

  async function readSidecar(path: string): Promise<Sidecar | null> {
    try {
      const raw = await readFile(`${path}.kmeta.json`, 'utf8')
      return JSON.parse(raw) as Sidecar
    } catch {
      return null
    }
  }

  async function statKey(key: string): Promise<StoredObject | null> {
    const path = pathFor(key)
    try {
      const info = await stat(path)
      if (!info.isFile()) {
        return null
      }
      const sidecar = await readSidecar(path)
      return {
        key,
        size: info.size,
        contentType: sidecar?.contentType ?? null,
        updatedAt: info.mtime,
      }
    } catch {
      return null
    }
  }

  return {
    async put(key, data, putOptions?: PutOptions): Promise<StoredObject> {
      const path = pathFor(key)
      const bytes = toBytes(data)
      await mkdir(dirname(path), { recursive: true })
      // A random suffix: two concurrent puts to one key must never share a temp file.
      const temp = `${path}.tmp-${process.pid}-${randomUUID()}`
      await writeFile(temp, bytes)
      await rename(temp, path)
      const sidecar: Sidecar = { contentType: putOptions?.contentType ?? null }
      await writeFile(`${path}.kmeta.json`, JSON.stringify(sidecar))
      const stored = await statKey(key)
      return stored as StoredObject
    },
    async get(key): Promise<Uint8Array | null> {
      const path = pathFor(key)
      try {
        return new Uint8Array(await readFile(path))
      } catch {
        return null
      }
    },
    async delete(key): Promise<boolean> {
      const path = pathFor(key)
      const existed = (await statKey(key)) !== null
      if (!existed) {
        return false
      }
      await rm(path, { force: true })
      await rm(`${path}.kmeta.json`, { force: true })
      return true
    },
    async list(prefix = ''): Promise<Array<string>> {
      const keys: Array<string> = []
      async function walk(dir: string): Promise<void> {
        let entries: Array<Dirent>
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          // Skipped before any stat: a temp file may be renamed away at any moment.
          if (RESERVED_NAME.test(entry.name)) {
            continue
          }
          const full = join(dir, entry.name)
          const kind = entry.isSymbolicLink() ? await stat(full).catch(() => null) : entry
          if (kind === null) {
            continue
          }
          if (kind.isDirectory()) {
            await walk(full)
          } else {
            const key = full
              .slice(root.length + 1)
              .split(sep)
              .join('/')
            if (key.startsWith(prefix)) {
              keys.push(key)
            }
          }
        }
      }
      await walk(root)
      keys.sort()
      return keys
    },
    stat: statKey,
    // async: a bad key or ttl rejects, as in every other adapter method.
    async capabilityUrl(key, urlOptions?: { expiresInMs?: number }): Promise<string | null> {
      pathFor(key)
      return signer.sign(key, urlOptions?.expiresInMs)
    },
    verifyCapabilityUrl(url): Promise<{ key: string } | null> {
      return Promise.resolve(signer.verify(url))
    },
  }
}

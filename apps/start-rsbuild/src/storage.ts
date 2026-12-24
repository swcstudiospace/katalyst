import { join } from 'node:path'
import { createDiskStorage, type StorageAdapter } from '@swcstudio/storage'

/**
 * The template's storage wiring (SPE-47627): the `@swcstudio/storage`
 * disk adapter rooted at `UPLOAD_DIR` (default: `.uploads/` under
 * the working directory — gitignored, runtime data only). An
 * `UPLOAD_CAPABILITY_SECRET` enables signed capability URLs on the
 * same adapter. A real app points the interface at its
 * S3-compatible adapter instead; the route does not change.
 */
export const MAX_UPLOAD_BYTES = 1024 * 1024
export const UPLOAD_CONTENT_TYPES: ReadonlyArray<string> = [
  'text/plain',
  'application/json',
  'image/png',
  'application/octet-stream',
]

let storage: StorageAdapter | undefined

export function getUploadStorage(): StorageAdapter {
  storage ??= createDiskStorage({
    root: process.env.UPLOAD_DIR ?? join(process.cwd(), '.uploads'),
    capabilitySecret: process.env.UPLOAD_CAPABILITY_SECRET,
  })
  return storage
}

/** The key namespace one user's uploads live under; they can read nothing outside it. */
export function uploadPrefixFor(userId: string): string {
  return `users/${userId}/`
}

/**
 * Reduce an uploaded filename to a safe storage key in the user's
 * namespace: basename only, conservative character set, no leading
 * dots. Returns null when nothing usable remains.
 */
export function uploadKeyFor(userId: string, filename: string): string | null {
  const basename = filename.split(/[\\/]/).at(-1) ?? ''
  const cleaned = basename.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? null : `${uploadPrefixFor(userId)}${cleaned}`
}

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

/**
 * A user id is safe as a single key segment only when it is
 * non-empty and neither a separator-bearing string nor a dot
 * segment: `a/b` would collide with user `a`'s nested objects,
 * `..`/`.' would escape or alias the namespace. Anything else
 * gets no namespace at all (callers refuse / 404).
 */
export function isSafeUserId(userId: string): boolean {
  return (
    userId !== '' &&
    userId !== '.' &&
    userId !== '..' &&
    !userId.includes('/') &&
    !userId.includes('\\') &&
    !userId.includes('\0')
  )
}

/** The key namespace one user's uploads live under, or null for an unsafe id. */
export function uploadPrefixFor(userId: string): string | null {
  return isSafeUserId(userId) ? `users/${userId}/` : null
}

/**
 * Whether `key` canonically names an object in this user's
 * namespace: under their (valid) prefix with no empty, `.` or
 * `..` segment and no backslash/NUL — a bare `startsWith` would
 * admit `users/<id>/../<other>/…` before the storage layer saw it.
 */
export function isOwnUploadKey(userId: string, key: string): boolean {
  const prefix = uploadPrefixFor(userId)
  if (prefix === null || !key.startsWith(prefix)) {
    return false
  }
  if (key.includes('\\') || key.includes('\0')) {
    return false
  }
  const rest = key.slice(prefix.length)
  return rest !== '' && rest.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/**
 * Reduce an uploaded filename to a safe storage key in the user's
 * namespace: basename only, conservative character set, no leading
 * dots. Returns null when nothing usable remains.
 */
export function uploadKeyFor(userId: string, filename: string): string | null {
  const prefix = uploadPrefixFor(userId)
  if (prefix === null) {
    return null
  }
  const basename = filename.split(/[\\/]/).at(-1) ?? ''
  const cleaned = basename.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? null : `${prefix}${cleaned}`
}

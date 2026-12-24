import { InvalidKeyError } from '@swcstudio/storage'
import { createFileRoute } from '@tanstack/react-router'
import { currentUser, getServices } from '../../services'

const MAX_UPLOAD_BYTES = 1024 * 1024
const UPLOAD_CONTENT_TYPES: ReadonlyArray<string> = [
  'text/plain',
  'application/json',
  'image/png',
  'application/octet-stream',
]

function isSafeUserId(userId: string): boolean {
  return (
    userId !== '' &&
    userId !== '.' &&
    userId !== '..' &&
    !userId.includes('/') &&
    !userId.includes('\\') &&
    !userId.includes('\0')
  )
}

function uploadPrefixFor(userId: string): string | null {
  return isSafeUserId(userId) ? `users/${userId}/` : null
}

/** Canonical own-namespace check: valid prefix, no empty/`.`/`..` segment, no backslash/NUL. */
function isOwnUploadKey(userId: string, key: string): boolean {
  const prefix = uploadPrefixFor(userId)
  if (prefix === null || !key.startsWith(prefix)) {
    return false
  }
  if (key.includes('\\') || key.includes('\0')) {
    return false
  }
  const rest = key.slice(prefix.length)
  return (
    rest !== '' &&
    rest.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  )
}

function uploadKeyFor(userId: string, filename: string): string | null {
  const prefix = uploadPrefixFor(userId)
  if (prefix === null) {
    return null
  }
  const basename = filename.split(/[\\/]/).at(-1) ?? ''
  const cleaned = basename.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? null : `${prefix}${cleaned}`
}

/**
 * Upload/download over @swcstudio/storage (SPE-47633), the same
 * shape as the server template's route: session required, multipart
 * `file` field, 1 MiB limit, content-type allowlist, sanitised keys
 * in the caller's namespace; GET `?key=` downloads the caller's own
 * objects as attachments. Distinct statuses per failure:
 * 400 / 401 / 413 / 415 / 404.
 */
export const Route = createFileRoute('/api/upload')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await currentUser(request)
        if (user === null) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        let form: FormData
        try {
          form = await request.formData()
        } catch {
          return Response.json({ error: 'invalid_form' }, { status: 400 })
        }
        const file = form.get('file')
        if (!(file instanceof File)) {
          return Response.json({ error: 'file_field_required' }, { status: 400 })
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          return Response.json(
            { error: 'file_too_large', limit: MAX_UPLOAD_BYTES },
            { status: 413 },
          )
        }
        if (!UPLOAD_CONTENT_TYPES.includes(file.type)) {
          return Response.json(
            {
              error: 'content_type_not_allowed',
              received: file.type,
              // Spread to an array: a Set serialises to {} via Response.json().
              allowed: [...UPLOAD_CONTENT_TYPES],
            },
            { status: 415 },
          )
        }
        const key = uploadKeyFor(user.id, file.name)
        if (key === null) {
          return Response.json({ error: 'invalid_filename' }, { status: 400 })
        }
        const services = await getServices()
        const data = new Uint8Array(await file.arrayBuffer())
        try {
          const stored = await services.storage.put(key, data, { contentType: file.type })
          return Response.json(
            { key: stored.key, size: stored.size, contentType: stored.contentType },
            { status: 201 },
          )
        } catch (error) {
          if (error instanceof InvalidKeyError) {
            return Response.json({ error: 'invalid_filename' }, { status: 400 })
          }
          throw error
        }
      },
      GET: async ({ request }) => {
        const user = await currentUser(request)
        if (user === null) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        const key = new URL(request.url).searchParams.get('key')
        if (key === null || key === '') {
          return Response.json({ error: 'key_required' }, { status: 400 })
        }
        if (!isOwnUploadKey(user.id, key)) {
          return Response.json({ error: 'not_found' }, { status: 404 })
        }
        const services = await getServices()
        try {
          const data = await services.storage.get(key)
          if (data === null) {
            return Response.json({ error: 'not_found' }, { status: 404 })
          }
          return new Response(new Uint8Array(data), {
            headers: {
              // Never serve the attacker-chosen stored content type.
              'content-type': 'application/octet-stream',
              'x-content-type-options': 'nosniff',
              'content-length': String(data.byteLength),
              'content-disposition': 'attachment',
            },
          })
        } catch (error) {
          if (error instanceof InvalidKeyError) {
            return Response.json({ error: 'invalid_key' }, { status: 400 })
          }
          throw error
        }
      },
    },
  },
})

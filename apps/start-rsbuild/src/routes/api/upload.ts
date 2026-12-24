import { InvalidKeyError } from '@swcstudio/storage'
import { createFileRoute } from '@tanstack/react-router'
import { getAuthService, readSessionToken } from '../../auth'
import {
  getUploadStorage,
  isOwnUploadKey,
  MAX_UPLOAD_BYTES,
  UPLOAD_CONTENT_TYPES,
  uploadKeyFor,
} from '../../storage'

/** The signed-in user's id, or the response that refuses the request. */
async function requireUserId(request: Request): Promise<string | Response> {
  const auth = await getAuthService()
  if (auth === null) {
    return Response.json({ error: 'auth_not_configured' }, { status: 503 })
  }
  const token = readSessionToken(request)
  const resolved = token === null ? null : await auth.authenticate(token)
  return resolved === null
    ? Response.json({ error: 'unauthenticated' }, { status: 401 })
    : resolved.user.id
}

/**
 * The template's upload route (SPE-47627), backed by
 * `@swcstudio/storage`. Both methods require a session. POST takes a
 * multipart form with a `file` field, enforces the size limit and
 * content-type allowlist, and stores under a sanitised filename key
 * in the caller's own namespace; GET `?key=` downloads one of the
 * caller's objects as an attachment.
 * Every failure shape is a distinct status: 400 malformed,
 * 401 unauthenticated, 413 too large, 415 disallowed type,
 * 404 unknown key (another user's key included), 503 auth not
 * configured.
 */
export const Route = createFileRoute('/api/upload')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await requireUserId(request)
        if (userId instanceof Response) {
          return userId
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
        const key = uploadKeyFor(userId, file.name)
        if (key === null) {
          return Response.json({ error: 'invalid_filename' }, { status: 400 })
        }
        const data = new Uint8Array(await file.arrayBuffer())
        try {
          const stored = await getUploadStorage().put(key, data, { contentType: file.type })
          return Response.json(
            { key: stored.key, size: stored.size, contentType: stored.contentType },
            { status: 201 },
          )
        } catch (error) {
          // A reserved or over-long name is the caller's error, not ours.
          if (error instanceof InvalidKeyError) {
            return Response.json({ error: 'invalid_filename' }, { status: 400 })
          }
          throw error
        }
      },
      GET: async ({ request }) => {
        const userId = await requireUserId(request)
        if (userId instanceof Response) {
          return userId
        }
        const key = new URL(request.url).searchParams.get('key')
        if (key === null || key === '') {
          return Response.json({ error: 'key_required' }, { status: 400 })
        }
        if (!isOwnUploadKey(userId, key)) {
          return Response.json({ error: 'not_found' }, { status: 404 })
        }
        const storage = getUploadStorage()
        try {
          const data = await storage.get(key)
          if (data === null) {
            return Response.json({ error: 'not_found' }, { status: 404 })
          }
          return new Response(new Uint8Array(data), {
            headers: {
              // Never serve the attacker-chosen stored content type:
              // force a neutral type so the bytes cannot be sniffed
              // or rendered as active content in this origin.
              'content-type': 'application/octet-stream',
              'x-content-type-options': 'nosniff',
              // Uploaded bytes are never rendered in this origin.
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

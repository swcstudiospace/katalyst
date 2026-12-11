import { InvalidKeyError } from '@swcstudio/storage'
import { createFileRoute } from '@tanstack/react-router'
import {
  getUploadStorage,
  MAX_UPLOAD_BYTES,
  UPLOAD_CONTENT_TYPES,
  uploadKeyFor,
} from '../../storage'

/**
 * The template's upload route (SPE-47627), backed by
 * `@swcstudio/storage`. POST takes a multipart form with a `file`
 * field, enforces the size limit and content-type allowlist, and
 * stores under a sanitised filename key; GET `?key=` downloads.
 * Every failure shape is a distinct status: 400 malformed,
 * 413 too large, 415 disallowed type, 404 unknown key.
 */
export const Route = createFileRoute('/api/upload')({
  server: {
    handlers: {
      POST: async ({ request }) => {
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
            { error: 'content_type_not_allowed', received: file.type },
            { status: 415 },
          )
        }
        const key = uploadKeyFor(file.name)
        if (key === null) {
          return Response.json({ error: 'invalid_filename' }, { status: 400 })
        }
        const data = new Uint8Array(await file.arrayBuffer())
        const stored = await getUploadStorage().put(key, data, { contentType: file.type })
        return Response.json(
          { key: stored.key, size: stored.size, contentType: stored.contentType },
          { status: 201 },
        )
      },
      GET: async ({ request }) => {
        const key = new URL(request.url).searchParams.get('key')
        if (key === null || key === '') {
          return Response.json({ error: 'key_required' }, { status: 400 })
        }
        const storage = getUploadStorage()
        try {
          const data = await storage.get(key)
          if (data === null) {
            return Response.json({ error: 'not_found' }, { status: 404 })
          }
          const stat = await storage.stat(key)
          return new Response(new Uint8Array(data), {
            headers: { 'content-type': stat?.contentType ?? 'application/octet-stream' },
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

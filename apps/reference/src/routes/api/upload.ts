import { InvalidKeyError } from '@swcstudio/storage'
import { createFileRoute } from '@tanstack/react-router'
import { getServices } from '../../services'

const MAX_UPLOAD_BYTES = 1024 * 1024
const UPLOAD_CONTENT_TYPES: ReadonlyArray<string> = [
  'text/plain',
  'application/json',
  'image/png',
  'application/octet-stream',
]

function uploadKeyFor(filename: string): string | null {
  const basename = filename.split(/[\\/]/).at(-1) ?? ''
  const cleaned = basename.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? null : cleaned
}

/**
 * Upload/download over @swcstudio/storage (SPE-47633), the same
 * shape as the server template's route: multipart `file` field,
 * 1 MiB limit, content-type allowlist, sanitised keys; GET `?key=`
 * downloads. Distinct statuses per failure: 400 / 413 / 415 / 404.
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
        const services = await getServices()
        const data = new Uint8Array(await file.arrayBuffer())
        const stored = await services.storage.put(key, data, { contentType: file.type })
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
        const services = await getServices()
        try {
          const data = await services.storage.get(key)
          if (data === null) {
            return Response.json({ error: 'not_found' }, { status: 404 })
          }
          const stat = await services.storage.stat(key)
          return new Response(new Uint8Array(data), {
            headers: {
              'content-type': stat?.contentType ?? 'application/octet-stream',
              'content-length': String(data.byteLength),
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

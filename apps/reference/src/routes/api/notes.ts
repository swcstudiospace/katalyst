import { issuePath, validate } from '@swcstudio/validation'
import { createFileRoute } from '@tanstack/react-router'
import { noteSchema } from '../../schemas'
import { currentUser, getServices, notesTable } from '../../services'

/**
 * Notes (SPE-47633): the protected resource. GET answers the
 * caller's notes plus a cache-fronted total count (5s TTL, tagged
 * `notes`); POST validates, inserts through the typed db layer,
 * invalidates the tag, and enqueues the `note-created` job — whose
 * handler sends the notification email into the capture outbox.
 * The POST drains the queue before answering so the side effects
 * are observable in-process (a deployed app lets the timer pump
 * do it asynchronously instead).
 */
export const Route = createFileRoute('/api/notes')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await currentUser(request)
        if (!user) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        const services = await getServices()
        const count = await services.cache.getOrSet(
          'notes:count',
          () => services.db.select(notesTable).all().length,
          { ttlMs: 5000, tags: ['notes'] },
        )
        const notes = services.db.select(notesTable).orderBy(notesTable.c.createdAt, 'desc').all()
        return Response.json({ count, notes })
      },
      POST: async ({ request }) => {
        const user = await currentUser(request)
        if (!user) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ error: 'invalid_json' }, { status: 400 })
        }
        const parsed = await validate(noteSchema, body)
        if (!parsed.success) {
          return Response.json(
            {
              error: 'validation_failed',
              issues: parsed.issues.map((issue) => ({
                path: issuePath(issue),
                message: issue.message,
              })),
            },
            { status: 400 },
          )
        }
        const services = await getServices()
        const [note] = services.db
          .insert(notesTable)
          .values({ author: user.email, body: parsed.data.body, createdAt: Date.now() })
          .returning()
        await services.cache.invalidateTag('notes')
        await services.jobs.enqueue('note-created', { to: user.email, body: parsed.data.body })
        await services.jobs.drain()
        return Response.json({ note }, { status: 201 })
      },
    },
  },
})

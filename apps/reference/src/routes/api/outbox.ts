import { createFileRoute } from '@tanstack/react-router'
import { currentUser, getServices } from '../../services'

/**
 * The capture outbox (SPE-47633): every email the app "sent",
 * inspectable over HTTP — the capture transport's whole point.
 * A production app swaps the capture transport for SMTP/provider
 * delivery and deletes this route.
 *
 * The outbox holds recipient addresses and message bodies, so the
 * route is off by default (404) and, when `REF_EXPOSE_OUTBOX=1`
 * enables it for local inspection, still requires a signed-in user
 * (401 otherwise).
 */
export const Route = createFileRoute('/api/outbox')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (process.env.REF_EXPOSE_OUTBOX !== '1') {
          return Response.json({ error: 'not_found' }, { status: 404 })
        }
        if (!(await currentUser(request))) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        const services = await getServices()
        return Response.json({ messages: services.outbox.messages })
      },
    },
  },
})

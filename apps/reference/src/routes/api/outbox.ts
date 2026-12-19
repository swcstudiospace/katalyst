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
 * (401 otherwise) and shows that user only the messages addressed to
 * them — each projected to what that recipient receives: other `to`
 * recipients are redacted, `replyTo` is kept only when it is the
 * signed-in user's own address, and raw headers (which can carry
 * Cc/Bcc and other parties' metadata) are dropped.
 */
export const Route = createFileRoute('/api/outbox')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (process.env.REF_EXPOSE_OUTBOX !== '1') {
          return Response.json({ error: 'not_found' }, { status: 404 })
        }
        const user = await currentUser(request)
        if (!user) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        const services = await getServices()
        const email = user.email.toLowerCase()
        const messages = services.outbox.messages.flatMap((message) => {
          const recipient = message.to.find((to) => to.toLowerCase() === email)
          if (recipient === undefined) return []
          return [
            {
              from: message.from,
              to: [recipient],
              subject: message.subject,
              text: message.text,
              html: message.html,
              replyTo:
                message.replyTo?.toLowerCase() === email
                  ? message.replyTo
                  : undefined,
            },
          ]
        })
        return Response.json({ messages })
      },
    },
  },
})

import { createFileRoute } from '@tanstack/react-router'
import { getServices } from '../../services'

/**
 * The capture outbox (SPE-47633): every email the app "sent",
 * inspectable over HTTP — the capture transport's whole point.
 * A production app swaps the capture transport for SMTP/provider
 * delivery and deletes this route.
 */
export const Route = createFileRoute('/api/outbox')({
  server: {
    handlers: {
      GET: async () => {
        const services = await getServices()
        return Response.json({ messages: services.outbox.messages })
      },
    },
  },
})

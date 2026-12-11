import { createFileRoute } from '@tanstack/react-router'

/**
 * The template's API-route example: a file route whose `server`
 * handlers answer raw HTTP (no component, no loader). Health is
 * the shape every deployment target in the framework expects —
 * 200 + JSON identifying the service.
 */
export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () =>
        Response.json({
          status: 'ok',
          service: 'katalyst-server-template',
          time: new Date().toISOString(),
        }),
    },
  },
})

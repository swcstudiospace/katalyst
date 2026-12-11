import { createFileRoute } from '@tanstack/react-router'
import { getAuthService, readSessionToken } from '../../auth'

/**
 * The template's protected route (SPE-47625): answers the session's
 * user, or 401 for every unauthenticated shape — no cookie,
 * malformed, tampered or expired token are indistinguishable here,
 * exactly as `AuthService.authenticate` resolves them all to null.
 */
export const Route = createFileRoute('/api/me')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await getAuthService()
        if (auth === null) {
          return Response.json({ error: 'auth_not_configured' }, { status: 503 })
        }
        const token = readSessionToken(request)
        const resolved = token === null ? null : await auth.authenticate(token)
        if (resolved === null) {
          return Response.json({ error: 'unauthenticated' }, { status: 401 })
        }
        return Response.json({ user: resolved.user })
      },
    },
  },
})

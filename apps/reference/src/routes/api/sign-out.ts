import { createFileRoute } from '@tanstack/react-router'
import {
  clearedSessionCookieHeader,
  cookieIsSecure,
  getServices,
  sessionTokenFromRequest,
} from '../../services'

/** Sign-out: revoke the session server-side and clear the cookie. Idempotent. */
export const Route = createFileRoute('/api/sign-out')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const services = await getServices()
        const token = sessionTokenFromRequest(request)
        if (token) {
          await services.auth.signOut(token)
        }
        return Response.json(
          { signedOut: true },
          { headers: { 'set-cookie': clearedSessionCookieHeader(cookieIsSecure(request)) } },
        )
      },
    },
  },
})

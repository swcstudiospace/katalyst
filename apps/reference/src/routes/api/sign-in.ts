import { InvalidCredentialsError } from '@swcstudio/auth'
import { issuePath, validate } from '@swcstudio/validation'
import { createFileRoute } from '@tanstack/react-router'
import { signInSchema } from '../../schemas'
import { cookieIsSecure, getServices, sessionCookieHeader } from '../../services'

/**
 * Sign-in (SPE-47633): validates the body on the framework
 * validation surface, verifies through @swcstudio/auth, issues
 * the session as an HttpOnly cookie. 503 when no demo user is
 * configured (DEMO_AUTH_EMAIL/DEMO_AUTH_PASSWORD unset) — the app
 * ships no baked-in credentials.
 */
export const Route = createFileRoute('/api/sign-in')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const services = await getServices()
        if (!services.demoSeeded) {
          return Response.json({ error: 'auth_not_configured' }, { status: 503 })
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return Response.json({ error: 'invalid_json' }, { status: 400 })
        }
        const parsed = await validate(signInSchema, body)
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
        try {
          const { user, session } = await services.auth.signIn(parsed.data)
          return Response.json(
            { user },
            {
              headers: {
                'set-cookie': sessionCookieHeader(
                  session.token,
                  session.expiresAt,
                  cookieIsSecure(request),
                ),
              },
            },
          )
        } catch (error) {
          if (error instanceof InvalidCredentialsError) {
            return Response.json({ error: 'invalid_credentials' }, { status: 401 })
          }
          throw error
        }
      },
    },
  },
})

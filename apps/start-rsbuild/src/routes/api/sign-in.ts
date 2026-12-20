import { InvalidCredentialsError } from '@swcstudio/auth'
import { issuePath, validate } from '@swcstudio/validation'
import { createFileRoute } from '@tanstack/react-router'
import { cookieIsSecure, getAuthService, sessionCookieHeader } from '../../auth'
import { signInSchema } from '../../auth-schema'

/**
 * The template's sign-in route (SPE-47625): validates the JSON body
 * against the shared sign-in schema, verifies credentials through
 * `@swcstudio/auth`, and issues the session as an HttpOnly cookie.
 * Failure shapes are deliberately coarse — 400 with schema issues
 * for a malformed body, one 401 for every credential failure.
 */
export const Route = createFileRoute('/api/sign-in')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await getAuthService()
        if (auth === null) {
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
          const { user, session } = await auth.signIn(parsed.data)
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

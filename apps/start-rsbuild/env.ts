import { createObservability } from '@swcstudio/observability'
import { issuePath, v } from '@swcstudio/validation'
import { defineEnv, EnvConfigError } from '@swcstudio/validation/env'

const { logger } = createObservability()

/**
 * The server template's environment contract (host process side).
 * Declared on the framework validation surface; `loadServerEnv`
 * runs it before the server binds a port, so a malformed env fails
 * the boot with named keys — never mid-request. Apps extend this
 * schema with their own required keys.
 */
export const serverEnvSchema = v.object({
  NODE_ENV: v.optional(v.string(), 'development'),
  PORT: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d+$/, 'PORT must be a port number'),
      v.check(
        (input) => Number(input) >= 1 && Number(input) <= 65535,
        'PORT must be between 1 and 65535',
      ),
    ),
    '3210',
  ),
  // Request security (v0.5.0). CSRF_SECRET signs the double-submit
  // tokens; unset means a per-boot random secret (development
  // posture — tokens die with the process). Set it in production.
  // Non-empty when set: an empty CSRF_SECRET= would otherwise pass
  // schema and crash boot inside createCsrfProtection instead of
  // failing here with a named env error.
  CSRF_SECRET: v.optional(
    v.pipe(v.string(), v.minLength(16, 'CSRF_SECRET must be at least 16 characters when set')),
  ),
  RATE_LIMIT_PER_MINUTE: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d*[1-9]\d*$/, 'RATE_LIMIT_PER_MINUTE must be a positive integer'),
    ),
    '120',
  ),
  // Trusted proxies appending X-Forwarded-For. 0 (default) ignores the header.
  TRUSTED_PROXY_HOPS: v.optional(
    v.pipe(v.string(), v.regex(/^\d+$/, 'TRUSTED_PROXY_HOPS must be a non-negative integer')),
    '0',
  ),
})

export type ServerEnv = Readonly<{
  NODE_ENV: string
  PORT: string
  CSRF_SECRET?: string
  RATE_LIMIT_PER_MINUTE: string
  TRUSTED_PROXY_HOPS: string
}>

/**
 * Production CSRF assertion (fix-forward finding 18): a production
 * boot without CSRF_SECRET must fail closed here, with the key named,
 * instead of silently falling back to a per-boot random secret (which
 * also invalidates every issued token on restart). Development keeps
 * the per-boot random posture, warned loudly at the security module.
 */
function assertProductionCsrfSecret(env: ServerEnv): void {
  if (env.NODE_ENV === 'production' && !env.CSRF_SECRET) {
    throw new EnvConfigError([
      { path: 'CSRF_SECRET', message: 'CSRF_SECRET is required in production' },
    ])
  }
}

export async function loadServerEnv() {
  const env = await defineEnv(serverEnvSchema)
  assertProductionCsrfSecret(env)
  logger.info('server env validated', { nodeEnv: env.NODE_ENV, port: env.PORT })
  return env
}

/**
 * Synchronous validated env load for modules that evaluate at import
 * time (src/security.ts imports evaluate before loadServerEnv() runs
 * in server.ts). Same schema, same EnvConfigError contract, via the
 * schema's Standard Schema validate — the schema is synchronous, so
 * a Promise result is a programming error, not a config error.
 */
export function loadServerEnvSync(
  source: Record<string, string | undefined> = process.env,
): ServerEnv {
  const result = serverEnvSchema['~standard'].validate(source)
  if (result instanceof Promise) {
    throw new Error('serverEnvSchema must validate synchronously')
  }
  if (result.issues) {
    throw new EnvConfigError(
      result.issues.map((issue) => ({ path: issuePath(issue), message: issue.message })),
    )
  }
  const env = result.value as ServerEnv
  assertProductionCsrfSecret(env)
  return Object.freeze({ ...env })
}

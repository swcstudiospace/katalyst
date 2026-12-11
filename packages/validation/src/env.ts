import type { StandardSchemaV1 } from '@standard-schema/spec'
import { issuePath, validate } from './index'

/**
 * Environment configuration validation (SPE-47623), built on the
 * framework validation surface. An app declares its env contract as a
 * Standard Schema over string values; `defineEnv` validates the
 * process env (or an injected source) once at boot and returns the
 * typed, frozen result — or throws `EnvConfigError` before the app
 * serves anything.
 *
 * Fail-fast contract: the error names the offending keys and the
 * schema messages, and nothing else. Received values are never
 * carried into the error — env values are secrets often enough that
 * echoing them into a boot log would be a leak.
 */
export interface EnvIssue {
  path: string
  message: string
}

/** Thrown by `defineEnv` — carries key paths and messages, never values. */
export class EnvConfigError extends Error {
  readonly issues: ReadonlyArray<EnvIssue>

  constructor(issues: ReadonlyArray<EnvIssue>) {
    super(
      `Invalid environment configuration:\n${issues
        .map((issue) => `  - ${issue.path || '(root)'}: ${issue.message}`)
        .join('\n')}`,
    )
    this.name = 'EnvConfigError'
    this.issues = issues
  }
}

export interface DefineEnvOptions {
  /** Env source; defaults to `process.env` when present, else empty. */
  source?: Record<string, string | undefined>
}

function defaultSource(): Record<string, string | undefined> {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env
  return env ?? {}
}

/**
 * Validate `source` against `schema` and return the typed, frozen
 * config. Unknown keys in the source are ignored by object schemas,
 * so the whole process env can be passed safely.
 */
export async function defineEnv<S extends StandardSchemaV1>(
  schema: S,
  options: DefineEnvOptions = {},
): Promise<Readonly<StandardSchemaV1.InferOutput<S>>> {
  const result = await validate(schema, options.source ?? defaultSource())
  if (!result.success) {
    throw new EnvConfigError(
      result.issues.map((issue) => ({ path: issuePath(issue), message: issue.message })),
    )
  }
  return Object.freeze(result.data)
}

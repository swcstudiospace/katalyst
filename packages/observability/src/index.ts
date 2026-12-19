/**
 * Observability hooks (SPE-47623): a structured logger and an
 * error-reporting hook behind small interfaces an app can plug a
 * real sink/reporter into (a log shipper, Sentry-class service, the
 * platform console).
 *
 * Two safety contracts, both test-pinned:
 *
 * - **Zero-config is no-op-safe.** `createObservability()` with no
 *   arguments works: the logger writes structured JSON lines to the
 *   console sink, `reportError` routes through that logger, and no
 *   method ever throws — a broken sink, a circular context or a
 *   non-Error thrown value cannot take the caller down.
 * - **Secrets never reach a sink.** Context is deep-redacted before
 *   emission: any key whose name matches the secret patterns
 *   (password, token, secret, authorization, api key, cookie, …) has
 *   its value replaced with `[redacted]`, at any depth, including
 *   inside arrays. The planted-secret test proves a known secret
 *   string never appears in emitted output.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogRecord {
  time: string
  level: LogLevel
  message: string
  context?: Record<string, unknown>
}

export type LogSink = (record: LogRecord) => void | Promise<void>

export type ErrorReporter = (error: unknown, context?: Record<string, unknown>) => void

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void
  info(message: string, context?: Record<string, unknown>): void
  warn(message: string, context?: Record<string, unknown>): void
  error(message: string, context?: Record<string, unknown>): void
  /** A logger with extra context merged into every record. */
  child(context: Record<string, unknown>): Logger
}

export interface ObservabilityOptions {
  /** Where log records go. Default: JSON lines to the console. */
  sink?: LogSink
  /** Where reported errors go. Default: through the logger. */
  reporter?: ErrorReporter
  /** Records below this level are dropped. Default: `debug` (all). */
  minLevel?: LogLevel
  /** Extra key names (case-insensitive substring) to redact. */
  redactKeys?: ReadonlyArray<string>
  /** Clock override for tests. Default: the system clock. */
  now?: () => Date
}

export interface Observability {
  logger: Logger
  reportError(error: unknown, context?: Record<string, unknown>): void
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

export const REDACTED = '[redacted]'

const DEFAULT_SECRET_PATTERNS: ReadonlyArray<string> = [
  'password',
  'passwd',
  'secret',
  'token',
  'authorization',
  'api-key',
  'apikey',
  'api_key',
  'cookie',
  'auth',
  'credential',
  'session',
  'bearer',
  'jwt',
  'private',
]

function isSecretKey(key: string, patterns: ReadonlyArray<string>): boolean {
  const lowered = key.toLowerCase()
  return patterns.some((pattern) => lowered.includes(pattern))
}

/**
 * Deep-redact a value for emission: secret-named keys at any depth
 * (including inside arrays) lose their values; circular references
 * collapse to `[circular]`; non-plain values pass through untouched.
 * Exported so other surfaces (env errors, server logs) redact the
 * same way.
 */
export function redactValue(
  value: unknown,
  extraKeys: ReadonlyArray<string> = [],
  ancestors: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (ancestors.has(value)) {
    return '[circular]'
  }
  ancestors.add(value)
  try {
    const patterns = [...DEFAULT_SECRET_PATTERNS, ...extraKeys.map((key) => key.toLowerCase())]
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(item, extraKeys, ancestors))
    }
    if (value instanceof Date) {
      return value.toISOString()
    }
    if (value instanceof Map) {
      return [...value.entries()].map(([key, entry]) => [
        redactValue(key, extraKeys, ancestors),
        redactValue(entry, extraKeys, ancestors),
      ])
    }
    if (value instanceof Set) {
      return [...value].map((item) => redactValue(item, extraKeys, ancestors))
    }
    if (value instanceof Error) {
      const cause = (value as { cause?: unknown }).cause
      return {
        name: value.name,
        message: value.message,
        ...(value.stack ? { stack: value.stack } : {}),
        ...(cause !== undefined ? { cause: redactValue(cause, extraKeys, ancestors) } : {}),
      }
    }
    const redacted: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const entry = (value as Record<string, unknown>)[key]
      redacted[key] = isSecretKey(key, patterns)
        ? REDACTED
        : redactValue(entry, extraKeys, ancestors)
    }
    return redacted
  } finally {
    ancestors.delete(value)
  }
}

function redactContext(
  context: Record<string, unknown> | undefined,
  extraKeys: ReadonlyArray<string>,
): Record<string, unknown> | undefined {
  if (!context) {
    return undefined
  }
  return redactValue(context, extraKeys) as Record<string, unknown>
}

function jsonReplacer(_key: string, value: unknown): unknown {
  // BigInt has no JSON form; stringify it instead of throwing the
  // whole record away (SOTA-V06 A-04).
  return typeof value === 'bigint' ? `${value.toString()}n` : value
}

function consoleSink(record: LogRecord): void {
  const line = JSON.stringify(record, jsonReplacer)
  if (record.level === 'error') {
    console.error(line)
  } else if (record.level === 'warn') {
    console.warn(line)
  } else {
    console.log(line)
  }
}

export function createObservability(options: ObservabilityOptions = {}): Observability {
  const sink = options.sink ?? consoleSink
  const minLevel = LEVEL_ORDER[options.minLevel ?? 'debug']
  const extraKeys = options.redactKeys ?? []
  const now = options.now ?? (() => new Date())

  function emit(
    level: LogLevel,
    message: string,
    base: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): void {
    if (LEVEL_ORDER[level] < minLevel) {
      return
    }
    try {
      const merged = redactContext({ ...base, ...context }, extraKeys)
      const record: LogRecord = {
        time: now().toISOString(),
        level,
        message,
        ...(merged && Object.keys(merged).length > 0 ? { context: merged } : {}),
      }
      const result = sink(record)
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => {
          // An async sink failing must never become an unhandled rejection.
        })
      }
    } catch {
      // A sink must never take the caller down with it.
    }
  }

  function makeLogger(base: Record<string, unknown>): Logger {
    return {
      debug: (message, context) => emit('debug', message, base, context),
      info: (message, context) => emit('info', message, base, context),
      warn: (message, context) => emit('warn', message, base, context),
      error: (message, context) => emit('error', message, base, context),
      child: (context) => makeLogger({ ...base, ...context }),
    }
  }

  const logger = makeLogger({})

  function reportError(error: unknown, context?: Record<string, unknown>): void {
    try {
      if (options.reporter) {
        options.reporter(error, redactContext(context, extraKeys))
        return
      }
      const rendered =
        error instanceof Error
          ? { errorName: error.name, errorMessage: error.message }
          : { errorMessage: String(error) }
      emit('error', 'error reported', {}, { ...rendered, ...context })
    } catch {
      // Reporting must never throw into the caller's error path.
    }
  }

  return { logger, reportError }
}

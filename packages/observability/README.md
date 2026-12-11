# @swcstudio/observability

Observability hooks for Katalyst apps (SPE-47623): a structured
logger and an error-reporting hook behind small interfaces, so an app
plugs in its real sink/reporter (log shipper, error service, platform
console) without the framework owning a vendor.

Two safety contracts, both test-pinned:

- **Zero-config is no-op-safe.** `createObservability()` with no
  arguments works — logger writes structured JSON lines to the
  console, `reportError` routes through the logger — and no method
  ever throws: a broken sink, a circular context or a non-Error
  thrown value cannot take the caller down.
- **Secrets never reach a sink.** Context is deep-redacted before
  emission: values under keys matching the secret patterns
  (`password`, `token`, `secret`, `authorization`, `api-key`,
  `cookie`, …) are replaced with `[redacted]` at any depth, including
  inside arrays. The test suite plants a known secret and proves it
  never appears in emitted output.

```ts
import { createObservability } from '@swcstudio/observability'

const { logger, reportError } = createObservability({
  minLevel: 'info',
  // sink: (record) => ship(record),
  // reporter: (error, context) => errors.capture(error, context),
})

const requestLogger = logger.child({ requestId })
requestLogger.info('request handled', { route: '/docs', ms: 12 })
reportError(error, { route: '/submit' })
```

`redactValue` is exported for surfaces that emit context elsewhere
(env errors, server logs) so the whole stack redacts the same way.

# @swcstudio/cache

Caching for Katalyst (SPE-47630): one `Cache` interface with an
embedded in-memory adapter.

```ts
import { createMemoryCache } from '@swcstudio/cache'

const cache = createMemoryCache({ maxEntries: 1000 })
await cache.set('user:1', user, { ttlMs: 60_000, tags: ['users'] })
const user = await cache.get('user:1')
const fresh = await cache.getOrSet('user:2', () => loadUser(2), { tags: ['users'] })
await cache.invalidateTag('users')
```

## The embedded adapter's stated policies

- **Eviction: LRU.** Capacity defaults to 1000 entries; when
  full, the least-recently-used entry is evicted, and a `get`
  counts as use. Evictions are counted in `stats()`.
- **Expiry: lazy, clock-driven.** TTLs come from the per-entry
  `ttlMs` or the cache `defaultTtlMs`; an expired entry is a miss
  on next touch (counted under `expirations`). Time comes from an
  injectable clock — no timers, fully deterministic in tests.
- **Tags** — entries carry tags; `invalidateTag` removes every
  entry with the tag and reports the count. Re-setting a key
  replaces its tags.
- **`getOrSet`** — read-through with in-flight de-duplication:
  concurrent callers share one factory call; a rejected factory
  caches nothing.

External adapters (Redis-class) implement the same surface and
run the shared contract in `test/contract.ts`.

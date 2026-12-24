# @swcstudio/jobs

Background jobs for Katalyst (SPE-47629): an in-process queue
with named handlers, delays, exponential-backoff retries,
dead-lettering, graceful shutdown, and cron schedules — all
driven by an injectable clock so timing behaviour is testable
without real waiting.

```ts
import { createJobQueue } from '@swcstudio/jobs'

const queue = createJobQueue()
queue.register('send-welcome', async (data: { userId: string }) => {
  /* ... */
})
await queue.enqueue('send-welcome', { userId: 'u1' }, { delayMs: 60_000, maxAttempts: 3 })
queue.schedule('send-welcome', '0 9 * * 1', { userId: 'weekly' })
queue.start()
// on shutdown:
await queue.close()
```

## Semantics (the embedded adapter's promises)

- **Serial, due-order execution** — one job at a time, earliest
  due first, FIFO among equals. `drain()` pumps until nothing is
  due (including retries whose backoff elapsed and jobs enqueued
  by handlers); `start()` pumps on a poll interval.
- **Retries** — attempt _n_ (1-based) waits `backoffMs · 2^(n−1)`;
  after `maxAttempts` (default 3) the job lands in
  `deadLetters()` with its error name/message recorded, and the
  `onDeadLetter` hook fires. `requeue(id)` moves a dead letter
  back onto the queue, due now, with a fresh attempt budget.
- **Graceful close** — stops the timer, rejects new enqueues and
  schedule changes (`queue_closed`), waits for the in-flight job
  and drains due jobs (including cron occurrences that are due),
  bounded by a real-time timeout (default 5s). No job starts after
  the timeout. Jobs left over are visible in `stats()` on the
  embedded queue and stay in the file on the persistent one.
- **Cron** — five fields, `*`, ranges, steps, lists; 0 and 7 are
  Sunday; the classic dom/dow OR rule; local-timezone matching.
  `parseCron` / `nextCronTime` are exported for direct use. When
  clocks fall back, a schedule with a fixed minute and hour runs
  once; `*` minutes or hours run through both passes.
- **Schedule identity** — each schedule has a queue-wide `key`,
  by default the job name. Scheduling the same key replaces the
  schedule, so a redeploy with a new expression or payload leaves
  nothing stale behind; `unschedule(key)` removes it. Give each
  schedule its own `key` when one job has several.

External queue adapters (broker/hosted) implement the same
`JobQueue` surface and run the shared contract in
`test/contract.ts`.

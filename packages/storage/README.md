# @swcstudio/storage

Object storage for Katalyst (SPE-47627): one adapter interface
with two embedded adapters — in-memory and local disk — proven by
one contract suite.

## Interface

```ts
import { createDiskStorage, createMemoryStorage } from '@swcstudio/storage'

const storage = createDiskStorage({
  root: '.data/uploads',
  capabilitySecret: process.env.STORAGE_SECRET,
})
await storage.put('docs/hello.txt', 'hello', { contentType: 'text/plain' })
await storage.get('docs/hello.txt') // Uint8Array | null
await storage.list('docs/') // ['docs/hello.txt']
```

- `put` / `get` / `delete` / `list` / `stat` over string keys.
- **Keys are the security boundary**: relative slash-separated
  paths; empty, `.` or `..` segments, backslashes, NUL and
  over-long keys throw `InvalidKeyError` on every operation. The
  disk adapter additionally verifies each resolved path stays
  under its root, writes via temp-file + rename (no half-written
  objects), and keeps content types in `<file>.kmeta.json`
  sidecars that listings hide. Key segments shaped like its
  sidecar or temp files are reserved and throw `InvalidKeyError`.
- **Capability URLs**: with a `capabilitySecret`, an adapter signs
  expiring HMAC URLs (`capabilityUrl`) that `verifyCapabilityUrl`
  resolves back to a key — constant-time, expiry-aware, and
  `null` (never a throw) for anything tampered or foreign.
  Without a secret, `capabilityUrl` returns `null`.

An S3-compatible adapter implements the same `StorageAdapter`
interface and must pass the shared contract in
`test/contract.ts`. The server template wires the disk adapter
into an upload route (`apps/start-rsbuild`, `/api/upload`) —
proof over HTTP in `.planning/research/STORAGE-TEMPLATE-PROOF.md`.

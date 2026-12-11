# Storage template proof (SPE-47627)

`@swcstudio/storage` (disk adapter) wired into the server
template (`apps/start-rsbuild`): `POST /api/upload` accepts a
multipart `file` field under a 1 MiB limit and a content-type
allowlist; `GET /api/upload?key=` downloads. Proven over real HTTP
against the production host (`server.ts`) under Node 24.18.0,
2026-12-11, with `UPLOAD_DIR` pointed at a scratch directory.

```
-- upload text file (expect 201): 201
-- uploaded object: {"key":"proof-note.txt","size":18,"contentType":"text/plain"}
-- download round-trip: hello upload world
-- download content-type: content-type: text/plain
-- oversize 2MiB (expect 413): 413
-- disallowed type gif (expect 415): 415
-- missing key (expect 404): 404
-- traversal key (expect 400): 400
-- no file field (expect 400): 400
-- stored on disk under UPLOAD_DIR: proof-note.txt + proof-note.txt.kmeta.json
```

The adapter contract (round-trips, listing, the traversal key set
on every operation, capability-URL sign/verify/tamper/expiry) is
proven by the `@swcstudio/storage` suite — 18 tests across the
in-memory and disk adapters, including the shared contract in
`packages/storage/test/contract.ts`.

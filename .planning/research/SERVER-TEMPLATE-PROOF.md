# Server template proof — HTTP under Node and Deno (SPE-47622)

The productised server template (`apps/start-rsbuild`) proven the way
the plan's Phase 1 exit requires: real HTTP requests against the
production host (`server.ts`, srvx) under **both** runtimes, after
`pnpm --filter @swcstudio/start-rsbuild build` (exit 0). Assertions
were made against the raw responses; excerpts below are verbatim.

## Node (v24.18.0, `node --experimental-strip-types server.ts`, PORT=3211)

Boot — the env contract validates before the port binds, logged
through the observability surface:

```text
{"time":"2026-12-11T01:25:28.577Z","level":"info","message":"server env validated","context":{"nodeEnv":"development","port":"3211"}}
start-rsbuild listening on http://[::]:3211/
```

`GET /` → `HTTP/1.1 200`, request-middleware headers present, SSR
body contains the server function's message:

```text
x-request-id: 66ddc781-1dec-4fd4-b855-db5ee07538e0
x-response-time: 34ms
Hello from the server (TanStack Start server function)
```

`GET /api/health` →

```json
{"status":"ok","service":"katalyst-server-template","time":"2026-12-11T01:25:31.507Z"}
```

`GET /person` → the loader's valid submission is accepted by the
validated server function; the invalid one is rejected by the schema
before the handler runs, and the page renders the Valibot issues
(first issue: `min_length` on `name`, "Name is required", with its
path array). The string `NOT REJECTED` (the page's marker for a
validation bypass) is absent:

```text
Accepted: <!-- -->Ada Lovelace
Rejected: <!-- -->[\n  {\n    "kind": "validation",\n    "type": "min_length", …
grep -c "NOT REJECTED" → 0
```

## Deno (2.9.6, `deno run --allow-env --allow-read --allow-net --allow-sys --allow-ffi server.ts`, PORT=3212)

Identical outcomes — boot log line (`server env validated`, port
3212), `GET /` 200 with `x-request-id`, SSR server message present,
`/api/health` ok, `/person` accepts Ada Lovelace, rejects the
invalid submission with "Name is required" in the rendered issues,
`NOT REJECTED` count 0. The workspace packages
(`@swcstudio/validation`, `/env`, `@swcstudio/observability`)
resolve under Deno's Node compatibility from the app's
`node_modules`, exactly as they do under Node.

## Defect found and fixed at the root during productisation

`pnpm start` (Node strip-types) could not resolve the host's
extensionless relative imports (`./host`) on Node 24.18.0 — the
entry died with `ERR_MODULE_NOT_FOUND` before binding. The
host-process files now use explicit `.ts` extensions
(`allowImportingTsExtensions` added to the app tsconfig), which
both Node strip-types and Deno resolve. This is also why the
template's host files carry extensions while the bundled `src/`
files (bundler-resolved) do not.

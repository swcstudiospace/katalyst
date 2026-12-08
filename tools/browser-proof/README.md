# Browser proof harness (SPE-46318)

The first real-browser proof for Katalyst's Web Worker + WASM
multithreading backend. v0.1 (Phase 5) verified that backend at
kernel-layer and protocol depth in Node only and said so; this
harness closes the gap against the shipped artifact.

## What it proves

Serving the **production build** of `apps/example`, Chromium loads
`/multithreading` and the demo page's own rendered output is
asserted:

- the heavy `sort.asc` run reports `status: success` and
  **`backend: worker`** — the Web Worker + WASM backend really
  executed it (in Node/jsdom the same page honestly reports
  `fallback`, because jsdom has no workers);
- the light `map.square` run reports `status: success` (its backend
  is recorded, not asserted — auto-routing keeps light kernels on
  the cheapest correct path);
- a receipt (`artifacts/receipt.json`: backends, measured durations,
  result checksums, console errors) and a full-page screenshot are
  written on every run.

## Run it

```sh
# from the repo root — the example dist must be current
pnpm build
cd tools/browser-proof
pnpm install
pnpm install-browser   # one-time Chromium download
pnpm proof
```

Exit code 0 = the worker backend ran the demo's heavy kernel in a
real browser.

## Why it is not in CI (recorded choice)

The harness is deliberately standalone: it is not a pnpm workspace
member (note the local `pnpm-workspace.yaml`), not a turbo task and
not a CI job. It downloads a browser and the app under test loads
its Module Federation runtime from the unpkg CDN, so a CI run would
gate the pipeline on two external downloads. It runs on demand —
before releases and whenever the browser backend changes — and its
receipt is the evidence. Revisit if the CDN runtime is ever vendored.

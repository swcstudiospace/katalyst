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

## Marketing suite (v0.4 Phase 4, SPE-47637)

`pnpm proof:marketing` serves the **marketing app's** production
build (`apps/marketing/dist`, via the server's `APP_DIR`) and
asserts all five routes (one h1 each), the home stage's pooled
beats at the bench's marketing tier (4,000 cubes), the
pool-vs-fallback toggle, a click impulse, and zero console errors
— writing `artifacts/marketing-*.png` + `marketing-receipt.json`.

With `LIVE_URL=<deployment URL>` the same suite runs against a
live deployment instead of the local server (no webServer is
started); that is the Phase 4 live-verification run, and its
receipt records the live base URL.

## Docs suite (v0.4 Phase 5, SPE-47641/47642)

`LIVE_URL=http://127.0.0.1:4000 pnpm proof:docs` runs against
the **self-hosted GitBook docs service** (no webServer — the
service under test is the deployment in `infra/gitbook/`). It
asserts all 11 migrated pages (200, exactly one h1 with the
page's title, the sidebar listing all 11), highlighted code
blocks on the nine pages that carry examples, and zero console
errors — writing `artifacts/docs-home.png` +
`docs-receipt.json`.

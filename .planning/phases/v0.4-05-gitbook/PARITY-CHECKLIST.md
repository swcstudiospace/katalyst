# v0.4 Phase 5 — GitBook parity checklist (SPE-47642)

Hard exit gate for the Rspress → GitBook migration: every page
that existed in `apps/docs/docs/` must exist in the GitBook tree
(`docs/`) with content parity, checked page by page. Verified by
script (old sources read from `main`, where they still live until
this PR merges) — headings (H1–H3) and code blocks compared
exactly, internal links resolved, plus the second-pass checks
below. Result: **11/11 pages at 100%**.

| Route | Old source | New home | Headings | Code blocks | Words | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| / | `apps/docs/docs/index.md` | `docs/README.md` | ✓ (5) | ✓ (1 blocks) | 471 → 471 | — |
| /getting-started | `apps/docs/docs/getting-started.md` | `docs/getting-started.md` | ✓ (7) | ✓ (6 blocks) | 610 → 602 | intentional prose update (recorded) |
| /hooks | `apps/docs/docs/hooks.md` | `docs/hooks.md` | ✓ (5) | ✓ (7 blocks) | 878 → 878 | — |
| /multithreading | `apps/docs/docs/multithreading.md` | `docs/multithreading.md` | ✓ (7) | ✓ (4 blocks) | 871 → 871 | — |
| /pools | `apps/docs/docs/pools.md` | `docs/pools.md` | ✓ (5) | ✓ (4 blocks) | 578 → 578 | — |
| /showcase | `apps/docs/docs/showcase.md` | `docs/showcase.md` | ✓ (9) | ✓ (2 blocks) | 904 → 904 | — |
| /ecosystem | `apps/docs/docs/ecosystem.md` | `docs/ecosystem.md` | ✓ (6) | ✓ (0 blocks) | 536 → 536 | — |
| /hosting | `apps/docs/docs/hosting.md` | `docs/hosting.md` | ✓ (6) | ✓ (2 blocks) | 647 → 688 | intentional prose update (recorded) |
| /react-19 | `apps/docs/docs/react-19.md` | `docs/react-19.md` | ✓ (4) | ✓ (0 blocks) | 271 → 293 | intentional prose update (recorded) |
| /full-stack | `apps/docs/docs/full-stack.md` | `docs/full-stack.md` | ✓ (7) | ✓ (7 blocks) | 728 → 728 | — |
| /api | `apps/docs/docs/api.md` | `docs/api.md` | ✓ (11) | ✓ (6 blocks) | 1217 → 1217 | — |

## Intentional updates (the only content deltas)

Mechanical transforms applied to every page — frontmatter
normalized, internal links rewritten to the GitBook `./page.md`
convention — are not content changes. Beyond those, exactly
three pages carry deliberate prose updates, because the old text
described the Rspress site itself:

1. **getting-started.md** (−8 words): the React-everywhere
   sentence cited `apps/docs` "(Rspress v2 requires React >= 19)"
   as a React consumer; the docs site runs no React now, so the
   stale clause is dropped and the claim kept.
2. **react-19.md** (+22 words): the Rspress sentence is v0.3
   history and stays as history; one sentence added recording
   that the docs site has since moved to a GitBook tree.
3. **hosting.md** (+41 words, one heading): the "Vercel recipe"
   section used the docs site's own `apps/docs/dist` build as
   its example. Retitled "Static hosting recipe", reframed
   around a generic app build, with the docs site's actual
   arrangement (HonKit build of `docs/`, self-hosted on the
   VPS) stated. The example code block is byte-identical.

## Second pass (the exit-gate re-check)

- **Nav diff** — Rspress sidebar (from `main:apps/docs/
  rspress.config.ts`) vs `docs/SUMMARY.md`: **removed: none**;
  added: `/api` (the Kernel Reference existed as a route but
  was never in the Rspress nav; listing it is a deliberate
  discoverability fix, recorded here).
- **Example compile results** — `pnpm docs:check` against the
  migrated tree: **11 pages, 39 blocks, 35/35 verifiable
  verified, 0 failed** (identical totals to the Rspress tree —
  the verified-examples property is preserved, not just claimed).
- **Internal links** — 38 links in the new tree mechanically
  resolved: every target page exists, every anchor resolves to
  a heading in its target. The HonKit build additionally
  rewrote them to `.html` form with anchors intact (spot-check:
  `api.html` → `multithreading.html#backpressure-and-cancellation`,
  `#auto-routing-thresholds`).
- **Assets** — `apps/docs/docs/public/favicon.ico` → brand
  `favicon.ico` at the book root (the brand-derived file, same
  bytes the brand pipeline emits); `public/logo.png` →
  `docs/assets/logo.png`; `apps/docs/fonts/Anybody.ttf` →
  `docs/fonts/Anybody.ttf` (the brand layer's font); the
  Rspress `theme.css` is ported to `docs/styles/website.css`.

## Addendum — review round 1 fixes (PR #33)

- **F-1 (logo):** `docs/book.json` now sets
  `"logo": "assets/gitbook-logo.png"` and the brand-derived
  `gitbook-logo.png` is placed in the book at
  `docs/assets/gitbook-logo.png` (a copy of
  `packages/brand/gitbook-logo.png`, per the brand package's
  app-wiring pattern); the built + served pages reference it.
  The carried `docs/assets/logo.png` was byte-identical to
  `packages/brand/lockup-on-charcoal.png` (md5-verified) and
  unreferenced in both the old and new sites; it is removed
  from the book tree — the brand package remains its home.
- **F-2 (Dockerfile lockfile):** the image now installs
  HonKit from the committed pnpm lockfile
  (`pnpm install --frozen-lockfile --filter @swcstudio/docs`)
  instead of a global npm install. Rebuilt + redeployed;
  container healthy, logo serving, browser proof re-run green.

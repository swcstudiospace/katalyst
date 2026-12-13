# v0.4 Phase 5 — GitBook Migration & Brand (SPE-47618)

Status: **BUILT — PR open, NOT merged.** The brand kit, the
content migration at 100% parity, the Rspress retirement and
the self-hosted service are complete and verified on the
branch. The merge awaits the Code Review gate and Ove's
ruling; no exception is assumed.

## What shipped

- **SPE-47640 — Brand kit** (`0ee8b72`). `packages/brand/
  derive.py` now emits, from the one committed source: the
  GitHub **social preview** (`social-preview.png`, 1280×640 —
  mark + Anybody wordmark + tagline as a centred stack on
  charcoal), the **GitBook logo/favicon set** (`gitbook-logo.png`,
  the on-charcoal lockup at header height; the existing favicon
  set doubles as the book's), and the **README banner refreshed
  at 1280×400** (`docs/assets/banner.png`; README wiring
  unchanged). Text is fit by measurement (`_fit_font`): the
  Anybody variation the pipeline renders is ~1.8× wider than the
  default instance, so the first social-preview render overflowed
  its canvas — found on inspection, fixed by measuring, never
  assumed. Two finds recorded honestly:
  - The pipeline's variation call (`[700, 100]`) does not do
    what its comments claimed: Anybody's fvar axis order is
    **[Width 50–150, Weight 100–900]**, so the call clamps Width
    to its max and sets Weight 100 — the expanded-thin wordmark
    that is the shipped brand look across every existing asset.
    Comments corrected; **every previously derived asset
    re-derives byte-identical** (verified by re-running
    derive.py — the SPE-47640 acceptance check).
  - The social-preview **upload is a GitHub repo-settings owner
    step** (Settings → General → Social preview). No supported
    CLI/API route exists; the artefact is committed because the
    setting is not versioned. **Owner step outstanding.**
- **SPE-47642 — Content migration + parity** (`ea7b726`). The
  11 Rspress pages moved to the GitBook tree at `docs/`
  (`index.md` → `README.md`; `SUMMARY.md` carries the nav;
  `book.json` the book config; links rewritten to `./page.md`;
  frontmatter normalized; brand favicon/font/logo carried).
  **Parity checklist: 100%** — `.planning/phases/
  v0.4-05-gitbook/PARITY-CHECKLIST.md`: headings and code
  blocks compared exactly per page (script-verified against
  the old sources on main), 38 internal links resolved, nav
  diff = +`/api` only (the Kernel Reference was never in the
  Rspress nav), and exactly three recorded intentional prose
  updates where the old text described the Rspress site itself.
  `pnpm docs:check` against the new tree: **11 pages, 39
  blocks, 35/35 verifiable verified, 0 failed** — identical
  totals to the Rspress tree; the harness now takes its page
  list from `docs/SUMMARY.md`.
- **SPE-47643 — Rspress retirement** (`f61b412`). `apps/docs`
  deleted in full in the same PR as the parity sign-off;
  `@rspress/*` out of the lockfile (grep: 0) and out of
  `pnpm-workspace.yaml`. `docs/` is now the `@swcstudio/docs`
  workspace package (`honkit build . dist`), wired into the
  turbo pipeline. Reference sweep repointed: README,
  FULL-STACK-INVENTORY, `apps/marketing` (docs base URL +
  DocsPage copy + test expectations), `apps/reference`,
  `tools/docs-examples`. Remaining "Rspress"/"apps/docs"
  strings in live files are **historical records only** —
  the migration notes in migrated pages, the v0.1 decision-log
  row, the exit-ramp description, the website.css provenance
  header. No dependency, config, CI job or current-state copy
  references Rspress. (SPE-47643's verify line says "grep shows
  no Rspress references"; the honest reading is zero
  *operational* references — deleting the historical record of
  what the docs migrated from would falsify the log, so the
  survivors are itemised here instead.)
- **SPE-47641 — Self-hosted GitBook service** (`648cb81`).
  Engine verdict, named plainly: the service runs **HonKit
  8.1.0**, the maintained open-source fork of the GitBook
  toolchain. The modern GitBook™ Open renderer was evaluated
  first and rejected on its own README's evidence: it renders
  already-published GitBook **cloud** sites (`/url/<published
  site>`) and cannot ingest an in-repo markdown tree — using
  it would have meant SaaS content, contradicting the ruling.
  Full record in `docs/DECISIONS.md` (Phase 5 implementation
  record, incl. the unchanged exit ramp). Deployment:
  `infra/gitbook/` — multi-stage Dockerfile (book built at
  image time, non-book files stripped from the build copy,
  Caddy serving the static output with extensionless GitBook
  URLs), compose service **`katalyst-gitbook`** bound to
  **http://127.0.0.1:4000**, healthcheck + `unless-stopped`,
  `OPS.md` (update routine: pull + `docker compose up -d
  --build`; patching ownership: us, pins bumped deliberately).
  **Verified live on the VPS**: container healthy; all 11
  pages + favicon fetched over HTTP at extensionless URLs
  (200s), syntax highlighting present in the served HTML, 404
  behaves. CI never depends on the service.

## Theme note

The Rspress site was force-dark. The HonKit default theme is
light, and the brand layer (`docs/styles/website.css`) does
not force the old charcoal chrome onto it; the brand is
carried by the Anybody typeface, the mark-green links and the
brand favicon/logo assets. Recorded in DECISIONS.md so the
choice is visible, not silent.

## Verification (branch, pre-merge)

Sequential invocations (the repo's CI form), each exit code
captured separately:

- `pnpm install --frozen-lockfile`: **0**
- `turbo run build --force`: **0** (23 tasks, 0 cached)
- `turbo run lint --force`: **0** (22/22; one format fix to the
  edited DocsPage.tsx applied by the repo's own Biome first)
- `turbo run typecheck --force`: **0**
- `turbo run test`: **0** (45/45). Two environmental notes, both
  proven not-code: (a) a `--force` test run re-executes build
  dependencies concurrently and hits the documented
  pre-existing race — `packages/deploy`'s on-disk template
  test reads `apps/start-rsbuild/dist` while that build is
  mid-flight (the same trap Phase 4 recorded; with the build
  present the deploy tests pass 7/7, and the CI-form suite
  above is fully green); (b) package test scripts shell out to
  `deno`, which lives at `/root/.deno/bin` — off the SSH
  non-login PATH — so Deno-leg failures in early runs were
  `deno: not found`, resolved by putting the toolchain on PATH.
- `pnpm docs:check`: **0** — 11 pages, 39 blocks, 35/35.
- Scaffold proof (`create-katalyst test:scaffold`): **PASSED**,
  exit 0.
- Browser proof, docs suite vs the live service
  (`LIVE_URL=http://127.0.0.1:4000 pnpm proof:docs`):
  **1 passed, exit 0** — all 11 pages render in Chromium,
  highlighted code on the nine example pages, zero console
  errors; receipt at `tools/browser-proof/artifacts/
  docs-receipt.json`.
- Parity script: exit 0 (table in PARITY-CHECKLIST.md).
- `derive.py` re-run: all pre-existing assets byte-identical.

## Gate addendum — PR #33 review rounds

- **Round 1** (head `26fdba1`): reviewer **4/5**, driver
  **4/5** — two minors, both genuine, both fixed at root in
  `ee0398e`: **F-1** book.json set no logo and no brand logo
  asset was referenced (fix: `logo: assets/gitbook-logo.png`
  configured, the brand-derived asset placed in the book, the
  byte-duplicate `assets/logo.png` removed; verified in the
  built output and on the live service) and **F-2** the
  Dockerfile installed HonKit by global npm, bypassing the
  committed lockfile (fix: the image now installs the
  `@swcstudio/docs` filter with `--frozen-lockfile` and runs
  its build; service rebuilt + redeployed, browser proof
  re-run green).
- **Round 2** (head `ee0398e`): reviewer self-assessed
  **5/5** and raised **no new findings** ("listed no finding
  the fix loop could apply"). Driver-computed score stayed
  **4/5**: the findings ledger still carries F-1/F-2 as open
  at the round-1 head (`26fdba1`) — the stale-anchoring /
  round-disposition behaviour documented on PRs #31 and #32,
  so fixed findings are never marked addressed and the
  computed score cannot reach 5/5 on this PR. CI on
  `ee0398e`: **all green** (build 22 + 24, docs-examples,
  scaffold-proof, both guards).
- **Final gate state for Ove's ruling:** reviewer 5/5,
  driver 4/5 (two verifiably-fixed minors carried as open),
  CI green. Not merged; no exception assumed.

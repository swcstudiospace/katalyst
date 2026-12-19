# Katalyst Marketing — Design Audit & Redesign Spec

Programme: Katalyst marketing website (apps/marketing, `@swcstudio/marketing`).
Brief (Ove, 2026-12-17): the site should carry "essentially the same aesthetic as
spectrumwebco-marketing", with pages for different features explaining them, and a
GitBook documentation website associated with it.
Method: read-only audits of both repos on the VPS (2026-12-17), file-evidenced.
This document is the programme's spec: audit first, gap list second, build plan last.

---

## 1. The reference: what spectrumwebco-marketing's aesthetic actually is

Repo `/root/src/repos/spectrumwebco-marketing` (Next.js 16, hand-written CSS, no
Tailwind). **Framing correction: it is not a dark site.** The base is light — white
background, dark-violet ink — with a scroll-driven alternating light/dark "spine":
a sticky full-viewport 3D stage behind the copy flips between white and
`--night #12082b` as numbered chapters pass. Its transferable design language:

- **One typeface, everywhere.** Anybody (variable), including the "mono" token —
  labels/readouts are Anybody in uppercase with letter-spacing, not a mono face.
- **One hue family.** A violet ramp (`--violet-600 #7137ea` primary) + night/moon
  pair for dark beats; borders `--line #ebe5f7`; no second brand hue.
- **The spine as page grammar.** Sticky 3D stage + numbered chapters
  (`01 — Who we are` eyebrows are the signature device). Interior pages reuse
  `SpinePage / IntroChapter / Chapter` primitives; each page gets a different
  Three.js "rig" as its visual identity.
- **Rows, not card grids.** Feature/proof content is hairline rows: `.chapter__links`
  (index + label + right-aligned meta, padding-shift hover), `.feature-list`
  (diamond markers), `.tick-blocks` (CSS-counter numbered rows). Cards exist only
  for blog/product entries.
- **Motion idiom: scroll-scrubbed, never play-on-enter.** anime.js `onScroll({sync:
  0.45})`; split-word heading rises (600ms/word, 70ms stagger); reveal scrub with an
  opacity floor of 0.9; easings `out(3)/out(4)/inOut(3)`; CSS `--ease-out:
  cubic-bezier(0.2,0.8,0.2,1)`. Reduced motion is handled at four levels, including
  a 2.5s force-reveal fallback if JS motion never runs.
- **Fluid display type.** Hero `clamp(38px, 5.2vw, 82px)`, chapter titles
  `clamp(28px, 3.4vw, 50px)`, final CTA the largest type on the page (to 100px),
  all weight 700, tight negative letter-spacing.
- **Furniture.** Fixed 64px translucent-blur header (pill nav links, trailing CTA
  button, darkens over dark chapters); rich footer (brand block, newsletter,
  3 link columns, social tiles, mono base bar); floating chapter HUD pill; stage
  furniture (corner brackets, mono readout, vertical spec rail, floating labels);
  dot-grid stage backdrop; badges (pill, live-dot, dashed-soft variants);
  buttons are pills in the base layer, cut-corner plates under the `cyber.css`
  brand layer (sheen sweep + magnetic pull on hover).

## 2. The subject: apps/marketing today

EMP + Rspack, TanStack Router (code-based, all routes in `src/router.tsx`):
`/`, `/features`, `/showcase`, `/docs`, `/community`. Anybody self-hosted; brand
tokens charcoal `#1d1e22`, katalyst green `#10b050`, accent `#1cc05d` (same values
as `packages/ui/src/tokens.css`); body background a hard-coded gradient
`#020917 → #101725`. Home: Spotlight hero + Marquee + the `@swcstudio/scene`
stage (4,000 cubes, 340vh scroll pin, formation morphs, full HUD/telemetry,
5-rung degradation ladder) + Bento + benchmark stats + notify form + final CTA.
`/features`: one page, 3 groups × `.landing-card` grids from
`src/data/capabilities.ts` (22 entries), no code examples, no per-card links.
`/docs`: link cards to the **GitHub source tree** (`blob/main/docs/*.md`), not to
the hosted book. Only 3 of 13 `@swcstudio/ui` ports are used (Spotlight, Marquee,
Bento — Home only). Page motion in the app is CSS keyframes + an
IntersectionObserver reveal-once hook; the anime.js scrub helpers in
`@swcstudio/ui/lib/anime` (`reveal()`, `wordsRise()`) exist but are unused by the
app. Motion tokens: 160/320/750ms; `--ease-arrival/--ease-exit` exist in
`packages/ui/src/tokens.css` but were never copied into the app's `@theme`, and
the app does not import `tokens.css` (local copy — drift risk).

## 3. Working interpretation (recorded, falsifiable)

"Same aesthetic" is adopted as **same design language, Katalyst's own palette**:
spectrumwebco's page grammar (numbered chapters, sticky stage, hairline rows,
archetypes, scrubbed motion, header/footer furniture) rendered in Katalyst's
established brand — charcoal + emerald (`#10b050/#1cc05d`), Anybody, the green
catalyst mark. A literal port (light base, violet) is **not** adopted: it would
discard the brand identity Ove locked in v0.2 (green-on-charcoal logo, wordmark,
scene) and contradict the framework's own product surface. If Ove wants the
literal port, this spec's gap dispositions flip — the audit facts stand either way.

## 4. Match / diverge / missing

**Already matches (more than expected):** Anybody-everywhere incl. mono-labels;
one-hue accent system; sticky 3D stage with scroll-scrubbed formation morphs and
telemetry HUD (Katalyst's stage is *richer* than the reference's); eyebrow +
chapter section pattern on Home; duration scale in the same house range;
reduced-motion respect; content-visible-without-JS posture; a docs/book asset
that already exists (HonKit, 11 pages, parity-verified).

**Diverges:** feature presentation (card grids vs hairline rows; one /features
page vs per-area pages); motion mechanism on pages (reveal-once IO vs scrubbed
anime idiom — the in-house scrub helpers sit unused); display type (fixed rems
vs fluid clamps); header (static inline nav vs fixed blur bar with pill links +
CTA); buttons (plain plates, no hover language vs lift/arrow/sheen/magnet);
chapter eyebrows unnumbered; section surfaces uniform vs tone alternation.

**Missing:** a real docs destination (the book is loopback-only on the VPS;
the site links to GitHub source instead); per-feature pages + code examples;
footer depth (columns, socials, base bar); badge/proof chips; stage furniture
(corner brackets, spec rail, dot-grid backdrop); the two easing tokens.

## 5. Gap list — dispositions (this is the build spec)

- **G1 Numbered eyebrows.** Every chapter/feature section gets `NN — Label`
  eyebrows, spectrum's signature. Adopt.
- **G2 Feature pages + hairline index.** `/features` becomes an index of
  per-area pages using hairline link rows (index + name + right-aligned proof
  meta, padding-shift hover) instead of the card grid. Adopt (Wave 2).
- **G3 Header.** Fixed translucent-blur bar (charcoal-tinted), pill nav links
  with active pill, trailing CTA (Docs). Adapt to Katalyst palette.
- **G4 Footer.** Full footer: brand block, link columns (Product / Docs /
  Community), social tiles (GitHub + studio), mono base bar. Adopt.
- **G5 Buttons.** Adopt the hover language (lift −1px, arrow +3px, sheen on
  primary) and magnetic pull via the existing `follow()` helper where cheap.
  Cut-corner cyber plates: **not adopted** — a Spectrum-brand skin; Katalyst
  keeps its 0.5rem radius. Recorded as a deliberate divergence.
- **G6 Scrubbed page motion.** Use `@swcstudio/ui/lib/anime` `reveal()` /
  `wordsRise()` for chapter headings + section reveals on redesigned pages,
  replacing reveal-once; keep the no-JS-visible guarantee and the reduced-motion
  behaviour (the ui package already branches on it). Adopt.
- **G7 Tone alternation, dark-on-dark.** Feature pages alternate plain chapters
  with charcoal-band chapters (`#1d1e22` surface, emerald hairlines) — the
  spine's alternation device translated into Katalyst's dark register. Adapt.
- **G8 Fluid display type.** Hero/chapter/final-CTA sizes become clamps in
  spectrum's ranges; final CTA carries the largest type on the page. Adopt.
- **G9 Proof badges.** Capability evidence renders as badge chips (live-dot
  variant for test counts / bench figures) instead of "Proof: …" prose. Adopt.
- **G10 Stage furniture.** Corner brackets + vertical spec rail + dot-grid
  backdrop (emerald-tinted radial dots) around the Home stage frame. Adopt
  (CSS-only; the scene component itself is untouched).
- **G11 Token drift.** Marketing imports `@swcstudio/ui/tokens.css` (single
  source) or the `@theme` is synced incl. `--ease-arrival/--ease-exit`. Adopt
  the sync; importing is preferred if the EMP/PostCSS pipeline accepts it —
  decide at build time with a compile receipt.
- **G12 Docs destination.** Wave 3: the book deploys as `katalyst-docs` on
  Vercel; `/docs` becomes an overview page routing readers to it (decision +
  rationale in §7). Adopt.
- **G13 Scanline overlay.** Spectrum's CRT scanline layer is a Spectrum-brand
  device (cyber.css); **not adopted**. The dot-grid (G10) carries the texture.
- **G14 Content centralisation.** Spectrum keeps all copy in one content file;
  Katalyst keeps copy in page components + `src/data/*`. Noted, no action —
  the feature data already lives in `capabilities.ts`, which stays the single
  source for capability claims (claims-guard tests pin it).

## 6. Feature pages — grouping of the 22 capabilities

`/features` becomes the index; six per-area pages beneath it. Every capability
in `src/data/capabilities.ts` appears on exactly one page (the data file itself
is unchanged — the claims-guard tests pin its contents).

| Route | Area | Capabilities (from capabilities.ts) | Docs sources for examples |
|---|---|---|---|
| `/features/multithreading` | Multithreading Pools | Multithreaded compute | docs/multithreading.md, docs/pools.md, docs/hooks.md, docs/api.md |
| `/features/full-stack` | Full-Stack Adapters | Auth & sessions, Database & migrations, File storage, Transactional email, Background jobs, Caching, Internationalisation, Reference app | docs/full-stack.md |
| `/features/data-interface` | Data & Interface (TanStack layer) | Data fetching, Routing, Tables & virtualised lists, Forms | docs/ecosystem.md, docs/getting-started.md |
| `/features/scene-motion` | Scene & Motion | Motion (Anime.js) — plus the `@swcstudio/scene` story (docs/showcase.md, bench numbers in `src/data/numbers.ts`) | docs/showcase.md |
| `/features/server-deploy` | Server & Deploy | Server template, Deployment targets | docs/hosting.md |
| `/features/validation-dx` | Validation & DX | Validation, SEO & meta, Env configuration, Observability, Scaffolding, AI features | docs/getting-started.md, docs/react-19.md |

Page anatomy (spectrum archetypes, Katalyst palette): numbered-eyebrow hero →
"what it is" chapter → capability hairline rows (name, surface, blurb, proof
badge) → worked example chapter (code blocks, §6.1) → live-proof chapter where
one exists (scene/showcase/numbers) → next-area link row → final CTA pattern
shared with Home.

### 6.1 Example policy (no invented APIs)

Code examples are copied **verbatim** from fenced blocks in `docs/*.md` whose
status is `verified` in `docs/docs-manifest.json` (the manifest carries metadata
only; the code text lives in the docs pages). Each embedded example records its
source (docs page + block index) in a data module (`src/data/examples.ts`), and
a marketing test asserts each embedded snippet matches the corresponding fenced
block in the docs source — the same cross-repo guard style as
`tests/capabilities.test.ts` / `tests/numbers.test.ts`. An area with no verified
block ships without a code example rather than an invented one.

### 6.2 Plumbing notes

- Routes are code-based in `src/router.tsx` — six new `createRoute` entries.
- `apps/marketing/vercel.json` SPA rewrites enumerate routes explicitly
  (`features|showcase|docs|community`); the new `/features/<slug>` routes must
  be added or direct loads 404. Validate the rewrite shape at deploy time.
- Existing tests that pin the old pages must move to the new truth:
  `tests/pages.test.tsx` asserts FeaturesPage strings (the index still renders
  all 22 names/surfaces, so assertions re-target the index) and DocsPage
  GitHub-blob links (Wave 3 changes the destination — assertions re-target
  the docs-site URL).

## 7. GitBook association — decisions

- **Deploy**: the HonKit build of `docs/` (unchanged pipeline; `docs:check`
  stays green) deploys as its own Vercel project **`katalyst-docs`** under
  team `spectrumwebco1`, production. The VPS loopback container
  (`infra/gitbook`, 127.0.0.1:4000) stays as the local preview path — not
  re-architected.
- **Marketing → docs**: nav "Docs" and the footer Docs column point at the
  docs production URL. The in-app `/docs` route becomes an **overview page**
  (not a bare redirect): it presents the book's 11 pages as numbered chapter
  cards in the site's own aesthetic, each linking to the corresponding page
  on the docs site. Rationale: a hard redirect would strand the nav's
  active-state pattern and waste the one page that can sell the book's
  structure; an overview keeps one canonical docs home while giving the
  marketing site a real Docs landing. Recorded as the programme's choice.
- **Docs → marketing**: `docs/SUMMARY.md` gains an external-link entry
  ("Katalyst Website" → marketing production URL — HonKit renders external
  SUMMARY entries as sidebar links), and `docs/README.md` gains a link line
  under the intro. `docs/book.json` already carries the Katalyst title, logo
  (`assets/gitbook-logo.png`) and `styles/website.css`; the website stylesheet
  is checked for brand alignment (charcoal/emerald) as part of the wave.
- `src/lib/site.ts` gains `DOCS_SITE_URL`; `DOCS_SOURCE_BASE_URL` (GitHub
  blob) is retired from the Docs page.

## 8. Verification & deploy plan

- Battery: `turbo build lint typecheck test` filtered to `@swcstudio/marketing`
  + root `docs:check`, separate sequential invocations, exit codes recorded.
- Browser proof: the repo's Playwright posture against a local production
  build — all routes render, the Home scene engages the worker pool, zero
  console errors; screenshots to the programme record.
- Deploy: redesign → `katalyst-marketing` production; book → `katalyst-docs`
  production; live-verify both (routes 200, headers, docs pages render,
  cross-links resolve both ways).
- Merge gate: changes land via PR with green CI. The Muse Review workflow
  is disabled estate-wide; if no verdict can be produced, that is reported
  to the main seat rather than merged around silently.

---

*Audit sources: spectrumwebco-marketing design-system audit + apps/marketing
inventory audit, both 2026-12-17, on file with the programme record. All token
values, counts and file paths above trace to those reports.*


---

## Owner ruling — palette interpretation (Ove, 2026-12-17 16:04 AEDT)

"Same aesthetic as spectrumwebco-marketing" means the same **design language** — numbered chapters, hairline rows, scroll-scrubbed anime motion, fixed blur-bar header/footer furniture, the alternating section spine — rendered in **Katalyst's own charcoal + emerald palette** with Anybody type. It is NOT a literal port of spectrumwebco's light base and violet; the v0.2 brand stands. All gap dispositions in this audit are to be executed on this basis when Wave 2 resumes (post Realm provisioning + binding pre-flight PASS).

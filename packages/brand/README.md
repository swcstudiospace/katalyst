# Katalyst brand assets

The canonical home of the Katalyst logo and brand tokens
(SPE-46319). Everything here derives from one source file; do not
hand-edit the derived PNGs — re-run the derivation instead.

## Source of truth

`katalyst-logo-source.webp` — AI-generated artwork (v0.2 HITL
decision: AI-generated logo): a green rotor-blade ring around a K
on a charcoal rounded square, 1600×1600 on a white canvas.

## Brand tokens

Sampled from the artwork:

| Token        | Value     | Notes                                     |
| ------------ | --------- | ----------------------------------------- |
| charcoal     | `#1d1e22` | artwork background / surface              |
| green        | `#10b050` | primary mark green                        |
| green accent | `#1cc05d` | mark highlight                            |
| display font | Anybody   | see `tools/` (OFL) and the app font layer |

## Derived assets

Produced by `derive.py` (Python + Pillow, deterministic):

| File                               | Use                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| `mark-master.png`                  | full-resolution square mark                                                      |
| `icon-512.png`, `icon-192.png`     | app / PWA icons                                                                  |
| `apple-touch-icon.png`             | 180×180 Apple touch icon                                                         |
| `favicon-32.png`, `favicon-16.png` | PNG favicons                                                                     |
| `favicon.ico`                      | 16/32/48 multi-size favicon                                                      |
| `lockup-light.png`                 | mark + Anybody wordmark, charcoal text, transparent — light backgrounds / README |
| `lockup-dark.png`                  | mark + Anybody wordmark, white text, transparent — dark backgrounds / README     |
| `lockup-on-charcoal.png`           | lockup on the charcoal brand surface                                             |
| `social-preview.png`               | GitHub social preview, 1280×640 (v0.4 Phase 5, SPE-47640) — upload is a repo-settings owner step; the artefact is committed because the setting is not versioned |
| `gitbook-logo.png`                 | GitBook header logo: on-charcoal lockup at header height (SPE-47640); the favicon set above is the GitBook favicon set |
| `../../docs/assets/banner.png`     | README banner, 1280×400, emitted into `docs/assets/` by `derive.py`               |

Derivation: crop the white canvas, flood-fill the corner
triangles outside the rounded square with the charcoal (the
mark's interior is the same charcoal, so square assets are
seamless), pad to a square, Lanczos-resize. Lockup wordmarks are
set in Anybody at wght 700 / wdth 100 from `tools/Anybody.ttf`
(variable font, SIL OFL 1.1 — `tools/OFL.txt`).

## App wiring

`apps/example` (and the create-katalyst template, byte-identical)
consumes copies: `public/icons/*.png` are served under `/icons/`
and linked from the EMP `html` config, which also sets
`html.favicon` to `src/assets/brand/favicon.ico` (EMP emits it as
`/favicon.ico` — do not also put a favicon in `public/`; the two
emissions collide) and the page title. The header lockup imports
`src/assets/brand/mark-192.png`. Re-copy from here when the
assets change.

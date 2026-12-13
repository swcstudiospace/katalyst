# Template provenance (SPE-46123)

The scaffold template is **dogfooded**: it is this repository's own
proven configuration, distilled — not a hand-written approximation.

## Sources

| Template tree | Copied from | Notes |
| --- | --- | --- |
| `template/app/` | `apps/example/` (every git-tracked file) | The Phase 1–5 example app: EMP config, tsconfig, `deno.json` tasks, Rstest config, all sources, showcase components, tests and the Anybody font. |
| `template/root/` | Repo root `package.json`, `turbo.json`, `biome.json`, `pnpm-workspace.yaml`, `.gitignore` | The monorepo wiring. The `minimumReleaseAgeExclude` entry was dropped from the workspace file: it names `@napi-rs/cli`, a framework-repo build tool the scaffold does not use. |

## Distillation edits (the only differences from the sources)

1. `template/app/package.json` — `name` is the `__KATALYST_NAME__`
   placeholder, and `@swcstudio/ai` + `@swcstudio/multithreading`
   are declared alongside `@swcstudio/core` + `@swcstudio/react`
   (the example reaches multithreading transitively through the
   react package; a scaffold declares the full framework surface).
   Framework specs are written `workspace:*` here — the canonical
   form; the generator rewrites them per scaffold mode
   (SPE-46124).
2. `template/app/src/pages/HomePage.tsx` — the `<h1>` is the
   `__KATALYST_NAME__` placeholder.
3. `template/app/src/pages/AboutPage.tsx` — one sentence now
   points at "the Katalyst framework repository's decision log",
   since a scaffolded project does not contain `docs/DECISIONS.md`.

`__KATALYST_NAME__` is the only placeholder, and it is substituted
only in text files. Binary assets (the Anybody variable `.woff2` font
and the brand PNG/ICO assets) are copied byte-identical — verified by checksum against
`apps/example` at authoring time.

## Pinned versions

Every dependency in `template/app/package.json` is the exact
version the framework lockfile resolved (EMP 4.0.1 line,
TanStack pins, React 19.3.1, Biome 2.6.10,
house lines `three` 0.186.1 + `animejs` 4.5.0 + `@types/three`
0.186.0 — see
`.planning/STATE.md`, "Pinned versions"). No version in the
template was invented; if the framework bumps a pin, the template
is re-distilled from `apps/example`.

## v0.3 re-distillation (2026-12-10)

- React line moved 18.2.0 → **19.3.1** (`@types/react` ^19.3.3,
  `@types/react-dom` ^19.3.0), matching `apps/example` and the
  framework peers.
- `src/engine/scene.ts` re-distilled byte-identical from
  `apps/example`: the spectrum engine rig (chassis, pistons, glass
  core + crystal, rotors, crown, cartridge bays, swarm) in Katalyst
  green-on-charcoal ink. The template copy also gains the
  **fixed-DPR rule** (`min(devicePixelRatio, 2)`, re-applied on
  density change) — its previous adaptive frame-time DPR adapter
  violated the 2026-10-12 site rule and is deleted, not kept as an
  exception.

## v0.4 Phase 3 re-distillation (2026-12-11)

- The default page is rebuilt on `@swcstudio/scene`: `src/pages/HomePage.tsx`
  and `src/App.css` re-distilled from `apps/example` (wordmark placeholder
  applied as usual). The scene package joins the template's declared
  framework surface in `template/app/package.json` and the CLI's
  `FRAMEWORK_PACKAGES` list, so scaffolds pack it like every other
  framework package.
- `src/engine/Engine.tsx` and `src/engine/scene.ts` are **deleted**: the
  v0.2 landing Engine was superseded by `@swcstudio/scene` (its rig moved
  into the package; the particle scheduler was replaced by the pooled
  cube field). `src/engine/particleField.ts` is re-distilled in its
  reduced form — the ENGINE-BENCH design-point field the SAB probe steps.

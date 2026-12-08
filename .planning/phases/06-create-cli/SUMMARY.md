# Phase 6 — create-katalyst CLI: SUMMARY

Status: **COMPLETE** on branch `phase-6-create-cli` (Linear SPE-46121),
branched from `phase-5-ts-surface` tip `f5d53e2`. Not merged — no
GitHub remote exists yet (the GitHub-home decision is still Ove's).
Commits: `518a4a4` (SPE-46122), `a357fbd` (SPE-46123), `53487ab`
(SPE-46124), `23c0d7b` (SPE-46125), `8fa24d9` (verification fix).

## What shipped

`@swcstudio/create-katalyst` — the framework's scaffolding command,
`create-katalyst <name> [--dir <path>] [--pm pnpm]
[--framework-path <path>] [--git] [--no-install]`, built with the
repo's Rslib pattern (the bin is `dist/cli.js`; the Rslib banner
supplies its shebang). It works fully from the local repo; nothing
requires the framework packages to be published.

- **CLI bin + validation (SPE-46122)** — the name is validated as
  an npm package name (scoped names supported; uppercase, spaces,
  separators, `..` segments and reserved names rejected with
  one-line explanations), the target must be absent or an empty
  directory (existing files are **never** overwritten), and every
  emitted file passes an inside-the-target write guard. Fully
  non-interactive: every input has a flag, and the only prompt
  (a missing name) appears solely on a TTY — the opposite of the
  create-emp crash recorded in Phase 1 research. Bad input exits
  2, scaffold-step failures exit 1, `--help` exits 0.
- **Dogfooded template (SPE-46123)** — `template/app/` is every
  git-tracked file of `apps/example`, and `template/root/` is the
  repo root's wiring (`package.json`, `turbo.json`, `biome.json`,
  `pnpm-workspace.yaml`, `.gitignore`). Exactly three distillation
  edits (name placeholder in the app manifest + home-page `<h1>`,
  one AboutPage sentence, `@swcstudio/ai` + `multithreading`
  declared alongside `core` + `react`) — all recorded in
  `template/PROVENANCE.md`. Every version is the lockfile's exact
  pin. The six Geist fonts are byte-identical copies (md5-verified
  at authoring time); the only placeholder is `__KATALYST_NAME__`,
  substituted in text files only.
- **Scaffold wiring (SPE-46124)** — two modes, decided by where
  the target sits. _Workspace_: target at `<framework>/apps/<name>`
  (or `packages/<name>`), only the app tree is written, framework
  deps stay `workspace:*`, install runs at the framework root; an
  in-repo target outside those globs is refused with a corrective
  message. _External_ (the Phase 7 Portfolio shape): a
  self-contained mini-monorepo — root wiring + app under `apps/` —
  whose framework deps resolve from the local framework checkout
  (mechanism below). The generated app is the distilled example:
  EMP shell, TanStack showcase, and the `/multithreading`
  useKatalyst demo. Post-scaffold steps are automated: `pnpm
  install` (framework root in workspace mode, the new project
  root in external mode) and opt-in `git init` (`--git`, default
  off, refused for workspace scaffolds). `package.json` files are
  generated as parsed JSON — never string-substituted.
- **Scaffold proof (SPE-46125)** — `pnpm test:scaffold` in the
  package (and a `scaffold-proof` job in `.github/workflows/ci.yml`,
  which activates with a remote) scaffolds a throwaway app into a
  temp dir **outside** the repo, lets the CLI run its own install,
  then runs the generated project's build/lint/typecheck/test,
  asserting exit 0 at every step with no hand-edits. The temp dir
  is deleted afterwards; the scaffold is never committed.

## The external-resolution question, judged by the proof

How a sibling project consumes unpublished framework packages took
three attempts; the proof, not preference, decided (full record in
`docs/DECISIONS.md`, Phase 6 section):

1. **`link:`** — installs and builds, but the linked packages'
   peers resolve inside the framework checkout: the scaffold's
   tests loaded **two copies of React** and every hook call failed
   with a null dispatcher (the Phase 5 duplicate-React defect, one
   level up).
2. **`portal:`** — not recognised as a dependency spec by this
   pnpm (11.8.0) at all: probed in isolation, it is treated as a
   literal directory name. Relative `link:`/`portal:` specs are
   additionally mangled in a workspace (relativised against the
   workspace root in the lockfile, written verbatim as the symlink
   target) → broken symlinks, Rspack unable to resolve anything.
3. **`file:` (winner)** — pnpm packs each framework package as a
   real package into the consumer's store, so dependencies and
   peers resolve in the consumer's graph: one React, and exactly
   the shape registry consumption will have after publishing.

Supporting changes the winner required: `files` whitelists on the
four framework packages (multithreading's names `dist`,
`index.cjs`, `index.d.ts`, `wasm`, `*.node` — its `.gitignore`
would otherwise strip them from the pack); framework packages
depend on each other with plain version specs, not `workspace:*`
(unresolvable outside a workspace), with `linkWorkspacePackages:
true` in the framework's `pnpm-workspace.yaml` keeping its own
installs linked; and the scaffold's generated `pnpm-workspace.yaml`
carries overrides pinning all four packages to the same `file:`
paths (pnpm 11 reads overrides there, not from the legacy
package.json `pnpm` field), so cross-dependencies land on the same
packed copies instead of the registry. Specs are absolute paths —
the generated README tells the owner to update them if either
checkout moves.

## Verification receipts (branch tip)

- Package: `build` / `typecheck` / `lint` exit 0; Rstest **60
  tests** (args 11, validate 33, plan 12, scaffold 4) — including
  link-target resolution against the real framework packages,
  byte-identical font copies, non-empty-target refusal, and the
  workspace `--git` refusal writing nothing.
- Scaffold proof (`pnpm test:scaffold`), all exit 0:
  precondition framework build → CLI scaffold incl. its own
  `pnpm install` → scaffolded project `build` / `lint` /
  `typecheck` / `test` (6 tests incl. the multithreading demo) →
  temp dir removed. The proof failed twice on the way (two
  Reacts under `link:`; unresolvable packages under `portal:`)
  before passing under `file:` — those runs are the evidence
  behind the DECISIONS entry.
- Repo-wide: `pnpm install` exit 0; `turbo build lint typecheck
  test --force` **31/31 tasks** exit 0 (27 prior + create-katalyst's
  4); root `biome check` exit 0 (3 warnings / 1 info, the
  pre-existing baseline); Vite package presence **0** (lockfile +
  store); `apps/example` `deno task build` exit 0. The 31/31 run
  predates only the `8fa24d9` tidy (an unused-parameter removal in
  `plan.ts` + DECISIONS table formatting), which was re-verified
  at package level (build/typecheck/test/lint + root biome check).
- Cross-cutting fix landed with the phase: the root `biome.json`
  excludes `packages/create-katalyst/template` — the template
  carries a scaffold's root `biome.json`, which Biome reads as a
  nested root configuration when scanning the framework repo. The
  template's app files stay linted in their canonical home
  (`apps/example`) and in every scaffold (the proof lints its own
  generated copy).

## Notes for Phase 7

- Scaffold the Portfolio as an external project:
  `create-katalyst <name> --dir <sibling-path>` (framework path
  defaults to this repo). Build the framework first (`pnpm build`
  at the repo root) so the `file:` packs contain current `dist`
  output; if the framework's dists change afterwards, a reinstall
  in the Portfolio re-packs them.
- The scaffolded project's own pipeline is its acceptance test —
  the proof script's step list is the checklist.

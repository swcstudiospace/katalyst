# @swcstudio/create-katalyst

Scaffold a new Katalyst project:

```sh
create-katalyst <name> [--dir <path>] [--pm pnpm] \
  [--framework-path <path>] [--git] [--no-install]
```

The CLI is fully non-interactive — every input has a flag, and the
only prompt (for a missing project name) appears solely on a
terminal. Project names are validated as npm package names, the
target directory must be new or empty (existing files are never
overwritten), and every written file is checked to land inside
the target directory.

The scaffold template in `template/` is dogfooded from this repo:
it is `apps/example` distilled, with every dependency pinned to
the exact versions the framework lockfile resolved. How a
scaffold resolves its `@swcstudio/*` dependencies — inside the
monorepo vs. as a sibling project — is recorded in
`docs/DECISIONS.md` (Phase 6 entry).

`pnpm test:scaffold` is the executable scaffold proof: it creates
a throwaway app in a temp dir, installs it and runs its full
pipeline (build, lint, typecheck, test) with no hand-edits, then
deletes it.

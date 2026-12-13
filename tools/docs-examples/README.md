# Docs example verification

Home of the extracted-example typecheck driven by
`scripts/check-docs-examples.ts` (run as `pnpm docs:check` from the
repo root, after `pnpm build`).

The script extracts every fenced code block from the GitBook
content tree (`docs/*.md`, the pages listed in `docs/SUMMARY.md`);
ts/tsx blocks land in `extracted/` (generated, git-ignored) and
are typechecked against the built package types using this
directory's `tsconfig.json` path mappings. The run also
regenerates the docs content manifest
(`docs/docs-manifest.json` + `docs/DOCS-MANIFEST.md`).

Docs examples must be self-contained modules — imports included.
A continuation fragment that only compiles mid-page is a docs
defect: fix the example, not the checker.

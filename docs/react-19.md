---
title: React 19 Migration
description: What changed when the framework moved from React 18.2 to React 19.3, and what did not.
---

# React 19 Migration

Katalyst v0.3 runs **React 19.3.1** everywhere (apps and packages);
`@types/react` is `^19.3.3` and `@types/react-dom` is `^19.3.0`.
v0.1–v0.2 pinned React 18.2.0 because the whole repo had been
scaffolded on that line.

## What did not change

- `useKatalyst` and `useKatalystQuery` already targeted the
  Suspense contract common to React 18 and 19 (throw-promise over a
  cached promise). The v0.1 decision to avoid React-19-only APIs
  (`use()`) is what made this bump mechanical.
- Pool registry, kernel registry, routing thresholds and all
  multithreading backends are unchanged.
- The docs site's React isolation workaround is deleted: Rspress
  v2 needs React >= 19, and the framework now satisfies that
  directly. (The docs site has since moved to a GitBook content
  tree — v0.4 Phase 5 — and runs no React at all.)

## What to check in your app

1. **One React per workspace.** Pin `react`/`react-dom` exactly
   (the framework pins `19.3.1`). A drifted second copy breaks
   hooks with a null dispatcher — this bit the scaffold in v0.1.
2. **EMP framework adapter.** `apps/example/emp-config.ts` bundles
   React per-entry in v0.3 (no external `frameworkLib`): the old
   `@empjs/libs-18` CDN UMD adapter externalised React 18 and
   would have left two Reacts in the page. When upgrading an EMP
   app to React 19, either bundle React the same way or confirm
   a matching external adapter build — never mix lines.
3. **`@testing-library/react` 16.x** is the React 19-compatible
   line and is what the framework tests run against.

## Peer ranges

`@swcstudio/react` and `@swcstudio/ui` now declare
`react: ^19.3.1` as a peer dependency. Apps still on React 18
should upgrade the peer set together rather than forcing the
package onto 18.

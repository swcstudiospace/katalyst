#!/usr/bin/env bash
# Vercel `buildCommand` for apps/marketing.
#
# Vercel's Turborepo auto-detection would run `turbo run build`, which pulls in
# `@swcstudio/multithreading#build` -> `build:native` (a napi addon for Node).
# The marketing site is a browser bundle: it needs only the WASM kernels and
# the TypeScript build of multithreading, never the native addon. Build exactly
# that, then the other workspace dependencies, then the site.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../.."
export PATH="$HOME/.cargo/bin:$PATH"

pnpm --filter @swcstudio/multithreading run build:web
pnpm --filter '@swcstudio/marketing^...' --filter '!@swcstudio/multithreading' run --if-present build
pnpm --filter @swcstudio/marketing run build

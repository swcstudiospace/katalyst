#!/usr/bin/env bash
# Vercel `installCommand` for projects that bundle the multithreading WASM
# kernels (apps/marketing): toolchain first, then the frozen workspace install.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$here/bootstrap-rust.sh"
cd "$here/../.."
pnpm install --frozen-lockfile

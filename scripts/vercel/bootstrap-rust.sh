#!/usr/bin/env bash
# Provision the Rust/WASM toolchain on a Vercel build image (SPE-51279).
#
# The Vercel image ships `rustup` with no default toolchain and no
# wasm-bindgen CLI, but `@swcstudio/multithreading` compiles its WASM
# kernels (cargo -> wasm32-unknown-unknown -> wasm-bindgen) as part of
# building anything that renders the scene. This script is idempotent and
# mirrors the CI toolchain (.github/workflows/ci.yml): stable Rust +
# wasm32 target + wasm-bindgen-cli 0.2.125 (must equal the `=0.2.125` pin in
# packages/multithreading/crates/wasm/Cargo.toml).
set -euo pipefail

WASM_BINDGEN_VERSION="0.2.125"
WASM_BINDGEN_SHA256="21d81ef7414a0a585861a60ea4ae2b7970eccaed09d4a4e05f8bc4b159827dea"
WASM_BINDGEN_TARGET="wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl"
WASM_BINDGEN_URL="https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${WASM_BINDGEN_VERSION}/${WASM_BINDGEN_TARGET}.tar.gz"

export PATH="$HOME/.cargo/bin:$PATH"

if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
    | sh -s -- -y --profile minimal --default-toolchain none
  export PATH="$HOME/.cargo/bin:$PATH"
fi

rustup toolchain install stable --profile minimal --target wasm32-unknown-unknown
rustup default stable

if ! wasm-bindgen --version 2>/dev/null | grep -qx "wasm-bindgen ${WASM_BINDGEN_VERSION}"; then
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 -o "$tmp/wasm-bindgen.tar.gz" "$WASM_BINDGEN_URL"
  echo "${WASM_BINDGEN_SHA256}  $tmp/wasm-bindgen.tar.gz" | sha256sum -c -
  tar -xzf "$tmp/wasm-bindgen.tar.gz" -C "$tmp"
  mkdir -p "$HOME/.cargo/bin"
  install -m 0755 "$tmp/${WASM_BINDGEN_TARGET}/wasm-bindgen" "$HOME/.cargo/bin/wasm-bindgen"
fi

rustc --version
wasm-bindgen --version

#!/usr/bin/env bash
# Single-motion-engine guard (v0.2 Phase 4, SPE-46336): Anime.js is the
# only animation engine. Fails if framer-motion (or its renamed `motion`
# / `motion-dom` packages) appears in tracked sources or the lockfile.
# Copy-in ports must be ported, never depended on.
set -euo pipefail
violations=$(git ls-files | grep -E '\.(ts|tsx|js|mjs|cjs|css)$' | xargs grep -lE "from ['\"]((framer-)?motion|motion-dom)['\"]|require\(['\"]((framer-)?motion|motion-dom)['\"]\)" 2>/dev/null || true)
lockfile=$(grep -E '(^|["/ ])(framer-motion|motion|motion-dom)@' pnpm-lock.yaml 2>/dev/null || true)
if [ -n "$violations" ] || [ -n "$lockfile" ]; then
  echo "framer-motion/motion detected:"
  [ -n "$violations" ] && printf '%s\n' "$violations"
  [ -n "$lockfile" ] && echo "pnpm-lock.yaml carries a motion entry"
  exit 1
fi
echo "motion-engine guard: clean (Anime.js only)"

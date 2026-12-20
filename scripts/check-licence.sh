#!/bin/sh
# Licence guard (SOTA F2): the repo carries a LICENSE file, and every
# publishable package (publishConfig set, not private) declares a licence
# and a repository.
set -eu
cd "$(dirname "$0")/.."

[ -s LICENSE ] || { echo "missing LICENSE at the repo root" >&2; exit 1; }

status=0
for manifest in packages/*/package.json; do
  node --input-type=module -e '
    import { readFileSync } from "node:fs"
    const pkg = JSON.parse(readFileSync(process.argv[1], "utf8"))
    if (pkg.private || !pkg.publishConfig) process.exit(0)
    const missing = ["license", "repository"].filter((k) => !pkg[k])
    if (missing.length) {
      console.error(`${process.argv[1]}: missing ${missing.join(", ")}`)
      process.exit(1)
    }
  ' "$manifest" || status=1
done
exit "$status"

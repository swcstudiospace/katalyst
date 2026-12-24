# @swcstudio/deploy

Deployment targets as code (SPE-47632): a registry of target
specs, each generating its files for an app and stating the
build-output contract the app must satisfy.

```ts
import { generateDeployFiles, verifyBuildOutputOnDisk } from '@swcstudio/deploy'

const files = generateDeployFiles('vercel', {
  name: 'start-rsbuild',
  packageName: '@swcstudio/start-rsbuild',
  dir: 'apps/start-rsbuild',
})
// { 'apps/start-rsbuild/vercel.json': '{ ... }' }

verifyBuildOutputOnDisk('node', 'apps/start-rsbuild')
// { target: 'node', ok: true, missing: [] }
```

## Targets

| Target   | Generates                                                      | Requires                              |
| -------- | -------------------------------------------------------------- | ------------------------------------- |
| `node`   | `Dockerfile` (node:24, pnpm, the custom host) and ignore file  | `dist/server/index.js`, `dist/client` |
| `deno`   | `deno.json` tasks, `Dockerfile.deno` and ignore file           | `dist/server/index.js`, `dist/client` |
| `vercel` | `vercel.json` (install/build/output wired to the app)          | `dist/server/index.js`, `dist/client` |
| `static` | `Dockerfile.static` (nginx over `dist/client`)                 | `dist/client`                         |

The ignore files (`<Dockerfile>.dockerignore`) keep `.git`, env
files, `.data` and `.uploads` out of the image at any depth. The
node image installs and builds inside the container; the deno image
runs the host's `node_modules` and `dist`, so build before
`docker build`.

Proof is **output verification** — the v0.2/v0.4 precedent: the
generated files are asserted in tests (the template's committed
`vercel.json` must equal the generator's output byte-for-byte),
and `verifyBuildOutput` checks a real build against each
contract. A live deploy is a separate authorised step — the
Vercel target's live run is Phase 4's marketing site, not this
package.

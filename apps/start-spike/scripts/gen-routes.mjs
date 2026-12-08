// Spike tooling: run the TanStack Router generator directly, the way the
// Rsbuild plugin would (it registers TanStackRouterGeneratorRspack, which
// wraps this Generator). Needed because EMP has no router-generation hook.
import { Generator, getConfig } from '@tanstack/router-generator'

const config = getConfig(
  {
    target: 'react',
    routesDirectory: './src/routes',
    generatedRouteTree: './src/routeTree.gen.ts',
  },
  process.cwd(),
)
const generator = new Generator({ config, root: process.cwd() })
await generator.run()
console.log('routeTree.gen.ts written')

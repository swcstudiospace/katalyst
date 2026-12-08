import {
  TanStackRouterCodeSplitterRspack,
  TanStackRouterGeneratorRspack,
} from '@tanstack/router-plugin/rspack'

// rspack-chain's .use() expects a plugin constructor; the router
// plugins are unplugin instances (already constructed). Delegate.
class DelegatePlugin {
  constructor(inner) {
    this.inner = inner
  }
  apply(compiler) {
    const inners = Array.isArray(this.inner) ? this.inner : [this.inner]
    for (const p of inners) p.apply(compiler)
  }
}

const routerOptions = {
  target: 'react',
  routesDirectory: './src/routes',
  generatedRouteTree: './src/routeTree.gen.ts',
  autoCodeSplitting: true,
}

// SPIKE ATTEMPT 2: an EMP-shaped plugin ({ name, rsConfig }) that adds
// the parts of the Start stack which ARE plain Rspack plugins — the
// router generator + code splitter — to EMP's chain. The Start
// compiler transform, the server-environment compilation, the virtual
// entry/manifest modules and the dev SSR middleware have no EMP
// surface; this attempt measures exactly where the build then fails.
export default function pluginStart() {
  return {
    name: 'katalyst-start-spike',
    async rsConfig(store) {
      store.chain
        .plugin('tanstack-router-generator')
        .use(DelegatePlugin, [TanStackRouterGeneratorRspack(routerOptions)])
      store.chain
        .plugin('tanstack-router-code-splitter')
        .use(DelegatePlugin, [TanStackRouterCodeSplitterRspack(routerOptions)])
    },
  }
}

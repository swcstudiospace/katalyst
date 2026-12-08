import { defineConfig } from '@empjs/cli'
import ReactPlugin from '@empjs/plugin-react'
import { pluginRspackEmpShare } from '@empjs/share'
import tailwindcss from '@tailwindcss/postcss'

export default defineConfig(() => {
  return {
    plugins: [
      ReactPlugin(),
      pluginRspackEmpShare({
        empRuntime: {
          // No `runtimeLib`: the external MF runtime (sdk.js)
          // installs EMP_SHARE_RUNTIME as a page global, but
          // Rspack injects the federation runtime into EVERY
          // entry — including Web Worker entries, where no page
          // globals exist — so every pool worker died at module
          // evaluation with "EMP_SHARE_RUNTIME is not defined"
          // and heavy kernels never ran (SPE-46318, first
          // real-browser run). Without runtimeLib, @empjs/share
          // sets no MF externals and the federation runtime is
          // bundled per-entry: page and workers are
          // self-contained. The framework lib below stays an
          // external CDN UMD, as EMP intends.
          // Full file URLs, not the bare `/dist` directory: with
          // the string form of `framework`, @empjs/share's
          // getRuntimeLib builds `<dir>/.<mode>.umd.js` (its entry
          // segment stays empty), which 404s on unpkg — the
          // published @empjs/libs-18 package ships
          // `runtime[.development].umd.js`. The { dev, prod }
          // object form names the real files (also SPE-46318).
          frameworkLib: {
            dev: `https://unpkg.com/@empjs/libs-18@0.0.1/dist/runtime.development.umd.js`,
            prod: `https://unpkg.com/@empjs/libs-18@0.0.1/dist/runtime.umd.js`,
          },
          frameworkGlobal: 'EMP_ADAPTER_REACT',
          framework: 'react',
        },
      }),
      {
        // @empjs/share maps `react/jsx-runtime` to the
        // EMP_ADAPTER_REACT global, whose libs-18 UMD exposes no
        // jsx-runtime exports — bundled components crashed on
        // first render in a real browser ("(0, jsx) is not a
        // function", SPE-46318). Drop the two jsx-runtime
        // externals the share plugin set and alias both requests
        // to the local shim (src/jsx-runtime-shim.ts), which
        // implements jsx/jsxs over the shared React instance.
        name: 'katalyst-jsx-runtime-shim',
        async rsConfig(store) {
          const current = store.chain.toConfig().externals as Record<string, string>
          const pruned: Record<string, string> = { ...current }
          delete pruned['react/jsx-runtime']
          delete pruned['react/jsx-dev-runtime']
          store.chain.externals(pruned)
          const shim = store.resolve('src/jsx-runtime-shim.ts')
          store.chain.resolve.alias.set('react/jsx-runtime$', shim)
          store.chain.resolve.alias.set('react/jsx-dev-runtime$', shim)
        },
      },
      {
        // Tailwind CSS v4 through PostCSS (SPE-46321): EMP/Rspack
        // handles plain CSS natively, so the css rule only needs
        // the PostCSS loader with the Tailwind plugin — no Vite
        // plugin, no postcss.config file. Tokens live in the
        // @theme layer of src/App.css.
        name: 'katalyst-tailwind-postcss',
        async rsConfig(store) {
          store.chain.module
            .rule('css')
            .use('postcss')
            .loader('postcss-loader')
            .options({ postcssOptions: { plugins: [tailwindcss()] } })
        },
      },
    ],
    html: {
      title: 'Katalyst',
      favicon: 'src/assets/brand/favicon.ico',
      tags: [
        {
          tagName: 'link',
          voidTag: true,
          attributes: {
            rel: 'icon',
            type: 'image/png',
            sizes: '32x32',
            href: '/icons/favicon-32.png',
          },
        },
        {
          tagName: 'link',
          voidTag: true,
          attributes: {
            rel: 'icon',
            type: 'image/png',
            sizes: '16x16',
            href: '/icons/favicon-16.png',
          },
        },
        {
          tagName: 'link',
          voidTag: true,
          attributes: {
            rel: 'apple-touch-icon',
            sizes: '180x180',
            href: '/icons/apple-touch-icon.png',
          },
        },
      ],
    },
    build: {
      polyfill: {
        entryCdn: `https://unpkg.com/@empjs/polyfill@0.0.1/dist/es.js`,
      },
    },
    // Rsdoctor is dev-only analysis: enabled solely by the `analyze`
    // script (RSDOCTOR=true), never in the default build or CI path.
    // EMP bundles @rsdoctor/rspack-plugin itself and exposes it here.
    debug: process.env.RSDOCTOR === 'true' ? { rsdoctor: true } : undefined,
  }
})

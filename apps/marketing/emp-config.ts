import { defineConfig } from '@empjs/cli'
import ReactPlugin from '@empjs/plugin-react'
import { pluginRspackEmpShare } from '@empjs/share'
import tailwindcss from '@tailwindcss/postcss'

export default defineConfig(() => {
  return {
    // Absolute asset URLs (SPE-51279): production must serve nested
    // routes like /features/<slug>. With the default relative auto
    // base, index.html references css/… and js/… relative to the
    // current path, so a nested route requests /features/css/… and
    // /features/js/… and renders a blank page (404). base '/' makes
    // every asset URL root-absolute, matching the Vercel rewrites
    // and the local proof server.
    base: '/',
    plugins: [
      ReactPlugin(),
      pluginRspackEmpShare({
        empRuntime: {
          // Same federation posture as apps/example (SPE-47637): no
          // external runtimeLib and no external frameworkLib — the
          // federation runtime is bundled per-entry, so the page and
          // the pool workers are self-contained and React 19.3.1 is
          // never externalised to a CDN UMD build.
        },
      }),
      {
        // Tailwind CSS v4 through PostCSS — the apps/example wiring
        // (SPE-46321): the css rule only needs the PostCSS loader
        // with the Tailwind plugin. Tokens live in the @theme layer
        // of src/App.css.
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
      title: 'Katalyst — the full-stack React framework with real multithreading',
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
            rel: 'icon',
            type: 'image/png',
            sizes: '192x192',
            href: '/icons/icon-192.png',
          },
        },
        {
          tagName: 'link',
          voidTag: true,
          attributes: {
            rel: 'icon',
            type: 'image/png',
            sizes: '512x512',
            href: '/icons/icon-512.png',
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
    debug: process.env.RSDOCTOR === 'true' ? { rsdoctor: true } : undefined,
  }
})

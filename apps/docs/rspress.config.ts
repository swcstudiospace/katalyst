// NOTE (v0.2 Phase 5): apps/docs pins its own React (19.3.1) through its
// local package.json, deliberately isolated from the framework's React 18.2.0
// (packages/react, apps/example). Rspress v2 (@rspress/core 2.x, Rstack-native)
// requires React >= 19, so the docs site cannot share the framework's React 18
// dependency. Do not downgrade React here to match the framework, and do not
// hoist the framework's React into this app: the site would fail to build.

import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspress/core'

export default defineConfig({
  root: 'docs',
  outDir: 'dist',
  title: 'Katalyst',
  description:
    'Isomorphic multithreaded compute for React: one pool interface over native, worker, and fallback backends.',
  icon: '/favicon.ico',
  lang: 'en',
  globalStyles: fileURLToPath(new URL('./theme.css', import.meta.url)),
  themeConfig: {
    darkMode: 'force-dark',
    nav: [
      { text: 'Home', link: '/' },
      {
        text: 'Guide',
        items: [
          { text: 'Getting Started', link: '/getting-started' },
          { text: 'Hooks', link: '/hooks' },
          { text: 'Multithreading', link: '/multithreading' },
          { text: 'Pools', link: '/pools' },
          { text: 'Ecosystem', link: '/ecosystem' },
          { text: 'Hosting', link: '/hosting' },
        ],
      },
    ],
    sidebar: {
      '/': [
        {
          text: 'Guide',
          items: [
            { text: 'Introduction', link: '/' },
            { text: 'Getting Started', link: '/getting-started' },
            { text: 'Hooks', link: '/hooks' },
            { text: 'Multithreading', link: '/multithreading' },
            { text: 'Pools', link: '/pools' },
            { text: 'Ecosystem', link: '/ecosystem' },
            { text: 'Hosting', link: '/hosting' },
          ],
        },
      ],
    },
    footer: {
      message:
        '<p>Katalyst docs · v0.2 · set in <a href="https://fonts.google.com/specimen/Anybody">Anybody</a> on charcoal <code>#1d1e22</code> with mark green <code>#10b050</code></p>',
    },
  },
})

// NOTE (v0.3 Phase 1): the framework now runs React 19.3.1 everywhere
// (packages/react, apps/example, apps/docs), so the v0.2 isolation of this
// app's React is gone. Rspress v2 (@rspress/core 2.x) requires React >= 19;
// do not downgrade React here below 19 or the site will fail to build.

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
          { text: 'Showcase Engine', link: '/showcase' },
          { text: 'Ecosystem', link: '/ecosystem' },
          { text: 'Hosting', link: '/hosting' },
          { text: 'React 19', link: '/react-19' },
          { text: 'Full-Stack Capabilities', link: '/full-stack' },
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
            { text: 'Showcase Engine', link: '/showcase' },
            { text: 'Ecosystem', link: '/ecosystem' },
            { text: 'Hosting', link: '/hosting' },
            { text: 'React 19 Migration', link: '/react-19' },
            { text: 'Full-Stack Capabilities', link: '/full-stack' },
          ],
        },
      ],
    },
    footer: {
      message:
        '<p>Katalyst docs · v0.3 · set in <a href="https://fonts.google.com/specimen/Anybody">Anybody</a> on charcoal <code>#1d1e22</code> with mark green <code>#10b050</code></p>',
    },
  },
})

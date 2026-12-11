import { buildMeta } from '@swcstudio/seo'
import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router'
import type { ReactNode } from 'react'

export const Route = createRootRoute({
  // Head meta comes from the framework SEO surface (@swcstudio/seo):
  // the same descriptors the client head manager consumes, so SSR
  // and client output cannot drift (the package's parity contract).
  head: () => ({
    meta: buildMeta({
      title: 'Katalyst Reference App',
      description:
        'The v0.4 reference application: every Phase 2 full-stack capability (auth, db, storage, email, jobs, cache, i18n) composed on the server template.',
    }),
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}

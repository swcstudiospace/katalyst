import { buildMeta } from '@swcstudio/seo'
import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router'
import type { ReactNode } from 'react'

export const Route = createRootRoute({
  // Head meta comes from the framework SEO surface (@swcstudio/seo):
  // the same descriptors the client head manager consumes, so SSR
  // and client output cannot drift (the package's parity contract).
  head: () => ({
    meta: buildMeta({
      title: 'Katalyst Server Template',
      description:
        'TanStack Start SSR, validated server functions, API routes and request middleware — the Katalyst server template on the Rsbuild path.',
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

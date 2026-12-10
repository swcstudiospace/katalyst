import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { serve } from 'srvx'
import serverEntry from './dist/server/index.js'

// Minimal production host for the Rsbuild-built TanStack Start app
// (SPE-46108 fallback): the plugin's server bundle exports a
// fetch-shaped entry (srvx is Start's own server library); built
// client assets under dist/client are served as static files first,
// everything else falls through to the Start handler, which SSRs.
const clientDir: string = join(import.meta.dirname, 'dist', 'client')
const contentTypes: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

async function fetchHandler(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (pathname.startsWith('/assets/')) {
    try {
      const body = await readFile(join(clientDir, pathname))
      return new Response(body, {
        headers: {
          'content-type': contentTypes[extname(pathname)] ?? 'application/octet-stream',
        },
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  }
  return serverEntry.fetch(request)
}

const port: number = Number(process.env.PORT ?? 3210)
serve({ fetch: fetchHandler, port })
console.log(`start-rsbuild listening on http://localhost:${port}`)

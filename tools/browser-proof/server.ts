import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Static server for the browser-proof harness (SPE-46318).
 *
 * Serves a production app build (../../apps/example/dist by default;
 * APP_DIR selects another app — the marketing suite serves
 * ../../apps/marketing/dist)
 * with SPA fallback and an explicit `.wasm` MIME type — the two things a
 * plain static host must get right for the Web Worker + WASM backend.
 * Runs under Node's native TypeScript stripping (Node >= 22.6); keep the
 * syntax erasable (no enums, no parameter properties).
 *
 * COOP=1 adds the cross-origin-isolation headers (v0.3 Phase 5 SAB
 * proof): COOP same-origin + COEP require-corp on every response, plus
 * CORP same-origin so the page's own subresources stay loadable — the
 * same recipe apps/example/vercel.json ships to production.
 */

const appDir = process.env.APP_DIR ?? '../../apps/example/dist/'
const root = fileURLToPath(new URL(appDir, import.meta.url))
const port = Number(process.env.PORT ?? 4173)
const coop = process.env.COOP === '1'

const MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = decodeURIComponent(url.pathname)
  let filePath = normalize(join(root, pathname))
  if (!filePath.startsWith(root)) {
    res.writeHead(403).end('forbidden')
    return
  }
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    // SPA fallback: client-side routes (e.g. /multithreading) are served
    // the app shell; real asset misses keep their 404 via the extension
    // check below.
    if (extname(pathname) !== '') {
      res.writeHead(404).end('not found')
      return
    }
    filePath = join(root, 'index.html')
  }
  const headers: Record<string, string> = {
    'cache-control': 'no-store',
    'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
  }
  if (coop) {
    headers['cross-origin-opener-policy'] = 'same-origin'
    headers['cross-origin-embedder-policy'] = 'require-corp'
    headers['cross-origin-resource-policy'] = 'same-origin'
  }
  res.writeHead(200, headers)
  createReadStream(filePath).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
  console.log(
    `browser-proof server: http://127.0.0.1:${port}/ (root: ${root}, COOP/COEP: ${coop ? 'on' : 'off'})`,
  )
})

import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * v0.4 Phase 5 proof: the self-hosted GitBook docs service
 * (SPE-47641/47642), run against the live service via LIVE_URL
 * (e.g. LIVE_URL=http://127.0.0.1:4000). The three ways a docs
 * migration can lie, asserted in a real browser:
 *
 * 1. **Every migrated page renders** — all 11 routes from the
 *    parity checklist answer 200 with exactly one h1 carrying
 *    the page's title, and the sidebar lists all 11 entries.
 * 2. **Code blocks survive as code** — the nine pages that carry
 *    examples render highlighted code (`pre code` with hljs
 *    markup), not flattened text.
 * 3. **Zero console errors** across every page.
 *
 * The receipt lands in artifacts/docs-receipt.json and records
 * the base URL; a screenshot of the landing page lands in
 * artifacts/docs-home.png.
 */

const PAGES: ReadonlyArray<{ path: string; h1: string; code: boolean }> = [
  { path: '/', h1: 'Katalyst', code: true },
  { path: '/getting-started', h1: 'Getting Started', code: true },
  { path: '/hooks', h1: 'Hooks', code: true },
  { path: '/multithreading', h1: 'Multithreading', code: true },
  { path: '/pools', h1: 'Pools', code: true },
  { path: '/showcase', h1: 'Showcase Engine', code: true },
  { path: '/ecosystem', h1: 'Ecosystem', code: false },
  { path: '/hosting', h1: 'Hosting', code: true },
  { path: '/react-19', h1: 'React 19 Migration', code: false },
  { path: '/full-stack', h1: 'Full-Stack Capabilities', code: true },
  { path: '/api', h1: 'Kernel Reference', code: true },
]

test('self-hosted GitBook docs: all pages render, code highlighted, zero console errors', async ({
  page,
  baseURL,
}) => {
  const consoleErrors: Array<string> = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`${page.url()}: ${msg.text()}`)
  })
  page.on('pageerror', (err) => consoleErrors.push(`${page.url()}: ${err.message}`))

  const seen: Array<{ path: string; status: number; codeBlocks: number }> = []
  for (const entry of PAGES) {
    const response = await page.goto(entry.path)
    expect(response?.status(), `${entry.path} status`).toBe(200)
    const h1s = page.locator('.markdown-section h1')
    await expect(h1s).toHaveCount(1)
    await expect(h1s.first()).toHaveText(entry.h1)
    const codeBlocks = await page.locator('.markdown-section pre code').count()
    if (entry.code) {
      expect(codeBlocks, `${entry.path} renders code blocks`).toBeGreaterThan(0)
      const html = await page.content()
      expect(html, `${entry.path} code is highlighted`).toContain('hljs')
    }
    seen.push({ path: entry.path, status: 200, codeBlocks })
  }

  // The sidebar is the SUMMARY made visible: all 11 entries.
  const sidebarText = await page.locator('.book-summary').innerText()
  for (const entry of PAGES) {
    expect(sidebarText, `sidebar lists ${entry.h1}`).toContain(entry.h1)
  }

  await page.goto('/')
  mkdirSync('artifacts', { recursive: true })
  await page.screenshot({ path: 'artifacts/docs-home.png', fullPage: false })
  writeFileSync(
    'artifacts/docs-receipt.json',
    `${JSON.stringify(
      {
        baseURL,
        pages: seen,
        consoleErrors,
        provenAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  )
  expect(consoleErrors, 'zero console errors on every page').toEqual([])
})

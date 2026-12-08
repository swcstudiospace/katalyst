import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * Real-browser WASM proof (SPE-46318).
 *
 * v0.1 verified the multithreading browser backend at kernel-layer and
 * protocol depth in Node only. This is the first time the shipped
 * demo runs in a real browser: it loads the production build of
 * apps/example, opens /multithreading, and asserts on what the page
 * itself renders — the heavy sort must report `backend: worker`
 * (the Web Worker + WASM backend), not the main-thread fallback.
 * The light map is asserted to succeed; its backend is recorded
 * (auto-routing keeps light kernels on the cheapest correct path,
 * which in a browser is the fallback unless the pool wins the
 * benchmarked crossover — either is correct, both are receipts).
 */

const RESULT_TIMEOUT = 120_000

function field(text: string, label: string): string {
  const match = new RegExp(`${label}: ([^·\\n]+)`).exec(text)
  return match ? match[1].trim() : 'unparsed'
}

test('multithreading demo executes through the worker backend in Chromium', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/multithreading')
  await expect(page.getByRole('heading', { name: 'Multithreading' })).toBeVisible()

  const sortSection = page.locator('article', { hasText: 'sort.asc' })
  await expect(sortSection).toContainText('status: success', { timeout: RESULT_TIMEOUT })
  await expect(sortSection).toContainText('backend: worker')

  const mapSection = page.locator('article', { hasText: 'map.square' })
  await expect(mapSection).toContainText('status: success', { timeout: RESULT_TIMEOUT })

  // biome-ignore lint/performance/useDomNodeTextContent: the proof asserts on the readout as rendered; innerText is the rendered-text API
  const sortText = await sortSection.innerText()
  // biome-ignore lint/performance/useDomNodeTextContent: same as above — rendered text, not raw DOM text
  const mapText = await mapSection.innerText()
  const receipt = {
    provenAt: new Date().toISOString(),
    userAgent: await page.evaluate(() => navigator.userAgent),
    sort: {
      backend: field(sortText, 'backend'),
      duration: field(sortText, 'duration'),
      checksum: field(sortText, 'result checksum'),
    },
    map: {
      backend: field(mapText, 'backend'),
      duration: field(mapText, 'duration'),
      checksum: field(mapText, 'result checksum'),
    },
    consoleErrors,
  }
  mkdirSync('artifacts', { recursive: true })
  writeFileSync('artifacts/receipt.json', `${JSON.stringify(receipt, null, 2)}\n`)
  await page.screenshot({ path: 'artifacts/multithreading.png', fullPage: true })
  console.log(`browser-proof receipt: ${JSON.stringify(receipt)}`)
})

import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * v0.3 proofs against the production build (Phase 1 React-19 boot,
 * Phase 5 SAB production path; the Engine HUD proof moved to the
 * scene suite in v0.4 Phase 3).
 *
 * 1. React 19 bundled adapter: the landing page boots with exactly one
 *    React (no null-dispatcher crash), zero console errors.
 * 2. ~~Engine HUD~~ — retired in v0.4 Phase 3: the v0.2 Engine was
 *    superseded by `@swcstudio/scene` (pooled cube field, named pool
 *    `showcase-field`); its proof lives in scene.spec.ts
 *    (`pnpm proof:scene`).
 * 3. SAB transport: /sab-probe runs physics.integrate at the design
 *    point (100,000 × 4) through a sharedArrayBuffer worker pool. With
 *    COOP=1 (pnpm proof:v03:sab) the page is cross-origin-isolated and
 *    sabUsed must be true; without it the same page must still succeed
 *    over transferables (sabUsed false) — both are honest receipts.
 *
 * The SAB checksum is sampled exactly like the multithreading demo, so
 * the isolated and non-isolated runs can be compared byte-for-byte.
 */

const RESULT_TIMEOUT = 120_000

test('landing boots on bundled React 19 with zero console errors', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/')
  await expect(page.locator('h1').first()).toBeVisible()
  // The showcase scene mount resolves to ready or an honest fallback
  // — never a blank crash (the v0.1 two-React / jsx-runtime failure
  // modes). Its deep proof is scene.spec.ts; here the mount's mere
  // presence keeps the React-19 boot claim honest.
  await expect(page.locator('.showcase-scene')).toBeVisible()
  await page.waitForTimeout(3000)
  expect(consoleErrors).toEqual([])
})

test('SAB probe executes the design point; transport matches isolation', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/sab-probe')
  const article = page.locator('article')
  await expect(article).toContainText('status: success', { timeout: RESULT_TIMEOUT })
  await expect(article).toContainText('backend: worker')
  await expect(article).toContainText('length: 600000')

  const isolated = await page.evaluate(() => globalThis.crossOriginIsolated === true)
  await expect(article).toContainText(`crossOriginIsolated: ${isolated}`)
  await expect(article).toContainText(`sabUsed: ${isolated}`)
  if (process.env.COOP === '1') {
    expect(isolated).toBe(true)
  }

  // biome-ignore lint/performance/useDomNodeTextContent: the proof asserts on the rendered readout
  const text = await article.innerText()
  const checksum = /result checksum: ([^\s·]+)/.exec(text)?.[1] ?? 'unparsed'
  const receipt = {
    provenAt: new Date().toISOString(),
    coop: process.env.COOP === '1',
    crossOriginIsolated: isolated,
    sabUsed: isolated,
    checksum,
    consoleErrors,
  }
  mkdirSync('artifacts', { recursive: true })
  writeFileSync(
    `artifacts/sab-receipt${receipt.coop ? '-coop' : ''}.json`,
    `${JSON.stringify(receipt, null, 2)}\n`,
  )
  expect(consoleErrors).toEqual([])
})

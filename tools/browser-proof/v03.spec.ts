import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * v0.3 proofs against the production build (Phase 1 React-19 boot,
 * 3D pre-phase Engine HUD, Phase 5 SAB production path).
 *
 * 1. React 19 bundled adapter: the landing page boots with exactly one
 *    React (no null-dispatcher crash), zero console errors.
 * 2. Engine HUD: the pooled particle field reports measured beats on the
 *    named pool `engine-field`; the backend toggle proves the fallback
 *    route too. Headless SwiftShader may report no WebGL — then the
 *    honest static fallback is asserted instead, and the pooled-compute
 *    receipt comes from the multithreading demo (proof.spec.ts).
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
  // The Engine mount resolves to ready or an honest fallback — never a
  // blank crash (the v0.1 two-React / jsx-runtime failure modes).
  await expect(page.locator('.engine')).toBeVisible()
  await page.waitForTimeout(3000)
  expect(consoleErrors).toEqual([])
})

test('Engine HUD reports measured pool beats or the honest fallback', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/')
  const hud = page.locator('.engine-hud')
  const staticHero = page.locator('.engine-static')
  // Wait for the stage to reach a TERMINAL state. The static hero is
  // also the loading placeholder ("Preparing the 3D stage\u2026"), so
  // branching on its visibility races the load: SOTA-01 (WS5) found
  // the test recording "static-fallback" on WebGL-capable browsers
  // whose stage simply had not finished loading yet. Terminal states:
  // the HUD reports a measured beat (ready), or the hero settles on
  // its no-WebGL / failed message.
  await page.waitForFunction(
    () => {
      const hudText = document.querySelector('.engine-hud')?.textContent ?? ''
      const heroText = document.querySelector('.engine-static')?.textContent ?? ''
      return (
        hudText.includes('ms') ||
        heroText.includes('WebGL is unavailable here') ||
        heroText.includes('could not start')
      )
    },
    undefined,
    { timeout: RESULT_TIMEOUT },
  )

  const receipt: Record<string, unknown> = { provenAt: new Date().toISOString() }
  const heroTerminal =
    (await staticHero.count()) > 0 &&
    (await staticHero.evaluate((el) =>
      /WebGL is unavailable here|could not start/.test(el.textContent ?? ''),
    ))
  if (heroTerminal) {
    receipt.engine = 'static-fallback (no WebGL in this browser)'
    await expect(staticHero).toContainText('Katalyst Engine')
  } else {
    // Pooled beats: the HUD must show a measured ms value and the pool's
    // measured submitted/completed counters.
    await expect(hud).toContainText('ms', { timeout: RESULT_TIMEOUT })
    await expect(hud).toContainText('submitted', { timeout: RESULT_TIMEOUT })
    // biome-ignore lint/performance/useDomNodeTextContent: the proof asserts on the rendered HUD text
    receipt.hud = await hud.innerText()
    // Toggle to the main-thread fallback and confirm the route changes.
    await page.getByRole('button', { name: /Backend:/ }).click()
    await expect(hud).toContainText('fallback', { timeout: RESULT_TIMEOUT })
    receipt.fallbackToggle = 'ok'
  }
  receipt.consoleErrors = consoleErrors
  mkdirSync('artifacts', { recursive: true })
  writeFileSync('artifacts/engine-receipt.json', `${JSON.stringify(receipt, null, 2)}\n`)
  await page.screenshot({ path: 'artifacts/engine.png', fullPage: true })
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

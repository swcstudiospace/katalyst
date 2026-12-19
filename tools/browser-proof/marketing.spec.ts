import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * v0.4 Phase 4 proof: the marketing site (SPE-47637), local build
 * or live deployment (LIVE_URL). The same three lies the scene
 * proof checks, at the marketing tier:
 *
 * 1. **The worker backend actually engages** on the home page:
 *    the scene HUD's backend reads `pool`, the pool's own counters
 *    move, and the HUD reports the bench's marketing tier —
 *    4,000 cubes, not the default page's 16,000.
 * 2. **The pool-vs-fallback toggle measurably changes step time**
 *    (≥1.25× in either direction; the direction is
 *    environment-dependent for the reasons scene.spec.ts records —
 *    SwiftShader saturates the main thread, so the pool figure is
 *    round-trip latency while the fallback's is inline compute.
 *    The bench is the kernel-time evidence; this assertion catches
 *    a toggle that changes nothing).
 * 3. **Zero console errors** on every route — home, features,
 *    showcase, docs, community, and the six /features/<slug> area
 *    routes — plus the toggle and a click impulse.
 *
 * Screenshots land in artifacts/marketing-*.png; the receipt in
 * artifacts/marketing-receipt.json records the base URL, so a
 * live run and a local run are distinguishable by their evidence.
 */

const RESULT_TIMEOUT = 120_000

const ROUTES: ReadonlyArray<{ path: string; h1: string }> = [
  { path: '/', h1: 'Full-stack React, real multithreading' },
  { path: '/features', h1: 'Everything a web app needs, in the box' },
  { path: '/features/multithreading', h1: 'Multithreading Pools' },
  { path: '/features/full-stack', h1: 'Full-Stack Adapters' },
  { path: '/features/data-interface', h1: 'Data & Interface' },
  { path: '/features/scene-motion', h1: 'Scene & Motion' },
  { path: '/features/server-deploy', h1: 'Server & Deploy' },
  { path: '/features/validation-dx', h1: 'Validation & DX' },
  { path: '/showcase', h1: 'Multithreading, measured' },
  { path: '/docs', h1: 'Docs, as they stand' },
  { path: '/community', h1: 'Built in the open' },
]

/**
 * Assert the page's single h1 and its accessible heading name.
 *
 * Wave 2 adds anime.js `wordsRise` splits (`data-words-rise`) on the
 * chapter headings: anime's default accessible split inserts a
 * visually-hidden copy of the original text for screen readers and
 * marks the visual word spans `aria-hidden`. `toHaveText` on the h1
 * therefore reads the heading text twice; the accessible name (the
 * screen-reader text) is the canonical heading assertion for both
 * split and unsplit headings.
 */
async function expectPageHeading(page: import('@playwright/test').Page, text: string) {
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: text, exact: true })).toHaveCount(1)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] as number
}

async function sampleStepMs(page: import('@playwright/test').Page, samples: number) {
  const values: number[] = []
  let last = ''
  const deadline = Date.now() + 120_000
  let nudge = 0
  while (values.length < samples && Date.now() < deadline) {
    const text = await page.getByTestId('scene-step-ms').innerText()
    if (text !== last && /\d/.test(text)) {
      values.push(Number.parseFloat(text))
      last = text
    }
    // Slow hosts: the stage idle-sleeps after 6 s without input. A
    // pointer move is ordinary user activity and keeps the beats
    // coming while the sample window is open.
    nudge += 1
    await page.mouse.move(12 + (nudge % 2) * 4, 12 + (nudge % 3) * 4)
    await page.waitForTimeout(300)
  }
  return values
}

async function waitForPooledBeats(page: import('@playwright/test').Page) {
  const deadline = Date.now() + RESULT_TIMEOUT
  let settled = ''
  let nudge = 0
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const hero = document.querySelector('.showcase-static')?.textContent ?? ''
      const ms = document.querySelector('[data-testid="scene-step-ms"]')?.textContent ?? ''
      const backend = document.querySelector('[data-testid="scene-backend"]')?.textContent ?? ''
      return {
        staticFallback: /WebGL is unavailable here|could not start/.test(hero),
        pooled: /\d/.test(ms) && backend === 'pool',
        backend,
      }
    })
    if (state.staticFallback) {
      // Name the actual failure: the stage settled on its static
      // fallback (WebGL unavailable or the rig failed to start), so
      // the pooled path was never exercised.
      throw new Error(
        `scene settled on its static fallback instead of the pooled backend (backend readout: '${state.backend || 'none'}') — the pooled path is the one under test`,
      )
    }
    if (state.pooled) {
      return
    }
    settled = state.backend
    // Slow hosts: keep the stage awake while the worker's first beat
    // is in flight (the idle clock counts user input only).
    nudge += 1
    await page.mouse.move(12 + (nudge % 2) * 4, 12 + (nudge % 3) * 4)
    await page.waitForTimeout(500)
  }
  throw new Error(
    `scene did not reach the pooled backend within ${RESULT_TIMEOUT} ms (backend readout: '${settled || 'none'}')`,
  )
}

/**
 * Poll a condition while keeping the stage awake with ordinary pointer
 * activity: the scene idle-sleeps after 6 s without input, and on a
 * slow host a beat or a readout update can take longer than that.
 */
async function pollWhileAwake(
  page: import('@playwright/test').Page,
  check: () => Promise<boolean>,
  timeout: number,
  label: string,
) {
  const deadline = Date.now() + timeout
  let nudge = 0
  while (Date.now() < deadline) {
    if (await check()) {
      return
    }
    nudge += 1
    await page.mouse.move(12 + (nudge % 2) * 4, 12 + (nudge % 3) * 4)
    await page.waitForTimeout(400)
  }
  throw new Error(`timed out after ${timeout} ms waiting for ${label}`)
}

async function waitForBackend(
  page: import('@playwright/test').Page,
  expected: 'pool' | 'fallback',
  timeout = RESULT_TIMEOUT,
) {
  let seen = ''
  await pollWhileAwake(
    page,
    async () => {
      seen = await page.evaluate(
        () => document.querySelector('[data-testid="scene-backend"]')?.textContent ?? '',
      )
      return seen === expected
    },
    timeout,
    `scene backend '${expected}' (readout: '${seen || 'none'}')`,
  ).catch((error: unknown) => {
    throw new Error(
      `scene backend did not become '${expected}' (readout: '${seen || 'none'}') — ${String(error)}`,
    )
  })
}

test('marketing site: routes, pooled hero at 4,000 cubes, honest toggle, zero console errors', async ({
  page,
  baseURL,
}) => {
  // A slow/loaded host (SwiftShader software GL + busy CPU) can make
  // the eleven-route pass and the two sample windows exceed the default
  // 180 s ceiling; the assertions are unchanged.
  test.setTimeout(420_000)
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  // Every route: exactly one h1 with its expected heading.
  for (const route of ROUTES) {
    await page.goto(route.path)
    await expectPageHeading(page, route.h1)
  }

  // The hero at the top of the page, before any scrolling (the
  // owner-checkpoint shot: headline, install command, CTAs).
  await page.goto('/')
  await expectPageHeading(page, 'Full-stack React, real multithreading')
  // Let the 750 ms hero entrance finish — a shot taken mid-fade is
  // a grey page, not a hero.
  await page.waitForTimeout(1_200)
  await page.screenshot({ path: 'artifacts/marketing-desktop-hero.png' })

  // The stage: pooled beats at the marketing tier.
  await page.locator('.showcase-scene').scrollIntoViewIfNeeded()
  await waitForPooledBeats(page)
  await expect(page.getByTestId('scene-cubes')).toContainText('4,000')
  await expect(page.getByTestId('scene-pool-stats')).toContainText('submitted')

  const poolSamples = await sampleStepMs(page, 6)
  expect(poolSamples.length).toBeGreaterThanOrEqual(4)
  const poolMedian = median(poolSamples)

  // A scrolled chapter for the owner checkpoint. The chapter is a
  // scroll-reveal element: wait for the reveal to complete (the
  // is-visible class plus the 750 ms transition) or the shot is a
  // blank frame mid-fade.
  const numbersChapter = page.locator('section.mkt-chapter', {
    hasText: 'Pooled compute, measured',
  })
  await numbersChapter.scrollIntoViewIfNeeded()
  await expect(numbersChapter).toHaveClass(/is-visible/, { timeout: RESULT_TIMEOUT })
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: 'artifacts/marketing-desktop-section.png' })
  await page.locator('.showcase-scene').scrollIntoViewIfNeeded()

  // Click impulse through the pool.
  const impulsesBefore = Number(await page.getByTestId('scene-impulses').innerText())
  await page.locator('.showcase-canvas').click({ position: { x: 400, y: 200 } })
  await pollWhileAwake(
    page,
    async () => Number(await page.getByTestId('scene-impulses').innerText()) > impulsesBefore,
    RESULT_TIMEOUT,
    'impulse count to increase through the pool',
  )

  // The toggle measurably changes the step time.
  await page.getByRole('button', { name: /Backend:/ }).click()
  await waitForBackend(page, 'fallback')
  const fallbackSamples = await sampleStepMs(page, 6)
  expect(fallbackSamples.length).toBeGreaterThanOrEqual(4)
  const fallbackMedian = median(fallbackSamples)
  console.log(
    `toggle samples: pool median ${poolMedian} ms (${poolSamples.join(', ')}), ` +
      `fallback median ${fallbackMedian} ms (${fallbackSamples.join(', ')})`,
  )
  const toggleRatio = Math.max(poolMedian, fallbackMedian) / Math.min(poolMedian, fallbackMedian)
  expect(toggleRatio).toBeGreaterThan(1.25)

  await page.getByRole('button', { name: /Backend:/ }).click()
  await waitForBackend(page, 'pool')

  const receipt = {
    provenAt: new Date().toISOString(),
    baseURL: baseURL ?? null,
    userAgent: await page.evaluate(() => navigator.userAgent),
    cubes: await page.getByTestId('scene-cubes').innerText(),
    threads: await page.getByTestId('scene-threads').innerText(),
    poolSamplesMs: poolSamples,
    poolMedianMs: poolMedian,
    fallbackSamplesMs: fallbackSamples,
    fallbackMedianMs: fallbackMedian,
    ratio: Number((fallbackMedian / poolMedian).toFixed(2)),
    toggleNote:
      'Pool duration here is round-trip latency through a SwiftShader-saturated event loop; kernel-time pooled-wins evidence is the CUBE-FIELD-BENCH record (4,000 cubes: WASM 0.276 ms vs fallback 0.790 ms).',
    routesChecked: ROUTES.map((route) => route.path),
    consoleErrors,
  }
  mkdirSync('artifacts', { recursive: true })
  writeFileSync('artifacts/marketing-receipt.json', `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(`marketing-proof receipt: ${JSON.stringify(receipt)}`)
  expect(consoleErrors).toEqual([])
})

test.describe('mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('marketing home boots pooled on a phone-sized viewport', async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror: ${err.message}`)
    })

    await page.goto('/')
    await expectPageHeading(page, 'Full-stack React, real multithreading')
    await page.waitForTimeout(1_200)
    await page.screenshot({ path: 'artifacts/marketing-mobile.png' })
    await page.locator('.showcase-scene').scrollIntoViewIfNeeded()
    await waitForPooledBeats(page)
    expect(consoleErrors).toEqual([])
  })
})

import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/**
 * v0.4 Phase 3 proof: the default page's showcase scene (SPE-47636).
 *
 * The v0.2/v0.3 proofs taught this repo how a page can lie: a static
 * fallback that looks like success (SOTA-01), a pool that never
 * engages, a toggle that changes nothing measurable. This spec
 * asserts the three lies directly against the production build:
 *
 * 1. **The worker backend actually engages** on the default page:
 *    the named pool's own submitted/completed counters must move
 *    between two reads (SOTA-V04-07 — attribution rests on the
 *    pool's counters, with the HUD's last-beat backend text as
 *    corroboration). There is no honest-fallback branch in this
 *    spec — the harness runs with SwiftShader WebGL flags
 *    precisely so the pooled path is the one under test; if the
 *    stage settles on its static hero, the test fails.
 * 2. **The pool-vs-fallback toggle measurably changes step time**:
 *    median HUD step times are sampled on both routes and must
 *    differ by a real margin (≥1.25× in either direction). The
 *    direction is environment-dependent and the receipt records
 *    it: the bench proves pooled-wins on kernel time (≈2.5–3× at
 *    the shipped count), but in THIS harness the renderer is
 *    SwiftShader — the main thread is saturated by software
 *    rasterisation, so the pool's measured duration is dominated
 *    by round-trip latency through the busy event loop while the
 *    fallback's measures only its inline compute. What must never
 *    happen is the lie this assertion catches: a toggle that
 *    changes nothing measurable.
 * 3. **Zero console errors** across the whole run — load, beats,
 *    formation morphs, the toggle, and a click impulse.
 *
 * Plus the composition facts: exactly one h1, the shipped cube
 * count in the HUD, and the formation sequence advancing under
 * scroll (orbit → ring → scatter).
 */

const RESULT_TIMEOUT = 120_000

// Pin the device signals lowPowerDevice() reads, so the proof
// always exercises the shipped 16,000-cube design point instead of
// stepping down to the 4,000 low-power tier on small CI hosts
// (hardwareConcurrency <= 4 or deviceMemory <= 4 would otherwise
// make the cube-count assertion host-dependent).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 })
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 })
  })
})

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] as number
}

/** Sample distinct per-beat step times from the HUD readout. */
async function sampleStepMs(page: import('@playwright/test').Page, samples: number) {
  const values: number[] = []
  let last = ''
  const deadline = Date.now() + 90_000
  while (values.length < samples && Date.now() < deadline) {
    const text = await page.getByTestId('scene-step-ms').innerText()
    if (text !== last && /\d/.test(text)) {
      values.push(Number.parseFloat(text))
      last = text
    }
    await page.waitForTimeout(300)
  }
  return values
}

/** Wait until the stage is ready and reporting measured pool beats. */
async function waitForPooledBeats(page: import('@playwright/test').Page) {
  await page.waitForFunction(
    () => {
      const hero = document.querySelector('.showcase-static')?.textContent ?? ''
      if (/WebGL is unavailable here|could not start/.test(hero)) {
        return 'static'
      }
      const ms = document.querySelector('[data-testid="scene-step-ms"]')?.textContent ?? ''
      const backend = document.querySelector('[data-testid="scene-backend"]')?.textContent ?? ''
      return /\d/.test(ms) && backend === 'pool' ? 'pooled' : false
    },
    undefined,
    { timeout: RESULT_TIMEOUT },
  )
  const settled = await page.evaluate(
    () => document.querySelector('[data-testid="scene-backend"]')?.textContent ?? '',
  )
  expect(settled).toBe('pool')
  // The pool's own counters are the attribution evidence: the
  // completed count must increase between two reads, proving the
  // named pool - not merely the field's self-reported lastBackend -
  // is running the beats.
  const readCompleted = async (): Promise<number> => {
    const text = await page.getByTestId('scene-pool-stats').innerText()
    const match = /completed (\d+)/.exec(text)
    return match ? Number(match[1]) : -1
  }
  // Two successive increases (PR #34 F-6): one threshold derived
  // from the first sample could in principle be satisfied by a
  // beat that completed just before the wait began; requiring
  // the counter to rise twice while we watch proves beats are
  // completing during the wait itself.
  const firstCompleted = await readCompleted()
  await expect
    .poll(readCompleted, { timeout: RESULT_TIMEOUT })
    .toBeGreaterThan(Math.max(firstCompleted, 0))
  const secondCompleted = await readCompleted()
  await expect
    .poll(readCompleted, { timeout: RESULT_TIMEOUT })
    .toBeGreaterThan(Math.max(secondCompleted, 0))
}

test('default page: pooled cube field, honest toggle, zero console errors', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/')
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('h1')).toHaveText('The engine under the framework')

  // (1) The worker-backed pool engages and reports its own counters.
  await waitForPooledBeats(page)
  await expect(page.getByTestId('scene-cubes')).toContainText('16,000')
  await expect(page.getByTestId('scene-pool-stats')).toContainText('submitted')
  await expect(page.getByTestId('scene-formation')).toContainText('orbit')

  // DOM labels ship as real rendered text over the stage (B-1):
  // the first label must be visible with non-empty text content —
  // a label that exists only as a data attribute renders nothing.
  const firstLabel = page.locator('.stage-label').first()
  await expect(firstLabel).toBeVisible()
  await expect(firstLabel).not.toHaveText('')
  await expect(firstLabel).toContainText('catalyst core')
  await page.screenshot({ path: 'artifacts/scene-desktop-hero.png' })

  const poolSamples = await sampleStepMs(page, 6)
  expect(poolSamples.length).toBeGreaterThanOrEqual(4)
  const poolMedian = median(poolSamples)

  // Formation choreography: scroll the tall stage and watch the
  // sequence advance orbit → ring, then on to scatter.
  const stage = await page.evaluate(() => {
    const section = document.querySelector('.showcase-scene') as HTMLElement
    const top = section.getBoundingClientRect().top + window.scrollY
    return { top, range: Math.max(1, section.offsetHeight - window.innerHeight) }
  })
  await page.evaluate(({ top, range }) => window.scrollTo(0, top + range * 0.3), stage)
  await expect(page.getByTestId('scene-formation')).toContainText('ring', {
    timeout: RESULT_TIMEOUT,
  })
  await page.screenshot({ path: 'artifacts/scene-desktop-stage.png' })
  await page.evaluate(({ top, range }) => window.scrollTo(0, top + range * 0.95), stage)
  await expect(page.getByTestId('scene-formation')).toContainText('scatter', {
    timeout: RESULT_TIMEOUT,
  })

  // Back to the top so the stage is framed for the toggle sampling.
  await page.evaluate(({ top }) => window.scrollTo(0, top), stage)

  // Click impulse through the pool: the applied-impulse counter is
  // the impulse-specific signal — periodic beats never increment
  // it, so it moves only if the click really delivered an impulse
  // through the queue. (Comparing pool-stats text cannot prove
  // this: ordinary beats change submitted/completed on their own.)
  const impulsesBefore = Number(await page.getByTestId('scene-impulses').innerText())
  await page.locator('.showcase-canvas').click({ position: { x: 400, y: 200 } })
  await expect
    .poll(async () => Number(await page.getByTestId('scene-impulses').innerText()), {
      timeout: RESULT_TIMEOUT,
    })
    .toBeGreaterThan(impulsesBefore)

  // (2) The toggle measurably changes the step time.
  await page.getByRole('button', { name: /Backend:/ }).click()
  await expect(page.getByTestId('scene-backend')).toHaveText('fallback', {
    timeout: RESULT_TIMEOUT,
  })
  const fallbackSamples = await sampleStepMs(page, 6)
  expect(fallbackSamples.length).toBeGreaterThanOrEqual(4)
  const fallbackMedian = median(fallbackSamples)
  console.log(
    `toggle samples: pool median ${poolMedian} ms (${poolSamples.join(', ')}), ` +
      `fallback median ${fallbackMedian} ms (${fallbackSamples.join(', ')})`,
  )
  const toggleRatio = Math.max(poolMedian, fallbackMedian) / Math.min(poolMedian, fallbackMedian)
  expect(toggleRatio).toBeGreaterThan(1.25)

  // And back — the pool route resumes.
  await page.getByRole('button', { name: /Backend:/ }).click()
  await expect(page.getByTestId('scene-backend')).toHaveText('pool', {
    timeout: RESULT_TIMEOUT,
  })

  // (3) Zero console errors across everything above.
  const receipt = {
    provenAt: new Date().toISOString(),
    userAgent: await page.evaluate(() => navigator.userAgent),
    cubes: await page.getByTestId('scene-cubes').innerText(),
    threads: await page.getByTestId('scene-threads').innerText(),
    poolSamplesMs: poolSamples,
    poolMedianMs: poolMedian,
    fallbackSamplesMs: fallbackSamples,
    fallbackMedianMs: fallbackMedian,
    ratio: Number((fallbackMedian / poolMedian).toFixed(2)),
    toggleNote:
      'Pool duration here is round-trip latency through a SwiftShader-saturated event loop; kernel-time pooled-wins evidence is the CUBE-FIELD-BENCH record.',
    formationsSeen: ['orbit', 'ring', 'scatter'],
    consoleErrors,
  }
  mkdirSync('artifacts', { recursive: true })
  writeFileSync('artifacts/scene-receipt.json', `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(`scene-proof receipt: ${JSON.stringify(receipt)}`)
  expect(consoleErrors).toEqual([])
})

test('paused scene keeps its frame across a window resize', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`)
  })

  await page.goto('/')
  await waitForPooledBeats(page)
  await page.getByRole('button', { name: 'Pause' }).click()

  // Count emerald pixels in a canvas screenshot: the rendered
  // frame carries the green cube field and machine; the cleared
  // buffer is uniform charcoal. Decoding runs in-page so the
  // harness needs no image library.
  const countGreenPixels = async (): Promise<number> => {
    const shot = await page.locator('.showcase-canvas').screenshot()
    return page.evaluate(async (b64) => {
      const img = new Image()
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
        img.src = `data:image/png;base64,${b64}`
      })
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      if (!ctx) return -1
      ctx.drawImage(img, 0, 0)
      const data = ctx.getImageData(0, 0, c.width, c.height).data
      let green = 0
      for (let i = 0; i < data.length; i += 16) {
        const r = data[i] as number
        const g = data[i + 1] as number
        const b = data[i + 2] as number
        if (g > 90 && g > r + 30 && g > b + 20) green += 1
      }
      return green
    }, shot.toString('base64'))
  }

  const before = await countGreenPixels()
  expect(before).toBeGreaterThan(50)

  // SOTA-V04-05: resizing a paused scene must not leave the
  // canvas on the clear colour until resume.
  await page.setViewportSize({ width: 900, height: 700 })
  await page.waitForTimeout(600)
  const after = await countGreenPixels()
  expect(after).toBeGreaterThan(50)
  expect(after).toBeGreaterThan(before * 0.25)
  expect(consoleErrors).toEqual([])
})

test.describe('mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('default page boots pooled on a phone-sized viewport', async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror: ${err.message}`)
    })

    await page.goto('/')
    await expect(page.locator('h1')).toHaveCount(1)
    await waitForPooledBeats(page)
    await page.screenshot({ path: 'artifacts/scene-mobile.png' })
    expect(consoleErrors).toEqual([])
  })
})

import { describe, expect, it } from '@rstest/core'
import { KatalystProvider } from '@swcstudio/react'
import { render, screen } from '@testing-library/react'
import SabProbePage from '../src/pages/SabProbePage'

describe('SabProbePage (v0.3 Phase 5)', () => {
  it('reports an honest receipt: jsdom has no workers, so the pinned worker backend fails visibly', async () => {
    render(
      <KatalystProvider>
        <SabProbePage />
      </KatalystProvider>,
    )
    // The probe pins backend 'worker'; jsdom cannot spawn workers, so the
    // page must surface the error instead of silently falling back.
    const error = await screen.findByText(/^error:/, undefined, { timeout: 30000 })
    expect(error.textContent).toMatch(/worker/i)
    expect(screen.getByText('crossOriginIsolated: false')).toBeTruthy()
    expect(screen.getByText('sabUsed: false')).toBeTruthy()
  }, 60000)
})

import { describe, expect, it } from '@rstest/core'
import { KatalystProvider } from '@swcstudio/react'
import { render, screen } from '@testing-library/react'
import MultithreadingPage from '../src/pages/MultithreadingPage'

describe('MultithreadingPage (demo, SPE-46120)', () => {
  it('runs the heavy sort and the light map through useKatalyst and reports backend + duration', async () => {
    render(
      <KatalystProvider>
        <MultithreadingPage />
      </KatalystProvider>,
    )
    // Both sections complete (whichever backend the environment
    // resolves) and each reports its backend + measured duration.
    const sections = await screen.findAllByText(/result checksum/, undefined, {
      timeout: 30000,
    })
    expect(sections).toHaveLength(2)
    for (const section of sections) {
      expect(section.textContent).toMatch(/backend: (native|worker|fallback)/)
      expect(section.textContent).toMatch(/duration: [\d.]+ ms/)
    }
  }, 60000)
})

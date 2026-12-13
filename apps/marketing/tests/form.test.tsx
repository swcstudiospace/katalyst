import { afterEach, describe, expect, it } from '@rstest/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import NotifyForm from '../src/components/NotifyForm'

/**
 * The launch-list form (SPE-47637): client validation runs
 * through `@swcstudio/validation` (the shared schema), a 202 from
 * the endpoint is the only path to the recorded state, and an
 * unreachable endpoint is reported as a failure — never dressed
 * up as success. Fetch is stubbed with plain functions (the repo's
 * suites use no mock library).
 */

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function stubFetch(impl: (input: unknown, init?: unknown) => Promise<unknown>): () => number {
  let calls = 0
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    calls += 1
    return impl(input, init)
  }) as typeof fetch
  return () => calls
}

function fillAndSubmit(email: string) {
  render(<NotifyForm />)
  fireEvent.change(screen.getByLabelText(/Email for the v1.0 launch note/), {
    target: { value: email },
  })
  fireEvent.click(screen.getByRole('button', { name: /Notify me/ }))
}

describe('NotifyForm', () => {
  it('rejects an invalid address client-side without calling the endpoint', async () => {
    const calls = stubFetch(async () => ({ status: 202, json: async () => ({}) }))
    fillAndSubmit('not-an-email')
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/valid email/)
    })
    expect(calls()).toBe(0)
  })

  it('records a valid address when the endpoint answers 202', async () => {
    stubFetch(async () => ({ status: 202, json: async () => ({ status: 'recorded' }) }))
    fillAndSubmit('reader@example.com')
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toMatch(/Recorded/)
    })
  })

  it('reports an unreachable endpoint honestly', async () => {
    stubFetch(async () => {
      throw new Error('network down')
    })
    fillAndSubmit('reader@example.com')
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/could not be reached/)
    })
  })

  it('surfaces the endpoint validation issues on a 422', async () => {
    stubFetch(async () => ({
      status: 422,
      json: async () => ({
        error: 'validation_failed',
        issues: [{ path: 'email', message: 'Enter a valid email address.' }],
      }),
    }))
    fillAndSubmit('reader@example.com')
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/email: Enter a valid email address/)
    })
  })
})

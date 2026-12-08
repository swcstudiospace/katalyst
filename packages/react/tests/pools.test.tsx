import { describe, expect, it } from '@rstest/core'
import { closePool, definePool, getPool, hasPool, type Pool } from '@swcstudio/multithreading'
import { render, screen, waitFor } from '@testing-library/react'
import { Component, type ReactNode } from 'react'
import { PoolsProvider, useKatalyst, useNamedPool } from '../src/multithreading'

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return <div>boundary:{this.state.error.message}</div>
    }
    return this.props.children
  }
}

function Capture({ name, onPool }: { name: string; onPool: (pool: Pool) => void }) {
  onPool(useNamedPool(name))
  return null
}

function NamedProbe({ name, data }: { name: string; data: Float64Array }) {
  const pool = useNamedPool(name)
  const result = useKatalyst('map.square', data, { pool })
  if (result.status === 'success') {
    return <div>done:{[...(result.data as Float64Array)].join(',')}</div>
  }
  if (result.status === 'error') {
    return <div>error:{result.error.message}</div>
  }
  return <div>{result.status}</div>
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('PoolsProvider + useNamedPool (SPE-46325)', () => {
  it('provides the named pool to descendants, which run kernels through it', async () => {
    render(
      <PoolsProvider pools={[{ name: 'engine-field', options: { backend: 'fallback' } }]}>
        <NamedProbe name="engine-field" data={new Float64Array([1, -2, 3])} />
      </PoolsProvider>,
    )
    expect(await screen.findByText('done:1,4,9')).toBeTruthy()
    expect(hasPool('engine-field')).toBe(true)
  })

  it('useNamedPool returns the registry instance for the name', async () => {
    let seen: Pool | null = null
    render(
      <PoolsProvider pools={['shared-one']}>
        <Capture
          name="shared-one"
          onPool={(pool) => {
            seen = pool
          }}
        />
      </PoolsProvider>,
    )
    await waitFor(() => expect(seen).not.toBeNull())
    expect(seen).toBe(getPool('shared-one'))
  })

  it('surfaces PoolNotFoundError through the error boundary for an unprovided name', async () => {
    render(
      <Boundary>
        <NamedProbe name="ghost" data={new Float64Array([1])} />
      </Boundary>,
    )
    expect(await screen.findByText('boundary:pool not found: ghost')).toBeTruthy()
  })

  it('closes provider-defined pools after the last provider unmounts (grace period)', async () => {
    const view = render(
      <PoolsProvider pools={['short-lived']}>
        <NamedProbe name="short-lived" data={new Float64Array([2])} />
      </PoolsProvider>,
    )
    expect(await screen.findByText('done:4')).toBeTruthy()
    view.unmount()
    // Still defined inside the 250 ms grace window…
    expect(hasPool('short-lived')).toBe(true)
    // …and closed once it lapses.
    await waitFor(() => expect(hasPool('short-lived')).toBe(false), { timeout: 2000 })
  })

  it('never closes a pool that was defined manually outside the provider', async () => {
    definePool('manual-pool', { backend: 'fallback' })
    const view = render(
      <PoolsProvider pools={['manual-pool']}>
        <NamedProbe name="manual-pool" data={new Float64Array([3])} />
      </PoolsProvider>,
    )
    expect(await screen.findByText('done:9')).toBeTruthy()
    view.unmount()
    await sleep(400)
    expect(hasPool('manual-pool')).toBe(true)
    await closePool('manual-pool')
  })

  it('two providers naming the same pool keep it alive until both unmount', async () => {
    const a = render(
      <PoolsProvider pools={['duo']}>
        <NamedProbe name="duo" data={new Float64Array([2])} />
      </PoolsProvider>,
    )
    const b = render(
      <PoolsProvider pools={['duo']}>
        <NamedProbe name="duo" data={new Float64Array([3])} />
      </PoolsProvider>,
    )
    expect(await screen.findByText('done:4')).toBeTruthy()
    expect(await screen.findByText('done:9')).toBeTruthy()
    a.unmount()
    await sleep(400)
    expect(hasPool('duo')).toBe(true)
    b.unmount()
    await waitFor(() => expect(hasPool('duo')).toBe(false), { timeout: 2000 })
  })
})

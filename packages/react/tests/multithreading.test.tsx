import { describe, expect, it } from '@rstest/core'
import { FallbackPool, type Pool } from '@swcstudio/multithreading'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { Component, type ReactNode, Suspense } from 'react'
import { createKatalystQueryClient } from '../src/index'
import {
  payloadCacheKey,
  peekSharedPool,
  type UseKatalystOptions,
  useKatalyst,
  useKatalystQuery,
} from '../src/multithreading'

function SquareProbe({
  data,
  options,
  kernelId = 'map.square',
}: {
  data: Float64Array
  options?: UseKatalystOptions
  kernelId?: string
}) {
  const result = useKatalyst(kernelId, data, options)
  if (result.status === 'success') {
    return (
      <div>
        done:{result.backend}:{[...(result.data as Float64Array)].join(',')}
      </div>
    )
  }
  if (result.status === 'error') {
    return <div>error:{result.error.message}</div>
  }
  return <div>{result.status}</div>
}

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

const zeros = {
  threads: 0,
  queueDepth: 0,
  active: 0,
  submitted: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
}

describe('useKatalyst (state path)', () => {
  it('transitions pending -> success with data and backend', async () => {
    const pool = new FallbackPool()
    render(<SquareProbe data={new Float64Array([1, -2, 3])} options={{ pool }} />)
    expect(await screen.findByText('done:fallback:1,4,9')).toBeTruthy()
    await pool.close()
  })

  it('surfaces kernel failures as the error state', async () => {
    const pool = new FallbackPool()
    render(<SquareProbe data={new Float64Array([1])} kernelId="debug.panic" options={{ pool }} />)
    const el = await screen.findByText(/error:kernel panicked/)
    expect(el).toBeTruthy()
    await pool.close()
  })

  it('re-runs when the payload reference changes', async () => {
    const pool = new FallbackPool()
    const { rerender } = render(<SquareProbe data={new Float64Array([2])} options={{ pool }} />)
    expect(await screen.findByText('done:fallback:4')).toBeTruthy()
    rerender(<SquareProbe data={new Float64Array([5])} options={{ pool }} />)
    expect(await screen.findByText('done:fallback:25')).toBeTruthy()
    await pool.close()
  })

  it('aborts the in-flight run on unmount', async () => {
    const signals: Array<AbortSignal | undefined> = []
    const stubPool: Pool = {
      kind: 'fallback',
      run: () => new Promise(() => {}),
      runDetailed: (_kernelId, _payload, opts) => {
        signals.push(opts?.signal)
        return new Promise(() => {})
      },
      stats: () => zeros,
      close: async () => {},
    }
    const { unmount } = render(
      <SquareProbe data={new Float64Array([1])} options={{ pool: stubPool }} />,
    )
    await waitFor(() => expect(signals).toHaveLength(1))
    unmount()
    expect(signals[0]?.aborted).toBe(true)
  })
})

describe('useKatalyst (Suspense mode)', () => {
  it('suspends, then renders the result', async () => {
    const pool = new FallbackPool()
    render(
      <Suspense fallback={<div>suspended</div>}>
        <SquareProbe
          data={new Float64Array([3, 4])}
          options={{ pool, suspense: true, cacheKey: 'test-suspense-ok' }}
        />
      </Suspense>,
    )
    expect(await screen.findByText('done:fallback:9,16')).toBeTruthy()
    await pool.close()
  })

  it('throws failures to the error boundary', async () => {
    const pool = new FallbackPool()
    render(
      <Boundary>
        <Suspense fallback={<div>suspended</div>}>
          <SquareProbe
            data={new Float64Array([1])}
            kernelId="debug.panic"
            options={{ pool, suspense: true, cacheKey: 'test-suspense-panic' }}
          />
        </Suspense>
      </Boundary>,
    )
    expect(await screen.findByText(/boundary:kernel panicked/)).toBeTruthy()
    await pool.close()
  })
})

function QueryProbe({ pool }: { pool: Pool }) {
  const query = useKatalystQuery('map.square', new Float64Array([2, 6]), { pool })
  return (
    <div>
      query:{query.data.backend}:{[...(query.data.result as Float64Array)].join(',')}
    </div>
  )
}

describe('useKatalystQuery', () => {
  it('bridges pool results into TanStack Query (Suspense-aware)', async () => {
    const pool = new FallbackPool()
    const client = createKatalystQueryClient()
    render(
      <QueryClientProvider client={client}>
        <Suspense fallback={<div>suspended</div>}>
          <QueryProbe pool={pool} />
        </Suspense>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('query:fallback:4,36')).toBeTruthy()
    await pool.close()
  })
})

describe('the refcounted shared pool', () => {
  it('is shared by mounted hooks and closes after the last unmount', async () => {
    const options: UseKatalystOptions = { poolOptions: { backend: 'fallback' } }
    const first = render(<SquareProbe data={new Float64Array([2])} options={options} />)
    expect(await screen.findByText('done:fallback:4')).toBeTruthy()
    const shared = peekSharedPool()
    expect(shared).not.toBeNull()
    const second = render(<SquareProbe data={new Float64Array([3])} options={options} />)
    expect(await screen.findByText('done:fallback:9')).toBeTruthy()
    expect(peekSharedPool()).toBe(shared)
    first.unmount()
    expect(peekSharedPool()).toBe(shared)
    second.unmount()
    // The 250 ms close grace absorbs remounts; after it, the pool
    // is released.
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(peekSharedPool()).toBeNull()
  })
})

describe('payloadCacheKey (documented content-identity strategy)', () => {
  it('is content-based: equal payloads share a key, different ones do not', () => {
    const a = payloadCacheKey('map.square', 1, undefined, new Float64Array([1, 2, 3]))
    const b = payloadCacheKey('map.square', 1, undefined, new Float64Array([1, 2, 3]))
    const c = payloadCacheKey('map.square', 1, undefined, new Float64Array([1, 2, 4]))
    const d = payloadCacheKey('map.scale', 1, [2], new Float64Array([1, 2, 3]))
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
  })
})

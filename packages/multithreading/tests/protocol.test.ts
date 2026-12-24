import { describe, expect, it } from '@rstest/core'
import type { KernelExecutor, WorkerEndpoint, WorkerRequest, WorkerResponse } from '../src/browser'
import {
  CancelledError,
  ClosedError,
  createWorkerHandler,
  lookupKernel,
  PanickedError,
  QueueFullError,
  runFallbackKernel,
  UnknownKernelError,
  WorkerError,
  WorkerPoolCore,
} from '../src/browser'

/** The fallback kernels as a worker-side executor (the real worker uses WASM). */
const fallbackExecutor: KernelExecutor = async ({
  kernelId,
  version,
  params,
  payload,
  signal,
  onProgress,
}) => {
  const info = lookupKernel(kernelId, version)
  return runFallbackKernel(info, payload, params, {
    isCancelled: () => signal.aborted,
    onProgress,
  })
}

/**
 * An in-process endpoint: pool-side messages go to a real protocol
 * handler; handler replies come back on a microtask, like a real
 * Worker's message round trip.
 */
class FakeEndpoint implements WorkerEndpoint {
  #handler: (message: WorkerResponse) => void = () => {}
  #workerSide: (message: WorkerRequest) => Promise<void>
  terminated = false

  constructor(executor: KernelExecutor) {
    this.#workerSide = createWorkerHandler({
      runKernel: executor,
      post: (message) => {
        queueMicrotask(() => this.#handler(message))
      },
    })
  }

  postMessage = (message: WorkerRequest): void => {
    void this.#workerSide(message)
  }

  setMessageHandler = (handler: (message: WorkerResponse) => void): void => {
    this.#handler = handler
  }

  terminate = (): void => {
    this.terminated = true
  }
}

function gatedExecutor() {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const calls: string[] = []
  const executor: KernelExecutor = async (job) => {
    calls.push(job.kernelId)
    await gate
    return fallbackExecutor(job)
  }
  return { executor, release, calls }
}

describe('WorkerPoolCore over fake endpoints (protocol in Node, no browser)', () => {
  it('round-trips results, including bigint scalars', async () => {
    const pool = new WorkerPoolCore([new FakeEndpoint(fallbackExecutor)])
    const squared = (await pool.run('map.square', new Float64Array([1, -2, 3.5]))) as Float64Array
    expect([...squared]).toEqual([1, 4, 12.25])
    const sum = await pool.run('reduce.sum', new Int32Array([2147483647, 2147483647]))
    expect(sum).toBe(4294967294n)
    const stats = pool.stats()
    expect(stats.threads).toBe(1)
    expect(stats.completed).toBe(2)
    await pool.close()
  })

  it('dispatches to multiple endpoints in parallel', async () => {
    const { executor, release, calls } = gatedExecutor()
    const pool = new WorkerPoolCore([new FakeEndpoint(executor), new FakeEndpoint(executor)])
    const a = pool.run('map.square', new Float64Array([2]))
    const b = pool.run('map.square', new Float64Array([3]))
    expect(calls).toHaveLength(2)
    release()
    expect([...((await a) as Float64Array)]).toEqual([4])
    expect([...((await b) as Float64Array)]).toEqual([9])
    await pool.close()
  })

  it('queues beyond the endpoint count and rejects QueueFull at capacity', async () => {
    const { executor, release } = gatedExecutor()
    const pool = new WorkerPoolCore([new FakeEndpoint(executor)], { queueCapacity: 1 })
    const first = pool.run('map.square', new Float64Array([2]))
    const second = pool.run('map.square', new Float64Array([3]))
    await expect(pool.run('map.square', new Float64Array([4]))).rejects.toBeInstanceOf(
      QueueFullError,
    )
    release()
    await first
    await second
    await pool.close()
  })

  it('cancels a queued job before the executor ever sees it', async () => {
    const { executor, release, calls } = gatedExecutor()
    const pool = new WorkerPoolCore([new FakeEndpoint(executor)])
    const first = pool.run('map.square', new Float64Array([2]))
    const controller = new AbortController()
    const second = pool.run('reduce.sum', new Float64Array([1]), { signal: controller.signal })
    controller.abort()
    await expect(second).rejects.toBeInstanceOf(CancelledError)
    release()
    await first
    expect(calls).toEqual(['map.square'])
    await pool.close()
  })

  it('cancels a running job: caller rejects at once, late result is discarded', async () => {
    const { executor, release } = gatedExecutor()
    const endpoint = new FakeEndpoint(executor)
    const pool = new WorkerPoolCore([endpoint])
    const controller = new AbortController()
    const running = pool.run('map.square', new Float64Array([2]), { signal: controller.signal })
    controller.abort()
    await expect(running).rejects.toBeInstanceOf(CancelledError)
    release()
    // The endpoint frees itself when the late reply lands; the next
    // job then runs normally.
    const next = await pool.run('map.square', new Float64Array([5]))
    expect([...(next as Float64Array)]).toEqual([25])
    await pool.close()
  })

  it('forwards progress and surfaces typed errors', async () => {
    const pool = new WorkerPoolCore([new FakeEndpoint(fallbackExecutor)])
    const fractions: number[] = []
    const data = new Float64Array(100_003)
    for (let i = 0; i < data.length; i++) {
      data[i] = i % 97
    }
    await pool.run('map.square', data, { onProgress: (f) => fractions.push(f) })
    expect(fractions.length).toBeGreaterThan(1)
    expect(fractions[fractions.length - 1]).toBe(1)
    await expect(pool.run('map.nope', new Float64Array([1]))).rejects.toBeInstanceOf(
      UnknownKernelError,
    )
    await expect(pool.run('debug.panic', new Float64Array([1]))).rejects.toBeInstanceOf(
      PanickedError,
    )
    await pool.close()
  })

  it('SAB transport round-trips when opted in', async () => {
    const pool = new WorkerPoolCore([new FakeEndpoint(fallbackExecutor)], { useSab: true })
    const out = (await pool.run('map.scale', new Int32Array([3, -3]), {
      params: [1.5],
    })) as Int32Array
    expect([...out]).toEqual([4, -4])
    await pool.close()
  })

  it('rejects new jobs once every worker has failed', async () => {
    let fail: (error: unknown) => void = () => {}
    const pool = new WorkerPoolCore([
      {
        postMessage: () => {},
        setMessageHandler: () => {},
        setErrorHandler: (handler) => {
          fail = handler
        },
        terminate: () => {},
      },
    ])
    fail(new Error('worker failed to load'))
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(WorkerError)
    await pool.close()
  })

  it('rejects queued jobs when the last endpoint fails while they wait', async () => {
    let fail: (error: unknown) => void = () => {}
    const pool = new WorkerPoolCore([
      {
        postMessage: () => {},
        setMessageHandler: () => {},
        setErrorHandler: (handler) => {
          fail = handler
        },
        terminate: () => {},
      },
    ])
    const running = pool.run('map.square', new Float64Array([2]))
    const queued = pool.run('map.square', new Float64Array([3]))
    const runningExpect = expect(running).rejects.toBeInstanceOf(WorkerError)
    const queuedExpect = expect(queued).rejects.toBeInstanceOf(WorkerError)
    fail(new Error('worker crashed'))
    await runningExpect
    await queuedExpect
    await pool.close()
  })

  it('close(true) runs the queued jobs before terminating', async () => {
    const { executor, release } = gatedExecutor()
    const pool = new WorkerPoolCore([new FakeEndpoint(executor)])
    const first = pool.run('map.square', new Float64Array([2]))
    const second = pool.run('map.square', new Float64Array([3]))
    const closed = pool.close(true)
    // The gate holds the sole endpoint busy, so the second job must
    // still be queued (not yet dispatched) when close(true) starts;
    // otherwise this test would pass vacuously.
    expect(calls).toEqual(['map.square'])
    expect(pool.stats()).toMatchObject({ active: 1, queueDepth: 1 })
    release()
    await closed
    expect([...((await first) as Float64Array)]).toEqual([4])
    expect([...((await second) as Float64Array)]).toEqual([9])
  })

  it('close terminates endpoints and later runs reject ClosedError', async () => {
    const endpoint = new FakeEndpoint(fallbackExecutor)
    const pool = new WorkerPoolCore([endpoint])
    await pool.run('map.square', new Float64Array([2]))
    await pool.close()
    expect(endpoint.terminated).toBe(true)
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(ClosedError)
  })
})

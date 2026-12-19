import { describe, expect, it } from '@rstest/core'
import type { WorkerEndpoint } from '../src/browser'
import { ClosedError, WorkerError, WorkerPool, WorkerPoolCore } from '../src/browser'
import { AutoPool, BackendUnavailableError, FallbackPool } from '../src/node'

describe('AutoPool explicit pool backend (SOTA-V06 M-01)', () => {
  it('rejects backend: "pool" when no pool backend exists instead of falling back', async () => {
    const auto = new AutoPool(null, new FallbackPool())
    await expect(
      auto.runDetailed('map.square', new Float64Array([2]), { backend: 'pool' }),
    ).rejects.toBeInstanceOf(BackendUnavailableError)
    const out = (await auto.run('map.square', new Float64Array([2]))) as Float64Array
    expect([...out]).toEqual([4])
    await auto.close()
  })
})

describe('WorkerPool lifecycle + endpoint failures (SOTA-V06 M-02, M-03)', () => {
  it('a closed WorkerPool rejects later runs (no worker resurrection)', async () => {
    const pool = new WorkerPool()
    await pool.close()
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(ClosedError)
  })

  it('a worker endpoint error rejects its job instead of hanging', async () => {
    let errorHandler: ((error: unknown) => void) | null = null
    const endpoint: WorkerEndpoint = {
      postMessage: (message) => {
        if (message.type === 'run') {
          errorHandler?.(new Error('worker script failed to load'))
        }
      },
      setMessageHandler: () => {},
      setErrorHandler: (handler) => {
        errorHandler = handler
      },
      terminate: () => {},
    }
    const pool = new WorkerPoolCore([endpoint])
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(WorkerError)
    await pool.close()
  })
})

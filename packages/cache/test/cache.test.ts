import { createMemoryCache } from '../src/index'
import { createFakeClock, describeCacheContract } from './contract'

describeCacheContract('in-memory adapter', (options) => {
  const clock = createFakeClock()
  return { cache: createMemoryCache({ clock, maxEntries: options?.maxEntries }), clock }
})

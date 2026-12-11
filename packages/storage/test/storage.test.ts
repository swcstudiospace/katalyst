import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from '@rstest/core'
import { createDiskStorage, createMemoryStorage } from '../src/index'
import { describeStorageContract } from './contract'

describeStorageContract('memory', () => createMemoryStorage({ capabilitySecret: 'test-secret' }))
describeStorageContract('memory (no capability secret)', () => createMemoryStorage())

const diskRoot = mkdtempSync(join(tmpdir(), 'katalyst-storage-'))
let diskCounter = 0
describeStorageContract('disk', () => {
  diskCounter += 1
  return createDiskStorage({
    root: join(diskRoot, `contract-${diskCounter}`),
    capabilitySecret: 'test-secret',
  })
})

afterAll(() => {
  rmSync(diskRoot, { recursive: true, force: true })
})

describe('capability URL expiry (shared clock)', () => {
  it('expires on schedule for both embedded adapters', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z')
    const clock = () => now
    const adapters = [
      createMemoryStorage({ capabilitySecret: 's3cret', now: clock }),
      createDiskStorage({ root: join(diskRoot, 'expiry'), capabilitySecret: 's3cret', now: clock }),
    ]
    for (const storage of adapters) {
      const url = await storage.capabilityUrl('docs/hello.txt', { expiresInMs: 60_000 })
      expect(url).not.toBeNull()
      expect(await storage.verifyCapabilityUrl(url as string)).toEqual({ key: 'docs/hello.txt' })
      now = new Date(now.getTime() + 61_000)
      expect(await storage.verifyCapabilityUrl(url as string)).toBeNull()
      now = new Date('2026-01-01T00:00:00.000Z')
    }
  })

  it('returns null capability URLs when no secret is configured', async () => {
    const storage = createMemoryStorage()
    expect(await storage.capabilityUrl('a.txt')).toBeNull()
    expect(
      await storage.verifyCapabilityUrl('katalyst-cap://v1/YQ?exp=9999999999999&sig=00'),
    ).toBeNull()
  })
})

describe('disk adapter sandbox', () => {
  it('keeps every object under the root and hides sidecars from listings', async () => {
    const root = join(diskRoot, 'sandbox')
    const storage = createDiskStorage({ root })
    await storage.put('nested/dir/file.txt', 'payload', { contentType: 'text/plain' })
    expect(readdirSync(join(root, 'nested', 'dir')).sort()).toEqual([
      'file.txt',
      'file.txt.kmeta.json',
    ])
    expect(await storage.list()).toEqual(['nested/dir/file.txt'])
    const stat = await storage.stat('nested/dir/file.txt')
    expect(stat?.contentType).toBe('text/plain')
  })
})

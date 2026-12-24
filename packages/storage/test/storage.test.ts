import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from '@rstest/core'
import { createDiskStorage, createMemoryStorage, InvalidKeyError } from '../src/index'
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

describe('capability URL ttl validation (STOR-07)', () => {
  it('rejects a ttl that is not a positive finite number', async () => {
    const adapters = [
      createMemoryStorage({ capabilitySecret: 's3cret' }),
      createDiskStorage({ root: join(diskRoot, 'ttl'), capabilitySecret: 's3cret' }),
    ]
    for (const storage of adapters) {
      for (const expiresInMs of [Number.NaN, -1, 0, Number.POSITIVE_INFINITY]) {
        await expect(storage.capabilityUrl('a.txt', { expiresInMs })).rejects.toThrow(RangeError)
      }
    }
  })
})

describe('disk adapter concurrent writes (STOR-01)', () => {
  it('concurrent puts to one key leave one intact object and no temp files', async () => {
    const root = join(diskRoot, 'concurrent')
    const storage = createDiskStorage({ root })
    const payloads = Array.from({ length: 24 }, (_, i) =>
      new TextEncoder().encode(`${String(i).padStart(2, '0')}:${'x'.repeat(4096)}`),
    )
    await Promise.all(payloads.map((bytes) => storage.put('shared/key.txt', bytes)))
    const stored = await storage.get('shared/key.txt')
    expect(
      payloads.some((bytes) => Buffer.from(bytes).equals(Buffer.from(stored as Uint8Array))),
    ).toBe(true)
    expect(readdirSync(join(root, 'shared')).filter((name) => name.includes('.tmp-'))).toEqual([])
  })
})

describe('disk adapter reserved names', () => {
  it('rejects keys that would address its sidecar or temp files', async () => {
    const storage = createDiskStorage({ root: join(diskRoot, 'reserved') })
    await storage.put('a', 'payload', { contentType: 'application/json' })
    const reserved = [
      'a.kmeta.json',
      'a.KMETA.JSON',
      'b.kmeta.json/c',
      'a.tmp-12-00000000-0000-4000-8000-000000000000',
    ]
    for (const key of reserved) {
      await expect(storage.put(key, '{"contentType":"text/html"}')).rejects.toBeInstanceOf(
        InvalidKeyError,
      )
      await expect(storage.get(key)).rejects.toBeInstanceOf(InvalidKeyError)
      await expect(storage.delete(key)).rejects.toBeInstanceOf(InvalidKeyError)
    }
    expect((await storage.stat('a'))?.contentType).toBe('application/json')
  })

  it('lists while puts are renaming temp files into place', async () => {
    const storage = createDiskStorage({ root: join(diskRoot, 'list-during-put') })
    await storage.put('seed.txt', 'seed')
    const puts = Array.from({ length: 48 }, (_, i) => storage.put(`k/${i}.txt`, 'x'.repeat(4096)))
    const lists = Array.from({ length: 48 }, () => storage.list())
    const [listed] = await Promise.all([Promise.all(lists), Promise.all(puts)])
    for (const keys of listed) {
      expect(keys).toContain('seed.txt')
      expect(keys.filter((key) => key.includes('.tmp-'))).toEqual([])
    }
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

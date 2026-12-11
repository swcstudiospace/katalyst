import { describe, expect, it } from '@rstest/core'
import { InvalidKeyError, type StorageAdapter } from '../src/index'

/**
 * The storage contract suite (SPE-47627): every adapter must pass
 * these exact tests — round-trips, listing, key validation (the
 * traversal set) and capability URLs. The embedded in-memory and
 * disk adapters run them here; an S3-compatible adapter runs the
 * same suite against itself.
 */
export function describeStorageContract(
  name: string,
  makeAdapter: () => StorageAdapter | Promise<StorageAdapter>,
): void {
  describe(`storage contract: ${name}`, () => {
    it('round-trips bytes and text, and stats what it stored', async () => {
      const storage = await makeAdapter()
      const stored = await storage.put('docs/hello.txt', 'hello katalyst', {
        contentType: 'text/plain',
      })
      expect(stored).toMatchObject({ key: 'docs/hello.txt', size: 14, contentType: 'text/plain' })
      const bytes = await storage.get('docs/hello.txt')
      expect(new TextDecoder().decode(bytes as Uint8Array)).toBe('hello katalyst')
      const stat = await storage.stat('docs/hello.txt')
      expect(stat?.size).toBe(14)
      expect(stat?.contentType).toBe('text/plain')
    })

    it('answers null/false for missing keys and overwrites cleanly', async () => {
      const storage = await makeAdapter()
      expect(await storage.get('nope.txt')).toBeNull()
      expect(await storage.stat('nope.txt')).toBeNull()
      expect(await storage.delete('nope.txt')).toBe(false)
      await storage.put('a.bin', new Uint8Array([1, 2, 3]))
      await storage.put('a.bin', new Uint8Array([9]))
      expect([...((await storage.get('a.bin')) as Uint8Array)]).toEqual([9])
      expect(await storage.delete('a.bin')).toBe(true)
      expect(await storage.get('a.bin')).toBeNull()
    })

    it('lists keys sorted, filtered by prefix', async () => {
      const storage = await makeAdapter()
      await storage.put('b/2.txt', '2')
      await storage.put('a/1.txt', '1')
      await storage.put('b/1.txt', '1')
      expect(await storage.list()).toEqual(['a/1.txt', 'b/1.txt', 'b/2.txt'])
      expect(await storage.list('b/')).toEqual(['b/1.txt', 'b/2.txt'])
      expect(await storage.list('zzz')).toEqual([])
    })

    it('rejects traversal and malformed keys on every operation', async () => {
      const storage = await makeAdapter()
      const badKeys = [
        '../escape',
        'a/../../escape',
        '/absolute',
        'a//b',
        'a/./b',
        'a\\b',
        '',
        'a/',
      ]
      for (const key of badKeys) {
        await expect(storage.put(key, 'x')).rejects.toBeInstanceOf(InvalidKeyError)
        await expect(storage.get(key)).rejects.toBeInstanceOf(InvalidKeyError)
        await expect(storage.delete(key)).rejects.toBeInstanceOf(InvalidKeyError)
      }
    })

    it('signs capability URLs that verify, and rejects tampered ones', async () => {
      const storage = await makeAdapter()
      const url = await storage.capabilityUrl('docs/hello.txt', { expiresInMs: 60_000 })
      if (url === null) {
        // Adapter created without a capability secret: null is the
        // contracted answer; signed behaviour (including expiry,
        // which needs a shared clock) is covered in storage.test.ts.
        return
      }
      expect(await storage.verifyCapabilityUrl(url)).toEqual({ key: 'docs/hello.txt' })
      const tampered = url.replace(/sig=[0-9a-f]+/, `sig=${'0'.repeat(64)}`)
      expect(await storage.verifyCapabilityUrl(tampered)).toBeNull()
      expect(await storage.verifyCapabilityUrl('katalyst-cap://v1/AAAA?exp=1&sig=00')).toBeNull()
      expect(await storage.verifyCapabilityUrl('https://example.com/x')).toBeNull()
    })
  })
}

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@rstest/core'
import { generateDeployFiles, verifyBuildOutputOnDisk } from '../src/index'
import { describeDeployContract, TEMPLATE_APP } from './contract'

describeDeployContract('target registry')

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

describe('template integration (apps/start-rsbuild)', () => {
  it('the committed vercel.json equals the generator output for the template app', () => {
    const generated = generateDeployFiles('vercel', TEMPLATE_APP)['apps/start-rsbuild/vercel.json']
    const committed = readFileSync(join(repoRoot, 'apps/start-rsbuild/vercel.json'), 'utf8')
    expect(committed).toBe(generated)
  })

  it('the template build output satisfies the node and vercel contracts on disk', () => {
    // dist/ is produced by the template build; turbo.json declares
    // @swcstudio/start-rsbuild#build as a dependency of this
    // package's test task, so the ordering holds for filtered and
    // scheduled runs alike, not just the full battery. (SOTA-V04-03)
    const appDir = join(repoRoot, 'apps/start-rsbuild')
    expect(verifyBuildOutputOnDisk('node', appDir)).toMatchObject({ ok: true, missing: [] })
    expect(verifyBuildOutputOnDisk('vercel', appDir)).toMatchObject({ ok: true, missing: [] })
    expect(verifyBuildOutputOnDisk('static', appDir)).toMatchObject({ ok: true, missing: [] })
  })
})

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
})

describe('build output contract on disk', () => {
  // A fixture dist, not another package's build output: this test must pass
  // on a clean tree, in isolation. (SOTA-V06 A-09)
  const appWithBuild = (): string => {
    const appDir = mkdtempSync(join(tmpdir(), 'katalyst-deploy-'))
    mkdirSync(join(appDir, 'dist', 'server'), { recursive: true })
    mkdirSync(join(appDir, 'dist', 'client'), { recursive: true })
    writeFileSync(join(appDir, 'dist', 'server', 'index.js'), '')
    return appDir
  }

  it('a complete build satisfies the node, vercel and static contracts', () => {
    const appDir = appWithBuild()
    for (const target of ['node', 'vercel', 'static'] as const) {
      expect(verifyBuildOutputOnDisk(target, appDir)).toMatchObject({ ok: true, missing: [] })
    }
  })

  it('a client-only build fails the server targets and names the missing entry', () => {
    const appDir = appWithBuild()
    rmSync(join(appDir, 'dist', 'server'), { recursive: true })
    expect(verifyBuildOutputOnDisk('node', appDir)).toMatchObject({
      ok: false,
      missing: ['dist/server/index.js'],
    })
    expect(verifyBuildOutputOnDisk('static', appDir)).toMatchObject({ ok: true })
  })
})

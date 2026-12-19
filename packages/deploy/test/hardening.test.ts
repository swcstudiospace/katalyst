import { describe, expect, it } from '@rstest/core'
import { DeployError, generateDeployFiles, getDeployTarget } from '../src/index'

const APP = { name: 'app', packageName: '@swcstudio/app', dir: 'apps/app' }

describe('deploy hardening (SOTA-V06 A-06, A-08)', () => {
  it('prototype keys are unknown targets, not specs', () => {
    for (const key of ['constructor', '__proto__', 'toString']) {
      expect(() => getDeployTarget(key as never)).toThrow(DeployError)
    }
  })

  it('the node target emits Dockerfile.dockerignore beside the Dockerfile', () => {
    const files = generateDeployFiles('node', APP)
    expect(files['apps/app/Dockerfile.dockerignore']).toContain('node_modules')
    expect(files['apps/app/.dockerignore']).toBeUndefined()
  })

  it('rejects unsafe app info before generating shell-interpolated files', () => {
    expect(() =>
      generateDeployFiles('node', { ...APP, packageName: 'bad name; rm -rf /' }),
    ).toThrow(DeployError)
    expect(() => generateDeployFiles('node', { ...APP, dir: '../escape' })).toThrow(DeployError)
    expect(() => generateDeployFiles('node', { ...APP, port: Number.NaN })).toThrow(DeployError)
  })
})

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

describe('deploy containers run unprivileged (SOTA-V06 A-07)', () => {
  it('the node image builds as root, then runs as the node user in production mode', () => {
    const lines = (generateDeployFiles('node', APP)['apps/app/Dockerfile'] as string).split('\n')
    const build = lines.findIndex((line) => line.startsWith('RUN pnpm --filter'))
    expect(lines.indexOf('ENV NODE_ENV=production')).toBeGreaterThan(build)
    expect(lines.indexOf('USER node')).toBeGreaterThan(build)
    expect(lines.indexOf('USER node')).toBeLessThan(lines.findIndex((l) => l.startsWith('CMD')))
  })

  it('the deno target grants network, env and read only, never --allow-all', () => {
    const files = generateDeployFiles('deno', APP)
    const dockerfile = files['apps/app/Dockerfile.deno'] as string
    const tasks = JSON.parse(files['apps/app/deno.json'] as string) as {
      tasks: { start: string }
    }
    expect(tasks.tasks.start).toBe('deno run --allow-net --allow-env --allow-read server.ts')
    expect(dockerfile).toContain(
      'CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read", "server.ts"]',
    )
    expect(dockerfile).not.toContain('--allow-all')
  })
})

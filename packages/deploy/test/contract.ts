import { describe, expect, it } from '@rstest/core'
import {
  type DeployAppInfo,
  generateDeployFiles,
  getDeployTarget,
  listDeployTargets,
  verifyBuildOutput,
} from '../src/index'

/**
 * The deploy contract suite (SPE-47632): every registered target
 * generates real files for an app and states a build-output
 * contract that verification can pass and fail honestly.
 */
export const TEMPLATE_APP: DeployAppInfo = {
  name: 'start-rsbuild',
  packageName: '@swcstudio/start-rsbuild',
  dir: 'apps/start-rsbuild',
  port: 3000,
}

export function describeDeployContract(name: string): void {
  describe(`deploy contract: ${name}`, () => {
    it('registers exactly the four named targets', () => {
      expect(
        listDeployTargets()
          .map((target) => target.id)
          .sort(),
      ).toEqual(['deno', 'node', 'static', 'vercel'])
    })

    it('every target generates non-empty files referencing the app', () => {
      for (const target of listDeployTargets()) {
        const files = generateDeployFiles(target.id, TEMPLATE_APP)
        const paths = Object.keys(files)
        expect(paths.length).toBeGreaterThan(0)
        for (const content of Object.values(files)) {
          expect(content.trim().length).toBeGreaterThan(0)
        }
        expect(
          paths.every((path) => path.startsWith('apps/start-rsbuild/')),
          `${target.id} paths are app-scoped`,
        ).toBe(true)
      }
    })

    it('the vercel target generates valid JSON with the build wired to the app package', () => {
      const files = generateDeployFiles('vercel', TEMPLATE_APP)
      const parsed = JSON.parse(files['apps/start-rsbuild/vercel.json'] as string) as Record<
        string,
        string
      >
      expect(parsed.buildCommand).toBe('pnpm --filter @swcstudio/start-rsbuild build')
      expect(parsed.outputDirectory).toBe('apps/start-rsbuild/dist')
    })

    it('the node target containerises the custom host on the app port', () => {
      const dockerfile = generateDeployFiles('node', TEMPLATE_APP)[
        'apps/start-rsbuild/Dockerfile'
      ] as string
      expect(dockerfile).toContain('FROM node:24')
      expect(dockerfile).toContain('EXPOSE 3000')
      expect(dockerfile).toContain('server.ts')
    })

    it('verifyBuildOutput passes when outputs exist and names what is missing', () => {
      const all = verifyBuildOutput('node', () => true)
      expect(all).toEqual({ target: 'node', ok: true, missing: [] })
      const partial = verifyBuildOutput('node', (path) => path === 'dist/client')
      expect(partial.ok).toBe(false)
      expect(partial.missing).toEqual(['dist/server/index.js'])
      const staticCheck = verifyBuildOutput('static', (path) => path === 'dist/client')
      expect(staticCheck.ok).toBe(true)
      expect(getDeployTarget('static').requiredOutputs).toEqual(['dist/client'])
    })
  })
}

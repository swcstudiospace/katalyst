import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@rstest/core'
import { CliError } from '../src/errors.js'
import { FRAMEWORK_PACKAGES, frameworkPackageDir } from '../src/framework.js'
import { buildPlan, detectMode, type WriteOp } from '../src/plan.js'
import { parseProjectName } from '../src/validate.js'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const frameworkRoot = resolve(packageRoot, '..', '..')
const templateRoot = join(packageRoot, 'template')

function writeOp(plan: ReturnType<typeof buildPlan>, destRel: string): WriteOp {
  const op = plan.ops.find((candidate) => candidate.destRel === destRel)
  if (!op || op.kind !== 'write') {
    throw new Error(`expected a write op for ${destRel}`)
  }
  return op
}

describe('detectMode', () => {
  it('treats a target outside the framework repo as external', () => {
    expect(detectMode('/tmp/somewhere/demo-app', frameworkRoot, 'demo-app')).toBe('external')
  })

  it('treats apps/<name> inside the framework repo as workspace', () => {
    expect(detectMode(join(frameworkRoot, 'apps', 'demo-app'), frameworkRoot, 'demo-app')).toBe(
      'workspace',
    )
  })

  it('refuses the framework root itself', () => {
    expect(() => detectMode(frameworkRoot, frameworkRoot, 'demo-app')).toThrow(CliError)
  })

  it('refuses an in-repo target outside apps/ or packages/ (pnpm would never see it)', () => {
    expect(() => detectMode(join(frameworkRoot, 'demo-app'), frameworkRoot, 'demo-app')).toThrow(
      /--dir apps\/demo-app/,
    )
  })
})

describe('buildPlan — external (sibling project)', () => {
  const parts = parseProjectName('demo-app')
  const targetDir = '/tmp/somewhere/demo-app'
  const plan = buildPlan({ parts, targetDir, frameworkRoot, templateRoot })

  it('lays out a mini-monorepo: root wiring + app under apps/', () => {
    expect(plan.mode).toBe('external')
    expect(plan.appDir).toBe(join(targetDir, 'apps', 'demo-app'))
    const dests = plan.ops.map((op) => op.destRel)
    for (const expected of [
      'package.json',
      'turbo.json',
      'biome.json',
      'pnpm-workspace.yaml',
      '.gitignore',
      'README.md',
      'apps/demo-app/package.json',
      'apps/demo-app/emp-config.ts',
      'apps/demo-app/deno.json',
      'apps/demo-app/src/pages/MultithreadingPage.tsx',
      'apps/demo-app/tests/multithreading.test.tsx',
    ]) {
      expect(dests).toContain(expected)
    }
  })

  it('never plans a write outside the project root', () => {
    for (const op of plan.ops) {
      expect(op.destRel.startsWith('..')).toBe(false)
      expect(op.destRel.startsWith('/')).toBe(false)
    }
  })

  it('generates the app manifest with file: specs that resolve to the real framework packages', () => {
    const manifest = JSON.parse(writeOp(plan, 'apps/demo-app/package.json').content) as {
      name: string
      dependencies: Record<string, string>
    }
    expect(manifest.name).toBe('demo-app')
    for (const pkg of FRAMEWORK_PACKAGES) {
      const spec = manifest.dependencies[pkg.name]
      expect(spec).toMatch(/^file:\//)
      const resolved = resolve(plan.appDir, (spec as string).slice('file:'.length))
      expect(resolved).toBe(frameworkPackageDir(frameworkRoot, pkg))
    }
    // Non-framework pins pass through untouched from the template.
    expect(manifest.dependencies['@empjs/share']).toBe('4.0.1')
    expect(manifest.dependencies.react).toBe('18.2.0')
  })

  it('names the workspace root so it cannot collide with the app', () => {
    const root = JSON.parse(writeOp(plan, 'package.json').content) as { name: string }
    expect(root.name).toBe('demo-app-workspace')
  })

  it('pins overrides for every framework package in the generated pnpm-workspace.yaml', () => {
    const yaml = writeOp(plan, 'pnpm-workspace.yaml').content
    expect(yaml).toContain('overrides:')
    for (const pkg of FRAMEWORK_PACKAGES) {
      expect(yaml).toContain(`"${pkg.name}": "file:${frameworkPackageDir(frameworkRoot, pkg)}"`)
    }
    // The template's own workspace settings survive generation.
    expect(yaml).toContain('allowBuilds:')
  })

  it('copies the Geist fonts as binary ops (byte-identical, no substitution)', () => {
    const font = plan.ops.find((op) => op.destRel.endsWith('Geist-Regular.woff2'))
    expect(font?.kind).toBe('copy')
    if (font?.kind === 'copy') {
      expect(font.binary).toBe(true)
    }
  })
})

describe('buildPlan — workspace (inside the framework monorepo)', () => {
  const parts = parseProjectName('@swcstudio/portfolio')
  const targetDir = join(frameworkRoot, 'apps', 'portfolio')
  const plan = buildPlan({ parts, targetDir, frameworkRoot, templateRoot })

  it('writes only the app tree — no root wiring', () => {
    expect(plan.mode).toBe('workspace')
    expect(plan.appDir).toBe(targetDir)
    const dests = plan.ops.map((op) => op.destRel)
    expect(dests).toContain('package.json')
    expect(dests).toContain('src/pages/MultithreadingPage.tsx')
    expect(dests).not.toContain('turbo.json')
    expect(dests).not.toContain('biome.json')
  })

  it('keeps framework specs at workspace:* and uses the scoped name', () => {
    const manifest = JSON.parse(writeOp(plan, 'package.json').content) as {
      name: string
      dependencies: Record<string, string>
    }
    expect(manifest.name).toBe('@swcstudio/portfolio')
    for (const pkg of FRAMEWORK_PACKAGES) {
      expect(manifest.dependencies[pkg.name]).toBe('workspace:*')
    }
  })
})

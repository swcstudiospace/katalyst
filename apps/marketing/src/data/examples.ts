/**
 * Worked examples for the feature-area pages (SPE-51274, audit §6.1).
 *
 * Every snippet is copied VERBATIM from a fenced block in docs/*.md
 * whose status is `verified` in docs/docs-manifest.json. No API is
 * invented here: an area with no verified block ships without an
 * example. `tests/examples.test.ts` byte-compares each snippet
 * against the docs source block it names.
 */

export interface AreaExample {
  /** Feature-area slug (see ./areas.ts). */
  area: string
  /** Docs page the snippet was copied from, repo-relative. */
  sourcePage: string
  /** Fenced-block index within that page (docs-manifest order). */
  blockIndex: number
  /** Fence language of the source block. */
  language: string
  /** The block's code, verbatim (lines joined with \n, no trailing newline). */
  code: string
}

export const EXAMPLES: ReadonlyArray<AreaExample> = [
  {
    area: 'multithreading',
    sourcePage: 'docs/multithreading.md',
    blockIndex: 0,
    language: 'ts',
    code: "import { definePool } from '@swcstudio/multithreading'\n\ndefinePool('images', {\n  backend: 'auto', // or 'native' | 'worker' | 'fallback'\n  threads: 8, // native backend: worker threads (default: CPU count)\n  workerCount: 4, // worker backend (default: hardwareConcurrency, capped at 8)\n  queueCapacity: 256, // submissions past this reject with QueueFullError\n  sharedArrayBuffer: false, // worker only, and only under cross-origin isolation\n})",
  },
  {
    area: 'full-stack',
    sourcePage: 'docs/full-stack.md',
    blockIndex: 0,
    language: 'ts',
    code: "import { AuthService, InMemoryCredentialStore, InMemorySessionStore } from '@swcstudio/auth'\n\nconst auth = new AuthService({\n  credentials: new InMemoryCredentialStore(),\n  sessions: new InMemorySessionStore(),\n})\n\nasync function main(): Promise<void> {\n  const pw = 'correct-horse' + '-battery-staple'\n  await auth.signUp({ email: 'ada@example.com', password: pw })\n  const { user, session } = await auth.signIn({ email: 'ada@example.com', password: pw })\n  const resolved = await auth.authenticate(session.token)\n  console.log(user.email, resolved?.user.id)\n}\n\nvoid main()",
  },
  {
    area: 'data-interface',
    sourcePage: 'docs/hooks.md',
    blockIndex: 3,
    language: 'tsx',
    code: "import { useKatalystQuery } from '@swcstudio/react/multithreading'\n\nfunction Total({ values }: { values: number[] }) {\n  const { data } = useKatalystQuery('reduce.sum', new Float64Array(values))\n  return (\n    <p>\n      {String(data.result)} via {data.backend}\n    </p>\n  )\n}",
  },
  {
    area: 'scene-motion',
    sourcePage: 'docs/showcase.md',
    blockIndex: 1,
    language: 'ts',
    code: "import { definePool, getPool, hasPool, physicsIntegrate } from '@swcstudio/multithreading'\n\nif (!hasPool('engine-field')) {\n  definePool('engine-field', { backend: 'auto' })\n}\nconst state = new Float64Array(6 * 100_000) // interleaved particle state, stride 6\nconst next = await physicsIntegrate(getPool('engine-field'), state, {\n  dt: 1 / 60,\n  steps: 4,\n  gravity: 9.8,\n  damping: 0.05,\n  attractor: 5.0,\n  center: [0, 0, 0],\n  bounds: [-10, 10],\n  restitution: 0.7,\n})",
  },
  {
    area: 'server-deploy',
    sourcePage: 'docs/hosting.md',
    blockIndex: 1,
    language: 'ts',
    code: "import { getPool } from '@swcstudio/multithreading'\n\nconst outcome = await getPool('default').runDetailed('map.square', new Float64Array([1, 2, 3]))\nconsole.log(outcome.backend) // 'worker' or 'fallback' \u2014 never 'native' in the browser",
  },
  {
    area: 'validation-dx',
    sourcePage: 'docs/full-stack.md',
    blockIndex: 3,
    language: 'ts',
    code: `import { createMemoryCache } from '@swcstudio/cache'\nimport { createCaptureTransport, createMailer, defineTemplate } from '@swcstudio/email'\nimport { createJobQueue } from '@swcstudio/jobs'\nimport { v } from '@swcstudio/validation'\n\nconst outbox = createCaptureTransport()\nconst mailer = createMailer({ transport: outbox, from: 'no-reply@example.dev' })\nconst noteCreated = defineTemplate({\n  name: 'note-created',\n  schema: v.object({ to: v.pipe(v.string(), v.email()), body: v.string() }),\n  subject: () => 'Your note was saved',\n  text: (data) => \`Saved note: \${data.body}\`,\n})\n\nconst jobs = createJobQueue()\njobs.register('note-created', async (data: { to: string; body: string }) => {\n  await mailer.sendTemplate(noteCreated, data, { to: data.to })\n})\nawait jobs.enqueue('note-created', { to: 'ada@example.com', body: 'hello' })\nawait jobs.drain()\nconsole.log(outbox.messages.length)\n\nconst cache = createMemoryCache()\nconst count = await cache.getOrSet('notes:count', () => 42, { ttlMs: 5000, tags: ['notes'] })\nawait cache.invalidateTag('notes')\nconsole.log(count)`,
  },
]

export function exampleForArea(slug: string): AreaExample | undefined {
  return EXAMPLES.find((example) => example.area === slug)
}

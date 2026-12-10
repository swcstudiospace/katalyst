import { writeFileSync } from 'node:fs'

const declaration = `const serverEntry: { fetch: (request: Request) => Promise<Response> }
export default serverEntry
`
writeFileSync(new URL('./dist/server/index.d.ts', import.meta.url), declaration)

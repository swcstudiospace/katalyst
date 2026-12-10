// Typing for the Rsbuild-built Start server entry — a build artifact
// (git-ignored dist/). Declared by its resolved specifier because
// ambient module names cannot use wildcards in the middle; the path
// stays valid from any checkout location (only the root segment varies).
// The relative-specifier form is declared too: `host.ts` imports
// './dist/server/index.js', and ambient patterns do not reliably match
// relative specifiers against absolute resolved paths (TS7016 on
// toolchains that resolve the .js first) — both forms name the same
// built entry.
declare module '*/apps/start-rsbuild/dist/server/index.js' {
  const serverEntry: { fetch: (request: Request) => Promise<Response> }
  export default serverEntry
}

declare module './dist/server/index.js' {
  const serverEntry: { fetch: (request: Request) => Promise<Response> }
  export default serverEntry
}

// Test double for the "#tanstack-start-server-fn-resolver" virtual
// module, which the Start compiler generates from the server
// functions it discovers. The spike has no compiler, so HTTP
// server-function calls by ID cannot resolve; server functions
// invoked server-side during SSR (the route loader path) execute
// their handlers directly and never consult this resolver.
export async function getServerFnById(): Promise<never> {
  throw new Error(
    'server-fn resolver is a bundler-plugin virtual module and is not available in the spike test doubles',
  )
}

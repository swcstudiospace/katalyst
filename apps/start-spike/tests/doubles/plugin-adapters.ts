// Test double for the "#tanstack-start-plugin-adapters" virtual
// module, which only the bundler plugin generates. No serialization
// adapters are registered in the spike app.
export const hasPluginAdapters = false
export const pluginSerializationAdapters: Array<unknown> = []

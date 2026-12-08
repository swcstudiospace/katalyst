import { createStart } from '@tanstack/react-start'

// The app's Start instance. The bundler plugin normally aliases
// "#tanstack-start-entry" to this file; the spike's Rstest config
// reproduces that alias with test doubles (tests/doubles/).
export const startInstance = createStart(() => ({}))

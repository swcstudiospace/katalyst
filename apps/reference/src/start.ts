import { createStart } from '@tanstack/react-start'
import { requestContextMiddleware } from './middleware'

// The app's Start instance. The bundler plugin normally aliases
// "#tanstack-start-entry" to this file; the spike's Rstest config
// reproduces that alias with test doubles (tests/doubles/).
// Template wiring (SPE-47622): request middleware composes here —
// requestContextMiddleware wraps every request the server handles.
export const startInstance = createStart(() => ({
  requestMiddleware: [requestContextMiddleware],
}))

import { afterEach } from '@rstest/core'
import { cleanup, configure } from '@testing-library/react'

// Under heavy CPU load the default 1000 ms findBy* budget races React's
// Suspense retry throttle (a 300 ms module-global); give async queries a
// realistic budget (10 s (SOTA-V06 F-01, the recorded @swcstudio/react flake).
configure({ asyncUtilTimeout: 10_000 })

afterEach(() => {
  cleanup()
})

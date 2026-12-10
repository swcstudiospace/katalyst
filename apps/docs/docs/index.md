---

title: Katalyst
description: Isomorphic multithreaded compute for React — one pool interface over native, worker, and fallback backends.
---

# Katalyst

One pool interface over three backends: a native rayon pool on the server,
a Web Worker pool running the same Rust kernels as WASM in the browser, and a
pure-TS fallback that keeps kernel semantics on the caller's thread.

- New here? Start with [Getting Started](./getting-started).
- Running kernels from components? Read [Hooks](./hooks).
- How execution is routed? See [Multithreading](./multithreading).
- Sharing pools by name? See [Pools](./pools).
- What lives where? See [Ecosystem](./ecosystem).
- Where each backend runs? See [Hosting](./hosting).

```ts
import { getPool } from '@swcstudio/multithreading'

const pool = getPool('default')
const total = await pool.run('reduce.sum', new Float64Array([1, 2, 3]))
```

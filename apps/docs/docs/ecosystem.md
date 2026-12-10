---

title: Ecosystem
description: The workspace packages around the multithreading core.
---

# Ecosystem

| Package                      | What it is                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@swcstudio/core`            | Framework core the example app and templates build on.                                                    |
| `@swcstudio/react`           | React bindings: [`useKatalyst`](./hooks), `useKatalystQuery`, [`PoolsProvider`](./pools), and friends.    |
| `@swcstudio/multithreading`  | The isomorphic pool interface: `Pool`, backends, kernels, and the named-pool registry.                    |
| `@swcstudio/ai`              | AI package (v0.2).                                                                                        |
| `@swcstudio/brand`           | Brand source of truth: logo artwork, derived icons/lockups, and tokens (`#10b050` on `#1d1e22`, Anybody). |
| `@swcstudio/create-katalyst` | Project scaffolder (`create-katalyst <name>`), dogfooded from this repo's own templates.                  |

In v0.2 the packages are workspace-private (`workspace:*`), so versions move
together at `0.1.0` (brand at `0.2.0`) rather than through a registry. The
[Getting Started](./getting-started) guide shows how apps depend on them.

The Rust kernel core under `@swcstudio/multithreading` defines kernel
semantics once (ids such as `map.square` and `reduce.sum`, versions,
parameter shapes, error behaviour); every backend mirrors them.

# @swcstudio/validation

The framework's validation surface: one Standard Schema v1 validator
for client, server and Deno. Valibot 1.6.0 sits behind the surface,
adopted on the measured criteria in
[`.planning/research/VALIDATOR-SPIKE.md`](../../.planning/research/VALIDATOR-SPIKE.md)
(Standard Schema native, accepted by TanStack Form and TanStack Start
with no adapter, identical Node/Deno behaviour, ~20× smaller bundle
than the alternative for a representative schema).

The surface speaks Standard Schema types, never the underlying
library's, so the validator stays replaceable:

```ts
import { parse, v, validate } from '@swcstudio/validation'

export const personSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, 'Name is required')),
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  age: v.pipe(v.number(), v.minValue(18, 'Must be at least 18')),
})

const result = await validate(personSchema, input) // { success, data | issues }
const person = await parse(personSchema, input) // typed value, or throws ValidationError
```

Because the schemas are Standard Schema v1, they drop straight into
the places the stack already validates:

- **TanStack Form** — pass a schema as a field or form `validators`
  entry; form-core validates through `~standard` with no adapter.
- **TanStack Start server functions** — pass a schema as a server
  function's `inputValidator`; Start validates through `~standard`
  before the handler runs.
- **Deno** — the same schemas validate identically; the package's
  contract suite runs under Deno in CI (`deno/contract.ts`).

## Contract

`test/cases.ts` is the canonical case table. The Rstest suite (Node)
and the Deno script run exactly those cases and must agree on
verdicts and issue paths; the client leg is the same schema shape
exercised through TanStack Form in `apps/example`
(`tests/form.test.tsx`). A disagreement in any runtime is a defect.

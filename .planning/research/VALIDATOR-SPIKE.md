# Validator spike — Zod vs Valibot (SPE-47621, v0.4 Phase 1)

Binary-evidence spike for the shared Standard Schema validator adoption
(plan U1.2). Candidates measured at the versions current on the spike
date: **Zod 4.6.7** and **Valibot 1.6.0**. Scratch harness lived in
`/tmp/vspike` (not committed); the measurements below are its output,
reproduced verbatim.

## Method

One representative schema in both libraries — the showcase person shape
(`name`: string min length 1, `email`: email format, `age`: number
min 18) — exercised four ways:

1. **Standard Schema compatibility** — does the schema object expose
   `~standard` (version, vendor, `validate`), and does
   `~standard.validate` return the spec result shape?
2. **TanStack Form adapter** — does the workspace's
   `@tanstack/react-form` 1.33.6 accept the schema as a field/form
   validator with no adapter package?
3. **Deno behaviour** — the same validate calls run under Deno 2.9.6
   (`npm:` specifiers) and under Node 24.18.0; verdicts and issue paths
   compared.
4. **Bundle size** — the representative schema bundled with the repo's
   own Rspack 2.2.1 (production mode, minified, module output);
   minified and gzip byte counts compared.

## Measurements

### 1. Standard Schema compatibility — TIE

Both schemas expose `~standard` v1 at runtime:

```text
zod: standard.version=1 vendor=zod
valibot: standard.version=1 vendor=valibot
```

Both return spec-shaped results from `~standard.validate` (success
value, or issues with `path` arrays).

### 2. TanStack Form adapter — TIE

`@tanstack/form-core` 1.33.6 (the engine under
`@tanstack/react-form` 1.33.6) depends on `@standard-schema/spec`
1.1.0, and its `FieldValidateOrFn` / form validator types accept a
`StandardSchemaV1` directly — no adapter package exists or is needed
for either candidate. TanStack Start's server-function validator is
the same story: `createServerFn` checks `"~standard" in validator`
and calls `validator["~standard"].validate(input)`
(start-client-core 1.170.40, `createServerFn.js`).

### 3. Deno behaviour — TIE

Identical verdicts and identical issue paths on both runtimes:

```text
Node  zod valid:     {"ok":true,"paths":[]}
Node  zod invalid:   {"ok":false,"paths":["name","email","age"]}
Node  valibot valid: {"ok":true,"paths":[]}
Node  valibot invalid: {"ok":false,"paths":["name","email","age"]}
Deno  zod valid:     SUCCESS paths=[]
Deno  zod invalid:   FAIL paths=["name","email","age"]
Deno  valibot valid: SUCCESS paths=[]
Deno  valibot invalid: FAIL paths=["name","email","age"]
```

### 4. Bundle size — VALIBOT, decisively

Representative schema (object with the three checks above), Rspack
production bundle of the schema module alone:

| Candidate     | Minified |     Gzip |
| ------------- | -------: | -------: |
| Zod 4.6.7     | 81,779 B | 23,471 B |
| Valibot 1.6.0 |  3,984 B |  1,560 B |

Valibot is ~20× smaller minified (~15× gzip) for the same schema —
the pipe/tree-shaken design only ships the checks used, while Zod's
core parses as one unit at this schema size.

## Verdict

**ADOPT Valibot 1.6.0** behind `@swcstudio/validation`. Three of the
four criteria tie exactly (both are first-class Standard Schema v1
libraries, both are natively accepted by TanStack Form and TanStack
Start, both behave identically under Node and Deno); the fourth —
bundle size, the criterion that lands in every visitor's browser on
every form — is a 20× Valibot win. Zod 4.6.7 is rejected on that
measurement, not on capability.

Consequences:

- `@swcstudio/validation` pins `valibot` 1.6.0 and
  `@standard-schema/spec` 1.1.0 exactly (repo pin discipline).
- The framework surface never names Valibot types in its own
  signatures — it speaks `StandardSchemaV1` — so the validator stays
  replaceable behind the surface (the same exit-ramp discipline as
  the AI facade).
- Cross-runtime sameness is not asserted from this spike alone: the
  adopted package carries a contract suite (SPE-47621) that runs the
  same cases in Node (Rstest), in the browser-shaped client path
  (TanStack Form in the example app) and under Deno, and must agree
  on verdicts and issue paths in all three.

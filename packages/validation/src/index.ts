import type { StandardSchemaV1 } from '@standard-schema/spec'

export type { StandardSchemaV1 } from '@standard-schema/spec'
/**
 * The framework's validation surface (SPE-47621). One Standard Schema
 * validator for client, server and Deno: Valibot 1.6.0, adopted on the
 * measured criteria in .planning/research/VALIDATOR-SPIKE.md (Standard
 * Schema v1 native, TanStack Form/Start accept it with no adapter,
 * identical Node/Deno behaviour, ~20x smaller bundle than Zod for the
 * representative schema).
 *
 * This surface speaks Standard Schema types, never Valibot's own, in
 * its signatures — the builders are re-exported as the `v` namespace,
 * and any Standard Schema v1 schema (from any conforming library) can
 * flow through `validate` / `parse`. The validator stays replaceable
 * behind this surface.
 */
export * as v from 'valibot'

/** A Standard Schema v1 schema: the only schema type this surface names. */
export type Schema<TOutput, TInput = TOutput> = StandardSchemaV1<TInput, TOutput>

/** One validation issue, in the Standard Schema wire shape. */
export type SchemaIssue = StandardSchemaV1.Issue

/** The output type a schema produces. */
export type SchemaOutput<S extends StandardSchemaV1> = StandardSchemaV1.InferOutput<S>

/** Discriminated result of `validate` — issues are never thrown here. */
export type ValidationResult<TOutput> =
  | { success: true; data: TOutput }
  | { success: false; issues: ReadonlyArray<SchemaIssue> }

/**
 * Dotted path for an issue (`address.city`, `items[0]` segments join
 * with dots; array indices stay readable as `items.0`). Empty string
 * for a root-level issue.
 */
export function issuePath(issue: SchemaIssue): string {
  return (issue.path ?? [])
    .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
    .join('.')
}

const REDACTED_VALUE = '[redacted]'

/** Fields Valibot attaches to issues beyond the Standard Schema shape. */
interface RawIssue extends StandardSchemaV1.Issue {
  input?: unknown
  received?: unknown
}

function scrubMessage(message: string, input: unknown): string {
  if (input === undefined || input === null) {
    return message
  }
  const candidates = new Set<string>()
  if (typeof input === 'string') {
    candidates.add(input)
    candidates.add(JSON.stringify(input))
  } else {
    if (typeof input !== 'object') {
      candidates.add(String(input))
    }
    try {
      const json = JSON.stringify(input)
      if (json) {
        candidates.add(json)
      }
    } catch {
      // Non-serialisable inputs cannot be scrubbed by text; the raw
      // value is dropped from the issue regardless.
    }
  }
  let out = message
  for (const candidate of candidates) {
    if (candidate.length > 0) {
      out = out.split(candidate).join(REDACTED_VALUE)
    }
  }
  return out
}

/**
 * Strip the received-value fields Valibot attaches to issues and
 * scrub any echo of the input from the message, so a validation
 * error never carries the value it rejects (SOTA-V06 A-01).
 */
export function sanitizeIssue(issue: SchemaIssue): SchemaIssue {
  const raw = issue as RawIssue
  const clean: StandardSchemaV1.Issue = {
    message: scrubMessage(issue.message, raw.input),
  }
  if (issue.path !== undefined) {
    clean.path = issue.path
  }
  return clean
}

/** Thrown by `parse` — carries the sanitised issue list, values excluded. */
export class ValidationError extends Error {
  readonly issues: ReadonlyArray<SchemaIssue>

  constructor(issues: ReadonlyArray<SchemaIssue>) {
    const sanitized = issues.map(sanitizeIssue)
    super(
      sanitized
        .map((issue) => {
          const path = issuePath(issue)
          return path ? `${path}: ${issue.message}` : issue.message
        })
        .join('; '),
    )
    this.name = 'ValidationError'
    this.issues = sanitized
  }
}

/**
 * Validate an untrusted value against any Standard Schema v1 schema.
 * Async because the spec allows async validators; sync schemas resolve
 * in the same tick's microtask queue.
 */
export async function validate<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
): Promise<ValidationResult<StandardSchemaV1.InferOutput<S>>> {
  const result = await schema['~standard'].validate(value)
  if (result.issues) {
    return { success: false, issues: result.issues.map(sanitizeIssue) }
  }
  return { success: true, data: result.value }
}

/** Validate and return the typed value, or throw `ValidationError`. */
export async function parse<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
): Promise<StandardSchemaV1.InferOutput<S>> {
  const result = await validate(schema, value)
  if (!result.success) {
    throw new ValidationError(result.issues)
  }
  return result.data
}

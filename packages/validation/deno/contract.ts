import { issuePath, validate } from '../src/index.ts'
import { contractCases, personSchema } from '../test/cases.ts'

/**
 * Deno leg of the cross-runtime contract (SPE-47621): runs the exact
 * cases from test/cases.ts through the framework surface under Deno
 * and fails the process on any disagreement with the expected verdicts
 * or issue paths. Run via the package's `test` script (and therefore
 * in CI) — exit 0 is the receipt.
 */
let failures = 0
for (const contractCase of contractCases) {
  const result = await validate(personSchema, contractCase.input)
  const paths = result.success ? [] : result.issues.map(issuePath)
  const ok =
    result.success === contractCase.success &&
    JSON.stringify(paths) === JSON.stringify(contractCase.paths)
  console.log(`${ok ? 'PASS' : 'FAIL'} deno contract: ${contractCase.name}`)
  if (!ok) {
    failures += 1
    console.log(
      `  expected success=${contractCase.success} paths=${JSON.stringify(contractCase.paths)}`,
    )
    console.log(`  received success=${result.success} paths=${JSON.stringify(paths)}`)
  }
}
if (failures > 0) {
  throw new Error(`${failures} Deno contract case(s) failed`)
}
console.log(`deno contract: ${contractCases.length}/${contractCases.length} cases agree`)

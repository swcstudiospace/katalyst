/**
 * Programmatic API for @swcstudio/create-katalyst. The bin
 * (src/cli.ts) is a thin shell over these functions; tests and
 * tooling can drive the same validation, planning and scaffold
 * logic without a process boundary.
 */
export { type CliOptions, parseArgs, USAGE } from './args.js'
export { CliError, ScaffoldError } from './errors.js'
export {
  assertFrameworkRoot,
  defaultFrameworkRoot,
  FRAMEWORK_PACKAGES,
  type FrameworkPackage,
  frameworkPackageDir,
  packageRoot,
} from './framework.js'
export {
  type BuildPlanRequest,
  buildPlan,
  type CopyOp,
  detectMode,
  NAME_PLACEHOLDER,
  type PlanOp,
  type ScaffoldMode,
  type ScaffoldPlan,
  type WriteOp,
} from './plan.js'
export { canPrompt, promptForName } from './prompts.js'
export {
  prepareTargetDir,
  type ScaffoldOptions,
  type ScaffoldResult,
  scaffoldProject,
} from './scaffold.js'
export {
  assertInsideRoot,
  assertTargetUsable,
  type ProjectNameParts,
  parseProjectName,
  resolveTargetDir,
} from './validate.js'

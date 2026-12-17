/**
 * `@swcstudio/scene` — the Katalyst showcase scene.
 *
 * The core entry is renderer-free: the pooled cube field
 * (`CubeField`, stepped by `physics.integrate` through the named
 * pool `showcase-field`), the formation system, and the HUD
 * telemetry formatting. The three.js rig lives behind
 * `@swcstudio/scene/scene`; the React mount (stage + HUD + controls)
 * behind `@swcstudio/scene/react`.
 */

export type { CubeBeatResult, CubeTelemetry, FieldBackend } from './cubeField'
export {
  applyImpulse,
  CUBE_PARAMS,
  CubeField,
  clampCubeCount,
  clampSpeeds,
  DEFAULT_CUBE_COUNT,
  ensureShowcasePool,
  FIELD_STEPS,
  IMPULSE_MAX_ADD,
  LOW_POWER_CUBE_COUNT,
  MAX_CUBE_COUNT,
  MAX_PENDING_IMPULSES,
  MAX_SPEED,
  MORPH_BEATS,
  makeInitialCubeState,
  readShowcasePoolStats,
  SHOWCASE_POOL_NAME,
  STEER_DAMPING,
  STEER_GAIN,
  steerTowardTargets,
} from './cubeField'
export { clampFinite, finiteOr } from './finite'
export type { FormationName } from './formations'
export {
  blendTargets,
  FORMATION_SEQUENCE,
  formationTargets,
  makeRng,
} from './formations'
export type { HudNotes } from './telemetry'
export {
  backendLabel,
  controlsLive,
  emptyHudNotes,
  failureNote,
  formatPoolStats,
  formatStepMs,
  formatThreads,
  recoveredNotes,
  standingNote,
  visibleNote,
} from './telemetry'

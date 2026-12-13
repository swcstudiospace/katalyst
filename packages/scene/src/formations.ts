/**
 * Cube-field formations (SPE-47635).
 *
 * A formation is a set of target positions — one `[x, y, z]` per cube
 * — inside the field's physics bounds (±10, with margin). The cube
 * field steers its bodies toward the active formation's targets
 * while `physics.integrate` integrates their motion, so a formation
 * change is a physical morph, not a teleport: cubes fly from the old
 * shape to the new one under the same forces as everything else.
 *
 * Every formation is deterministic (seeded LCG, the bench/field
 * family), so a given count + seed always produces the same targets —
 * the property the unit tests and the browser proof rely on.
 */

export type FormationName = 'orbit' | 'ring' | 'grid' | 'scatter'

/** The default scrub sequence: the order the default page cycles through. */
export const FORMATION_SEQUENCE: readonly FormationName[] = ['orbit', 'ring', 'grid', 'scatter']

/** Deterministic LCG in [0, 1) — the same family as the bench and the v0.2 field. */
export function makeRng(seed: number): () => number {
  let state = seed >>> 0
  return (): number => {
    state = (state * 1664525 + 1013904223) >>> 0
    // Divide by 2^32, not 2^32 − 1: state can be exactly 0xffffffff,
    // and the [0, 1) contract is load-bearing — gridTargets feeds
    // the result to floor(rng() * (i + 1)) as a shuffle index, where
    // a 1.0 would index one past the end.
    return state / 0x100000000
  }
}

function orbitTargets(count: number, rng: () => number): Float64Array {
  // Spherical shell, radius 6..9 — the CUBE-FIELD-BENCH formation.
  const out = new Float64Array(count * 3)
  for (let i = 0; i < count; i++) {
    let x = 0
    let y = 0
    let s = 0
    do {
      x = rng() * 2 - 1
      y = rng() * 2 - 1
      s = x * x + y * y
    } while (s >= 1)
    // Marsaglia: for (x, y) uniform in the unit disk with
    // s = x² + y², the point (2x√(1−s), 2y√(1−s), 1−2s) lies
    // exactly on the unit sphere — so the radius is exactly r.
    const r = 6 + rng() * 3
    const m = 2 * Math.sqrt(1 - s) * r
    out[i * 3] = x * m
    out[i * 3 + 1] = y * m
    out[i * 3 + 2] = (1 - 2 * s) * r
  }
  return out
}

function ringTargets(count: number, rng: () => number): Float64Array {
  // Flat torus band in the XZ plane, gentle three-wave undulation.
  const out = new Float64Array(count * 3)
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.05
    const radius = 7.2 + (rng() - 0.5) * 1.1
    out[i * 3] = Math.sin(angle) * radius
    out[i * 3 + 1] = Math.sin(angle * 3) * 0.45 + (rng() - 0.5) * 0.5
    out[i * 3 + 2] = Math.cos(angle) * radius
  }
  return out
}

function gridTargets(count: number, rng: () => number): Float64Array {
  // Cubic lattice, centred on the origin. Indices are
  // deterministically shuffled so the morph does not sweep the
  // lattice in scan order. The spacing adapts to the count: a fixed
  // 1.6 spacing spans ±20 at the shipped 16,000 cubes — far outside
  // the physics bounds (±10), where the kernel bounce would fight
  // the steering forever and the grid could never form. The span is
  // capped at ±9.5 (the bounds margin the tests assert), so the
  // lattice fits at every count; below ~1,700 cubes the full 1.6
  // spacing applies unchanged.
  const side = Math.ceil(Math.cbrt(count))
  const spacing = side > 1 ? Math.min(1.6, 19 / (side - 1)) : 0
  const out = new Float64Array(count * 3)
  const order = Array.from({ length: count }, (_, i) => i)
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = order[i] as number
    order[i] = order[j] as number
    order[j] = tmp
  }
  const half = ((side - 1) * spacing) / 2
  for (let n = 0; n < count; n++) {
    const cell = order[n] as number
    const gx = cell % side
    const gy = Math.floor(cell / side) % side
    const gz = Math.floor(cell / (side * side))
    out[n * 3] = gx * spacing - half
    out[n * 3 + 1] = gy * spacing - half
    out[n * 3 + 2] = gz * spacing - half
  }
  return out
}

function scatterTargets(count: number, rng: () => number): Float64Array {
  // Uniform fill of the stage volume, kept inside the physics
  // bounds with margin so the bounce stays a rare event.
  const out = new Float64Array(count * 3)
  for (let i = 0; i < count; i++) {
    out[i * 3] = (rng() * 2 - 1) * 8.5
    out[i * 3 + 1] = (rng() * 2 - 1) * 5
    out[i * 3 + 2] = (rng() * 2 - 1) * 8.5
  }
  return out
}

/** Target positions (`count × 3`) for a formation. Deterministic per seed. */
export function formationTargets(name: FormationName, count: number, seed = 0x5eed): Float64Array {
  const rng = makeRng(seed)
  switch (name) {
    case 'orbit':
      return orbitTargets(count, rng)
    case 'ring':
      return ringTargets(count, rng)
    case 'grid':
      return gridTargets(count, rng)
    case 'scatter':
      return scatterTargets(count, rng)
  }
}

/** Linear blend of two same-length target arrays; `t` is clamped to 0..1. */
export function blendTargets(a: Float64Array, b: Float64Array, t: number): Float64Array {
  const clamped = Math.max(0, Math.min(1, t))
  const out = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const av = a[i] as number
    out[i] = av + ((b[i] as number) - av) * clamped
  }
  return out
}

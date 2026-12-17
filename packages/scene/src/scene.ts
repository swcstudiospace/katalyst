/**
 * Showcase scene rig (SPE-47635, rebuilt SPE-48688/v0.5.0, upgraded
 * SPE-48688 v0.5.1): the Katalyst Engine — a catalytic lattice:
 * three nested wireframe cube shells counter-rotating around an
 * octahedral catalyst core, their 32 vertices standing for the
 * pool's worker threads (lit by measured pool load through
 * `setVertexLoad`), with the pooled cube field streaming through
 * the lattice as job cubes whose per-cube matrices are written
 * from the interleaved `physics.integrate` state the
 * `showcase-field` pool steps (see `cubeField.ts`).
 *
 * This object is deliberately NOT the spectrumwebco-marketing
 * engine (no rotors, pistons, chassis, crown): the 2026-12-14
 * HITL ruling picked the Catalytic Lattice as the distinct
 * Katalyst Engine identity. A catalyst burst (page click →
 * `pulse()`) flares the core and spins the shells up briefly,
 * decaying back to the scroll-driven state.
 *
 * Motion structure follows the motion-playbook stage recipe
 * (06-threejs-stages) as Spectrum's viewport does: a real
 * WebGLRenderer is constructed directly (the mount's throwaway
 * probe canvas has already reported a usable context/precision
 * before this module loads — construction failure here is a
 * second signal), shader programs
 * compile via `compileAsync` + a culling-off prewarm render
 * before the first visible frame, and the camera is a rig —
 * orbit → drift → pitch → dolly → camera, one animated property
 * per group. Scroll chapters pose orbit/pitch/dist (and the
 * lattice's own scale/tilt); the intro settles dolly; pointer
 * lean drives drift only. Named anchors on the core and shells
 * project to screen (`projectAnchors`) so DOM labels can follow
 * the model. A pointer-down also drops an expanding ping ring
 * at the picked field point.
 *
 * House rules (motion-playbook): reached only through a dynamic
 * `import()` after first paint; instancing for every repeated
 * solid (one draw call for the whole cube field); pixel ratio
 * fixed at min(devicePixelRatio, 2) for the whole visit — never
 * lowered from frame timing; `compileAsync` + prewarm before
 * the first visible frame; nothing rendered while hidden. All
 * ambient motion integrates an accumulated clock inside
 * `update()` (never absolute `timeSec`), so an idle-slept mount
 * resumes exactly where it stopped instead of jumping.
 */

import * as THREE from 'three'
import { clampCubeCount, readShowcasePoolStats } from './cubeField'
import { finiteOr } from './finite'
import { makeRng } from './formations'

/** Brand: charcoal stage ground (#1d1e22, packages/ui tokens). */
export const CHARCOAL = 0x1d1e22
/** Brand: Katalyst green primary (#10b050). */
export const GREEN = 0x10b050
/** Brand: Katalyst green accent / catalyst glow (#1cc05d). */
export const GREEN_ACCENT = 0x1cc05d

/** Emerald/charcoal-green inks for the lattice surfaces. */
const INK = {
  body: 0xe7f2ea,
  panel: 0xbfd9c7,
  metal: 0x8fae9c,
  green: GREEN,
  deep: 0x065f46,
  crystal: 0xa7f3d0,
  glow: GREEN_ACCENT,
  edge: 0x04120a,
} as const

/** Field state is in physics units; the stage renders it at this scale. */
export const FIELD_SCALE = 0.9

/**
 * v0.5.1 replaced the old crown/ring counts with the lattice
 * counts. The old names stay at runtime at their legacy values
 * (`spikes: 19` crown fins+assembly, `rotorSegments: 3` rotors)
 * as deprecated compatibility shims (below) so consumers reading
 * them keep getting the numbers they always got — they are NOT
 * aliases of the lattice counts and must not be used for them.
 * Slated for removal in the next major. Migrate: thread-core
 * nodes → `coreNodes`, shell vertices → `shellVertices`.
 */
export interface SceneCounts {
  /** Physics cubes in the field (instanced). */
  cubes: number
  /**
   * Lattice shell corner vertices (3 shells × 8 corners = 24).
   * The outer shell's extra axis/edge thread nodes are counted
   * in `coreNodes`, not here.
   */
  shellVertices: number
  /** Thread-core nodes lit by pool load (outer-shell vertices). */
  coreNodes: number
  /**
   * @deprecated Legacy crown count (19), preserved verbatim for
   * compatibility; NOT `coreNodes`. Removed in the next major.
   */
  spikes: number
  /**
   * @deprecated Legacy rotor count (3), preserved verbatim for
   * compatibility; NOT `shellVertices`. Removed in the next major.
   */
  rotorSegments: number
}

/** One named model anchor projected to canvas CSS pixels. */
export interface SceneAnchorPoint {
  /** Stable anchor key: 'core' | 'shell-0' | 'shell-1' | 'shell-2'. */
  key: string
  /** Canvas-relative x in CSS pixels. */
  x: number
  /** Canvas-relative y in CSS pixels. */
  y: number
  /** False when the anchor projects behind the camera. */
  front: boolean
}

export interface ShowcaseScene {
  counts: SceneCounts
  /** Advance the spine (scrub 0..1) and ambient clock, then render. */
  update: (scrub: number, timeSec: number) => void
  /** Jump the intro dolly to its settled end pose (reduced-motion stills). Idempotent. */
  settleIntro: () => void
  /** Push fresh cube positions; interleaved [px,py,pz,vx,vy,vz]×N. */
  setCubes: (state: Float64Array, timeSec: number) => void
  /** Pointer lean in −1..1; smoothed internally, no per-move animation. */
  setPointer: (nx: number, ny: number) => void
  /**
   * Per-vertex load, 0..1 per thread-core node, straight from
   * pool telemetry: vertices brighten with measured load. An
   * array shorter than the node count lights what it covers.
   */
  setVertexLoad: (load: ReadonlyArray<number>) => void
  /** Catalyst burst: core flare + shell spin-up, decays to ambient. */
  pulse: () => void
  /**
   * Field-space point under a pointer position (NDC −1..1): the ray
   * through the pointer, intersected with the plane through the
   * field centre facing the camera. Click impulses originate here.
   * Null when the ray does not hit the plane (no pick available).
   * @breaking (v0.5.1 / package 0.2.0): previously returned
   * `[0, 0, 0]` on a plane miss; that ambiguous centre value is
   * gone. Migrate callers: `const p = pickFieldPoint(nx, ny); if
   * (p !== null) field.impulse(p, 1)` — never pass the raw result
   * to `impulse()` unchecked.
   */
  pickFieldPoint: (nx: number, ny: number) => [number, number, number] | null
  /**
   * Project the tagged model anchors (catalyst core + one vertex
   * per shell) to canvas CSS pixels, for DOM labels that follow
   * the model. Cheap: four projections, no allocation beyond the
   * result array.
   */
  projectAnchors: () => SceneAnchorPoint[]
  resize: () => void
  dispose: () => void
}

interface EngineMaterials {
  panel: THREE.MeshStandardMaterial
  metal: THREE.MeshStandardMaterial
  green: THREE.MeshStandardMaterial
  glass: THREE.MeshStandardMaterial
  crystal: THREE.MeshStandardMaterial
  unit: THREE.MeshStandardMaterial
  vertex: THREE.MeshStandardMaterial
  edge: THREE.LineBasicMaterial
  shadow: THREE.MeshBasicMaterial
}

function createMaterials(): EngineMaterials {
  const std = (color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.55,
      metalness: 0.08,
      transparent: true,
      flatShading: true,
      ...extra,
    })
  return {
    panel: std(INK.panel),
    metal: std(INK.metal, { metalness: 0.45, roughness: 0.38 }),
    green: std(INK.green, {
      roughness: 0.42,
      emissive: INK.glow,
      emissiveIntensity: 0.12,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: INK.crystal,
      transparent: true,
      opacity: 0.14,
      roughness: 0.1,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    crystal: new THREE.MeshStandardMaterial({
      color: INK.crystal,
      emissive: INK.glow,
      emissiveIntensity: 1.1,
      roughness: 0.25,
      metalness: 0.1,
      flatShading: true,
      transparent: true,
    }),
    unit: std(INK.green, { emissive: INK.glow, emissiveIntensity: 0.3 }),
    vertex: std(INK.crystal, { emissive: INK.glow, emissiveIntensity: 0.2, roughness: 0.3 }),
    edge: new THREE.LineBasicMaterial({ color: INK.edge, transparent: true, opacity: 0.62 }),
    shadow: new THREE.MeshBasicMaterial({
      map: shadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    }),
  }
}

function shadowTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    g.addColorStop(0, 'rgba(6, 95, 70, 0.55)')
    g.addColorStop(0.55, 'rgba(16, 185, 129, 0.12)')
    g.addColorStop(1, 'rgba(16, 185, 129, 0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  return new THREE.CanvasTexture(canvas)
}

function solid(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  edge: THREE.LineBasicMaterial,
  threshold = 24,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, threshold), edge))
  return mesh
}

/** One instanced draw call for n identical solids placed by a matrix callback. */
function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
  place: (n: number, dummy: THREE.Object3D) => void,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  const dummy = new THREE.Object3D()
  for (let n = 0; n < count; n++) {
    dummy.position.set(0, 0, 0)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(1, 1, 1)
    place(n, dummy)
    dummy.updateMatrix()
    mesh.setMatrixAt(n, dummy.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  // Instances move/rescale after the first bounding-sphere compute
  // (shell spin, per-vertex load scaling), so a computed instanced
  // sphere can cull live geometry — never cull instanced meshes.
  mesh.frustumCulled = false
  return mesh
}

/* ------------------------------------------------------------------ */
/* The Catalytic Lattice: 3 nested cube shells + catalyst core.       */
/* ------------------------------------------------------------------ */

/**
 * One lattice shell: 12 edge beams (one instanced draw call per
 * axis) and 8 corner nodes (one instanced octahedron mesh) for a
 * cube of the given half-extent, centred on the group origin.
 */
function buildShell(
  _m: EngineMaterials,
  half: number,
  material: THREE.Material,
  nodeMaterial: THREE.Material,
): THREE.Group {
  const shell = new THREE.Group()
  const beamLength = half * 2
  const beamsX = instanced(new THREE.BoxGeometry(beamLength, 0.07, 0.07), material, 4, (n, d) => {
    const y = n % 2 === 0 ? -half : half
    const z = n < 2 ? -half : half
    d.position.set(0, y, z)
  })
  const beamsY = instanced(new THREE.BoxGeometry(0.07, beamLength, 0.07), material, 4, (n, d) => {
    const x = n % 2 === 0 ? -half : half
    const z = n < 2 ? -half : half
    d.position.set(x, 0, z)
  })
  const beamsZ = instanced(new THREE.BoxGeometry(0.07, 0.07, beamLength), material, 4, (n, d) => {
    const x = n % 2 === 0 ? -half : half
    const y = n < 2 ? -half : half
    d.position.set(x, y, 0)
  })
  const nodes = instanced(new THREE.OctahedronGeometry(0.16, 0), nodeMaterial, 8, (n, d) => {
    d.position.set(n & 1 ? half : -half, n & 2 ? half : -half, n & 4 ? half : -half)
  })
  shell.add(beamsX, beamsY, beamsZ, nodes)
  return shell
}

/** The catalyst: octahedral crystal in a glass chamber + light. */
function buildCatalyst(m: EngineMaterials): {
  group: THREE.Group
  crystal: THREE.Mesh
  coreLight: THREE.PointLight
  anchor: THREE.Object3D
} {
  const group = new THREE.Group()
  const chamber = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), m.glass)
  const crystal = solid(new THREE.OctahedronGeometry(0.52, 0), m.crystal, m.edge, 1)
  const coreLight = new THREE.PointLight(INK.glow, 7, 7, 1.6)
  // Label anchor floats just above the chamber: DOM labels track
  // it through `projectAnchors` without reading layout per frame.
  const anchor = new THREE.Object3D()
  anchor.position.set(0, 1.05, 0)
  group.add(chamber, crystal, coreLight, anchor)
  return { group, crystal, coreLight, anchor }
}

/**
 * Thread-core vertices of the outer shell, as one InstancedMesh
 * so per-vertex load is a scale/emissive write with no per-frame
 * allocation. 8 corners + 12 edge midpoints + 6 face centres +
 * 6 diagonal posts = 32 nodes, so load arrays from pools of up
 * to 32 threads map 1:1 at 32 threads; fewer pool threads spread
 * proportionally across the nodes (see measuredVertexLoad).
 */
const CORE_NODE_POSITIONS: ReadonlyArray<readonly [number, number, number]> = (() => {
  const h = 2.6
  const points: Array<readonly [number, number, number]> = []
  for (const x of [-h, h]) for (const y of [-h, h]) for (const z of [-h, h]) points.push([x, y, z])
  for (const a of [-h, h])
    for (const b of [-h, h]) {
      points.push([0, a, b], [a, 0, b], [a, b, 0])
    }
  for (const s of [-1, 1]) {
    points.push([s * h, 0, 0], [0, s * h, 0], [0, 0, s * h])
  }
  for (const s of [-1, 1]) {
    points.push(
      [s * h * 0.7, s * h * 0.7, 0],
      [s * h * 0.7, 0, s * h * 0.7],
      [0, s * h * 0.7, s * h * 0.7],
    )
  }
  return points
})()

interface LatticeRig {
  root: THREE.Group
  shells: Array<THREE.Group>
  crystal: THREE.Mesh
  coreLight: THREE.PointLight
  nodes: THREE.InstancedMesh
  materials: EngineMaterials
  /** Projectable label anchors: the core + one top vertex per shell. */
  anchors: { core: THREE.Object3D; shells: THREE.Object3D[] }
}

function buildLatticeRig(): LatticeRig {
  const materials = createMaterials()
  const root = new THREE.Group()
  // The lattice floats: no chassis, no floor machinery — only the
  // soft radial glow disc under it.
  const glow = new THREE.Mesh(new THREE.CircleGeometry(5.2, 48), materials.shadow)
  glow.rotation.x = -Math.PI / 2
  glow.position.y = -3.4
  const shellHalves = [1.3, 1.95, 2.6] as const
  const shells = [
    buildShell(materials, shellHalves[0], materials.metal, materials.panel),
    buildShell(materials, shellHalves[1], materials.green, materials.panel),
    buildShell(materials, shellHalves[2], materials.panel, materials.vertex),
  ]
  const { group: catalyst, crystal, coreLight, anchor: coreAnchor } = buildCatalyst(materials)
  const nodes = instanced(
    new THREE.OctahedronGeometry(0.14, 0),
    materials.vertex,
    CORE_NODE_POSITIONS.length,
    (n, dummy) => {
      const [x, y, z] = CORE_NODE_POSITIONS[n] as readonly [number, number, number]
      dummy.position.set(x, y, z)
    },
  )
  root.add(glow, catalyst)
  // Thread nodes mark the OUTER shell's vertices, so they parent to
  // that shell and counter-rotate with its beams/corners.
  ;(shells[2] as THREE.Group).add(nodes)
  const shellAnchors: THREE.Object3D[] = []
  shells.forEach((shell, index) => {
    // One anchor at each shell's top vertex, parented to the shell
    // group so the label follows the shell as it counter-rotates.
    const anchor = new THREE.Object3D()
    anchor.position.set(shellHalves[index] as number, shellHalves[index] as number, 0)
    shell.add(anchor)
    shellAnchors.push(anchor)
    root.add(shell)
  })
  return {
    root,
    shells,
    crystal,
    coreLight,
    nodes,
    materials,
    anchors: { core: coreAnchor, shells: shellAnchors },
  }
}

/**
 * Chapter camera poses, sampled by scrub progress the way the
 * playbook's tracks sample segment data — plain lerp with a
 * smoothstep in between, no tween objects. One pose per default
 * formation chapter (orbit → ring → grid → scatter): the scroll
 * orbits, pitches and dollies the rig while the lattice itself
 * breathes (scale/tilt), so scrubbing back reverses everything.
 */
interface ChapterPose {
  rotY: number
  pitchX: number
  dist: number
  shellScale: number
  shellTilt: number
}

const CHAPTER_POSES: readonly ChapterPose[] = [
  { rotY: 0, pitchX: 0.1, dist: 20, shellScale: 1, shellTilt: 0 },
  { rotY: Math.PI * 0.35, pitchX: 0.02, dist: 17.5, shellScale: 1.08, shellTilt: 0.16 },
  { rotY: Math.PI * 0.7, pitchX: 0.28, dist: 21, shellScale: 0.94, shellTilt: -0.1 },
  { rotY: Math.PI * 1.15, pitchX: 0.06, dist: 23, shellScale: 1.18, shellTilt: 0.28 },
]

function sampleChapterPose(scrub: number, out: ChapterPose): ChapterPose {
  const segments = CHAPTER_POSES.length - 1
  const pos = Math.max(0, Math.min(1, finiteOr(scrub, 0))) * segments
  const index = Math.min(segments - 1, Math.floor(pos))
  const from = CHAPTER_POSES[index] as ChapterPose
  const to = CHAPTER_POSES[index + 1] as ChapterPose
  const raw = pos - index
  const t = raw * raw * (3 - 2 * raw)
  const lerp = (a: number, b: number): number => a + (b - a) * t
  out.rotY = lerp(from.rotY, to.rotY)
  out.pitchX = lerp(from.pitchX, to.pitchX)
  out.dist = lerp(from.dist, to.dist)
  out.shellScale = lerp(from.shellScale, to.shellScale)
  out.shellTilt = lerp(from.shellTilt, to.shellTilt)
  return out
}

/**
 * Release every GPU resource owned by the scene graph: instanced
 * buffers, geometries, materials and material textures, each
 * exactly once (shared materials/geometries are deduped). Used by
 * `dispose()` and by the creation-failure path, where leaking the
 * rig built so far would strand GPU memory across remounts.
 */
function disposeSceneResources(scene: THREE.Scene): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>()
  const disposedMaterials = new Set<THREE.Material>()
  scene.traverse((child) => {
    // Every InstancedMesh (cube field, thread nodes, and the 12
    // shell beam/node meshes) must release its instanceMatrix
    // buffer; geometry/material disposal alone leaks them.
    if (child instanceof THREE.InstancedMesh) {
      child.dispose()
    }
    const mesh = child as THREE.Mesh
    if (mesh.geometry && !disposedGeometries.has(mesh.geometry)) {
      disposedGeometries.add(mesh.geometry)
      mesh.geometry.dispose()
    }
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      if (!disposedMaterials.has(m)) {
        disposedMaterials.add(m)
        const textured = m as THREE.MeshBasicMaterial
        textured.map?.dispose()
        m.dispose()
      }
    }
  })
}

export interface ShowcaseSceneOptions {
  /** Physics cubes in the field — the package's headline parameter. */
  cubeCount: number
  /**
   * Reduced-motion gate for the pointer-down burst/ping. When true
   * (or when the media query matches and no flag is passed) a
   * pointer-down sets no burst and drops no ping ring, so a
   * reduced-motion still repaint can never render either frozen.
   */
  reducedMotion?: boolean
  /**
   * Fired when the GPU context is lost (GPU reset, driver update).
   * The default restore is cancelled internally so the context CAN
   * restore; the mount should fall back visually until
   * `onContextRestored` fires, then repaint.
   */
  onContextLost?: () => void
  /** Fired when a lost context comes back; repaint before resuming. */
  onContextRestored?: () => void
}

/**
 * Typed no-WebGL failure: thrown only when the renderer cannot
 * be constructed or the context reports no usable precision
 * format. The mount classifies on this type (never on message
 * text) so unrelated errors mentioning "webgl" stay 'failed'.
 */
export class SceneWebGLUnavailableError extends Error {
  readonly code = 'no-webgl' as const
  constructor(message = 'WebGL unavailable') {
    super(message)
    this.name = 'SceneWebGLUnavailableError'
  }
}

export async function createShowcaseScene(
  canvas: HTMLCanvasElement,
  options: ShowcaseSceneOptions,
): Promise<ShowcaseScene> {
  const cubeCount = clampCubeCount(options.cubeCount)
  const prefersReducedMotion =
    options.reducedMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // The mount's throwaway probe canvas already reported a usable
  // context/precision before importing three; construct the real
  // renderer here as a second guard and let a throw be the signal
  // — the mount maps it to the static-hero fallback. Shader-error polling is off in
  // production so compiles never stall the main thread synchronously.
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
  } catch {
    throw new SceneWebGLUnavailableError('WebGL renderer construction failed')
  }
  renderer.debug.checkShaderErrors = false
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.setClearColor(CHARCOAL, 1)
  // Degraded-driver guard: the context can exist yet report no usable
  // shader precision format, which three later dereferences during
  // compile. Probe the real context and fail into the mount's
  // static-hero path instead of reaching compile/render unhandled.
  const gl = renderer.getContext()
  // One tier must serve both stages (three compiles vertex and
  // fragment at the same effective precision tier). Precision 0
  // is a valid format three compiles with — only a missing
  // format (null / non-number precision) is unusable. Wrapped:
  // a degraded driver may throw from getContext /
  // getShaderPrecisionFormat itself, and that must classify as
  // no-webgl, never escape as an untyped error before compile.
  const hasUsablePrecision = (context: WebGLRenderingContext | WebGL2RenderingContext): boolean => {
    try {
      return [context.HIGH_FLOAT, context.MEDIUM_FLOAT].some((tier) =>
        [context.VERTEX_SHADER, context.FRAGMENT_SHADER].every((stage) => {
          const format = context.getShaderPrecisionFormat(stage, tier)
          return format !== null && typeof format.precision === 'number'
        }),
      )
    } catch {
      return false
    }
  }
  if (!hasUsablePrecision(gl)) {
    renderer.dispose()
    throw new SceneWebGLUnavailableError('WebGL shader precision format unavailable')
  }

  // Site rule (motion-playbook, owner 2026-10-12): fixed min(dpr, 2)
  // for the whole visit, re-applied on density change. Never lowered
  // from frame timing.
  const fixedDpr = (): number => Math.min(window.devicePixelRatio || 1, 2)
  const applySize = (): void => {
    const w = canvas.clientWidth || 1
    const h = canvas.clientHeight || 1
    renderer.setPixelRatio(fixedDpr())
    renderer.setSize(w, h, false)
  }
  applySize()

  // A lost context draws nothing until the browser restores it; the
  // default action would forbid the restore, so cancel it and let
  // the mount show its fallback meanwhile (Spectrum viewport pattern).
  // Notifications are deferred until creation settles (below):
  // a loss during the compileAsync/prewarm await must still be
  // cancelled so the context CAN restore, but must not reach the
  // mount before the rig exists. The failure path drops the
  // pending flag with the listeners and never forwards it.
  let creationSettled = false
  let pendingContextLost = false
  // Set once a post-settle loss has actually been forwarded to the
  // mount: the restored-during-creation recompile below runs with
  // creationSettled already true, so a loss landing in that window
  // is forwarded by the listener itself and must not be forwarded
  // a second time from the pending flag.
  let contextLostDelivered = false
  // A restore that landed mid-compileAsync: GPU resources created
  // before the loss are invalid on the restored context, so after
  // settling we must force a recompile/repaint (below) instead of
  // trusting the pre-loss prewarm.
  let restoredDuringCreation = false
  const onContextLost = (event: Event): void => {
    event.preventDefault()
    if (!creationSettled) {
      pendingContextLost = true
      return
    }
    contextLostDelivered = true
    options.onContextLost?.()
  }
  const onContextRestored = (): void => {
    if (!creationSettled) {
      pendingContextLost = false
      restoredDuringCreation = true
      return
    }
    contextLostDelivered = false
    options.onContextRestored?.()
  }
  canvas.addEventListener('webglcontextlost', onContextLost)
  canvas.addEventListener('webglcontextrestored', onContextRestored)

  // Creation-failure cleanup (A-M2/A-M3): everything built below
  // sits inside one try; any throw between listener-arming and the
  // settled return runs this closure — armed once the scene and
  // density listener exist, refreshed before the return — which
  // removes every listener, traverses-disposes the rig built so
  // far and disposes the renderer, instead of leaking all three.
  let creationCleanup: (() => void) | null = null
  try {
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(CHARCOAL)
    scene.fog = new THREE.Fog(CHARCOAL, 18, 46)

    // Camera rig (motion-playbook 06): orbit → drift → pitch →
    // dolly → camera. Each group owns exactly one job, so scroll
    // chapters (orbit/pitch), the intro settle (dolly), chapter
    // distance (camera.z) and pointer lean (drift) never compete
    // for the same property.
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120)
    camera.position.set(0, 2.0, 20)
    const orbit = new THREE.Group()
    orbit.position.y = 0.4
    const drift = new THREE.Group()
    const pitch = new THREE.Group()
    const dolly = new THREE.Group()
    dolly.position.z = 7
    orbit.add(drift)
    drift.add(pitch)
    pitch.add(dolly)
    dolly.add(camera)
    scene.add(orbit)
    const syncAspect = (): void => {
      const w = canvas.clientWidth || 1
      const h = canvas.clientHeight || 1
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    syncAspect()

    let densityQuery: MediaQueryList | null = null
    function onDensityChange(): void {
      applySize()
      syncAspect()
      armDensityQuery()
    }
    function armDensityQuery(): void {
      densityQuery?.removeEventListener('change', onDensityChange)
      densityQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      densityQuery.addEventListener('change', onDensityChange)
    }
    armDensityQuery()
    window.addEventListener('resize', onDensityChange)
    creationCleanup = (): void => {
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      window.removeEventListener('resize', onDensityChange)
      densityQuery?.removeEventListener('change', onDensityChange)
      disposeSceneResources(scene)
      renderer.dispose()
    }

    scene.add(new THREE.AmbientLight(0xffffff, 0.55))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(6, 10, 8)
    scene.add(key)

    // The lattice is centred on the stage's visual centre; the
    // machine group carries only the gentle ambient yaw, shells
    // counter-rotate inside it on the scrub.
    const machine = new THREE.Group()
    const rig = buildLatticeRig()
    machine.add(rig.root)
    scene.add(machine)

    // Cube field: ONE instanced draw call. Per-cube tumble axes,
    // rates and phases are precomputed once (deterministic); a frame
    // only writes matrices from the physics state.
    const cubes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.13, 0.13, 0.13),
      rig.materials.unit,
      cubeCount,
    )
    cubes.frustumCulled = false
    machine.add(cubes)
    const rng = makeRng(0xc0be)
    const axes = new Float32Array(cubeCount * 3)
    const rates = new Float32Array(cubeCount)
    const phases = new Float32Array(cubeCount)
    for (let i = 0; i < cubeCount; i++) {
      let ax = rng() * 2 - 1
      let ay = rng() * 2 - 1
      let az = rng() * 2 - 1
      const len = Math.hypot(ax, ay, az) || 1
      ax /= len
      ay /= len
      az /= len
      axes[i * 3] = ax
      axes[i * 3 + 1] = ay
      axes[i * 3 + 2] = az
      rates[i] = 0.25 + rng() * 0.75
      phases[i] = rng() * Math.PI * 2
    }
    const dummy = new THREE.Object3D()
    const axis = new THREE.Vector3()

    // Click ping: an expanding camera-facing ring dropped at the
    // picked field point. Compiles during prewarm (visible, fully
    // transparent), then hides until the first pointer-down.
    const pingMaterial = new THREE.MeshBasicMaterial({
      color: GREEN_ACCENT,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const ping = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 48), pingMaterial)
    ping.visible = true
    scene.add(ping)

    // compileAsync + prewarm: no half-built first frame.
    try {
      try {
        await renderer.compileAsync(scene, camera)
      } catch {
        renderer.compile(scene, camera)
      }
      renderer.render(scene, camera)
    } catch (error) {
      // Compile/prewarm failed. Cleanup (listeners + traverse
      // dispose + renderer dispose) runs in the outer creation
      // catch; here we only classify. A pending context loss is
      // dropped, never forwarded: no rig exists for the mount to
      // fall back from.
      pendingContextLost = false
      // A degraded precision format surfaces here as three's own
      // TypeError dereferencing `getShaderPrecisionFormat(...)`
      // during compile — the exact failure the probe exists to
      // pre-empt. Re-probe (before the outer catch disposes) and
      // classify it no-webgl; anything else keeps its original
      // error and the mount's 'failed' path.
      const precisionStillUsable = hasUsablePrecision(gl)
      if (!precisionStillUsable) {
        throw new SceneWebGLUnavailableError('WebGL shader precision format unavailable')
      }
      throw error
    }
    // Creation settled: forward a loss that landed during the
    // await (and is still in effect) exactly once, now that the
    // rig exists. A loss that already restored needs no notice —
    // the mount never heard about it.
    creationSettled = true
    if (restoredDuringCreation && !gl.isContextLost()) {
      // Context came back mid-compile: pre-loss programs/textures
      // are invalid on it. Force a fresh compile + prewarm render on
      // the restored context, then forward the restore so the mount
      // repaints cubes/labels instead of trusting this first frame.
      restoredDuringCreation = false
      try {
        try {
          await renderer.compileAsync(scene, camera)
        } catch {
          renderer.compile(scene, camera)
        }
        renderer.render(scene, camera)
      } catch {
        // Best effort: the forwarded restore below makes the mount
        // repaint; a still-broken context surfaces on next render.
      }
      if (!gl.isContextLost()) {
        contextLostDelivered = false
        options.onContextRestored?.()
      } else if (!contextLostDelivered) {
        // Not already forwarded by the listener during the recompile
        // await (creationSettled was set before it) — queue the one
        // pending forward below instead of duplicating it.
        pendingContextLost = true
      }
    } else if (restoredDuringCreation) {
      restoredDuringCreation = false
      pendingContextLost = true
    }
    if (pendingContextLost) {
      pendingContextLost = false
      if (gl.isContextLost() && !contextLostDelivered) {
        contextLostDelivered = true
        options.onContextLost?.()
      }
    }
    ping.visible = false

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    // Scratch chapter pose: update() samples into this object
    // instead of allocating a fresh pose per frame.
    const poseScratch: ChapterPose = { rotY: 0, pitchX: 0, dist: 0, shellScale: 1, shellTilt: 0 }
    let disposed = false
    // Catalyst burst envelope: 0 at rest, set to 1 by a canvas
    // pointer-down or an explicit pulse(), decays exponentially
    // in update() off the ambient clock. Rapid repeats just pin
    // it back to 1 — no queue, no stuck state.
    let burst = 0
    // Largest single-frame ambient step: deltas beyond this are a
    // wake-from-sleep/hidden gap, not elapsed motion — clamp so the
    // stage resumes where it stopped instead of jumping by the gap.
    const MAX_DT = 0.1
    let lastTimeSec: number | undefined
    // Accumulated ambient clock: integrates only while update()
    // runs, so idle sleep / pause resume motion where it stopped
    // (playbook 08) instead of chasing absolute wall time.
    let ambient = 0
    const shellSpin: number[] = rig.shells.map(() => 0)
    const shellSpinX: number[] = rig.shells.map(() => 0)
    let crystalSpin = 0
    // Same discipline for the cube tumble clock in setCubes.
    let cubeClock = 0
    let lastCubeTimeSec: number | undefined
    let pingStartAmbient = -10
    const anchorScratch = new THREE.Vector3()
    const camDirScratch = new THREE.Vector3()
    const camPosScratch = new THREE.Vector3()
    const toAnchorScratch = new THREE.Vector3()
    const pingQuatScratch = new THREE.Quaternion()
    // Scratch pick objects reused across calls: picking runs on the
    // pointermove hot path. `pickHit` itself never escapes
    // `pickWorldPoint` (which returns a fresh copy), so callers may
    // safely retain the returned vector across later picks.
    const pickRaycaster = new THREE.Raycaster()
    const pickNdc = new THREE.Vector2()
    const pickNormal = new THREE.Vector3()
    const pickOrigin = new THREE.Vector3()
    const pickPlane = new THREE.Plane()
    const pickHit = new THREE.Vector3()
    // Dedicated local scratch: `worldToLocal` mutates its argument in
    // place, so it must never run on `pickHit` itself — a retained or
    // racing second pick would then observe corrupted coordinates.
    const pickLocal = new THREE.Vector3()
    const pickWorldPoint = (nx: number, ny: number): THREE.Vector3 | null => {
      // Refresh the whole graph first: `update()` mutates orbit,
      // drift, pitch, dolly and machine.rotation every frame, and
      // picks run from pointer events between renders.
      // `getWorldDirection`/`worldToLocal` refresh only their own
      // ancestor chains, so without this the ray, plane and
      // local-space conversion disagree about the current pose.
      // Picks are coalesced to one per frame by callers (reticle
      // rAF / click), so the traversal is bounded.
      scene.updateMatrixWorld(true)
      pickNdc.set(nx, ny)
      pickRaycaster.setFromCamera(pickNdc, camera)
      // Plane through the field centre (the machine group's world
      // position, not a hard-coded origin), facing the camera.
      camera.getWorldDirection(pickNormal)
      machine.getWorldPosition(pickOrigin)
      pickPlane.setFromNormalAndCoplanarPoint(pickNormal, pickOrigin)
      const hit = pickRaycaster.ray.intersectPlane(pickPlane, pickHit)
      // Fresh copy: returning the shared `pickHit` scratch would let
      // a retained reference be corrupted by the next pick.
      return hit === null ? null : hit.clone()
    }
    const onCanvasPointer = (event: PointerEvent): void => {
      if (prefersReducedMotion) {
        return
      }
      burst = 1
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        return
      }
      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const hit = pickWorldPoint(nx, ny)
      if (hit === null) {
        return
      }
      ping.position.copy(hit)
      pingStartAmbient = ambient
    }
    // No listener at all under reduced motion: pointer-down can
    // neither set burst nor drop a ping into a still repaint.
    if (!prefersReducedMotion) {
      canvas.addEventListener('pointerdown', onCanvasPointer)
    }
    const nodeDummy = new THREE.Object3D()
    // NaN seed: the first apply always counts as changed (see below).
    const nodeLoad = new Float32Array(CORE_NODE_POSITIONS.length).fill(Number.NaN)
    const scratchLoad: number[] = new Array(CORE_NODE_POSITIONS.length).fill(0)

    // Set once an external caller drives load via setVertexLoad():
    // update()'s measured load must not overwrite it next frame.
    let vertexLoadOverride = false
    const applyVertexLoad = (load: ReadonlyArray<number>): void => {
      const n = Math.min(load.length, CORE_NODE_POSITIONS.length)
      // Skip the 32 matrix writes + GPU re-upload when nothing
      // changed (idle/static frames call this every update): the
      // instanceMatrix CPU data and emissive already match `load`.
      let changed = false
      for (let i = 0; i < n; i++) {
        const v = Math.max(0, Math.min(1, finiteOr(load[i] ?? 0, 0)))
        if (nodeLoad[i] !== v) {
          changed = true
          nodeLoad[i] = v
        }
      }
      // A shorter array covers fewer nodes: clear the stale tail so
      // uncovered nodes (and the mean below) read as unloaded.
      for (let i = n; i < CORE_NODE_POSITIONS.length; i++) {
        if (nodeLoad[i] !== 0) {
          changed = true
          nodeLoad[i] = 0
        }
      }
      if (!changed) {
        return
      }
      for (let i = 0; i < CORE_NODE_POSITIONS.length; i++) {
        const [x, y, z] = CORE_NODE_POSITIONS[i] as readonly [number, number, number]
        const scale = 0.7 + (nodeLoad[i] as number) * 0.9
        nodeDummy.position.set(x, y, z)
        nodeDummy.rotation.set(0, 0, 0)
        nodeDummy.scale.set(scale, scale, scale)
        nodeDummy.updateMatrix()
        rig.nodes.setMatrixAt(i, nodeDummy.matrix)
      }
      rig.nodes.instanceMatrix.needsUpdate = true
      // Mean over the covered nodes only: a short array at full
      // load must read 1.0 (uncovered nodes are cleared/dim above),
      // not diluted by the full 32-node pool size.
      const mean = n === 0 ? 0 : nodeLoad.reduce((sum, v) => sum + v, 0) / n
      rig.materials.vertex.emissiveIntensity = 0.2 + mean * 1.6
    }

    /**
     * Measured thread load from the pool's own counters: busy
     * threads (index < active) light their node block at full, the
     * next thread's block carries the queue pressure, the rest
     * idle dim. Threads map proportionally onto the 32 nodes
     * (thread = floor(node * threads / 32); identity at 32
     * threads, so thread i lights node i there) — not `i % threads`,
     * which would light every `threads`-th node per busy thread.
     * No stats (fallback backend) → a calm idle baseline.
     */
    // Pool stats change on beat cadence, not frame cadence: cache
    // the snapshot and re-read at most every ~250ms of ambient time
    // (load lighting does not need 60Hz stats).
    let statsCacheAt = -1
    let statsCache: ReturnType<typeof readShowcasePoolStats> = null
    const measuredVertexLoad = (): ReadonlyArray<number> => {
      if (statsCacheAt < 0 || ambient - statsCacheAt >= 0.25) {
        statsCache = readShowcasePoolStats()
        statsCacheAt = ambient
      }
      const stats = statsCache
      const threads = Math.max(1, stats?.threads ?? 1)
      const active = stats?.active ?? 0
      const queued = stats?.queueDepth ?? 0
      for (let i = 0; i < scratchLoad.length; i++) {
        const thread = Math.floor((i * threads) / scratchLoad.length)
        scratchLoad[i] =
          thread < active ? 1 : thread === active && queued > 0 ? 0.5 : stats === null ? 0.12 : 0.18
      }
      return scratchLoad
    }

    const counts: SceneCounts = {
      cubes: cubeCount,
      shellVertices: rig.shells.length * 8,
      coreNodes: CORE_NODE_POSITIONS.length,
      // Runtime shim at the legacy pre-lattice values (see above):
      // spikes was 19 crown fins+assembly, rotorSegments was 3 rotors.
      spikes: 19,
      rotorSegments: 3,
    }

    // Refresh the creation-failure cleanup now that every listener
    // (including the canvas pointer listener) exists.
    creationCleanup = (): void => {
      canvas.removeEventListener('pointerdown', onCanvasPointer)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      window.removeEventListener('resize', onDensityChange)
      densityQuery?.removeEventListener('change', onDensityChange)
      disposeSceneResources(scene)
      renderer.dispose()
    }

    return {
      counts,
      setCubes(state: Float64Array, timeSec: number): void {
        if (disposed) {
          return
        }
        // Clamp the delta: while idle-slept/hidden/off-screen this is
        // not called, so the next delta would otherwise include the
        // whole gap and jump the tumble instead of resuming in place.
        // A non-finite timeSec yields dt=0 and leaves the last good
        // sample in place, so one bad timestamp cannot poison the
        // tumble clock for every later frame.
        const cubeDt =
          lastCubeTimeSec === undefined || !Number.isFinite(timeSec)
            ? 0
            : Math.min(MAX_DT, Math.max(0, timeSec - lastCubeTimeSec))
        if (Number.isFinite(timeSec)) {
          lastCubeTimeSec = timeSec
        }
        // Burst integrates into the clock incrementally (like
        // shellSpin): it speeds the clock going forward instead of
        // rescaling the accumulated tumble history.
        cubeClock += cubeDt * (1 + burst * 1.5)
        const n = Math.min(cubeCount, Math.floor(state.length / 6))
        for (let i = 0; i < n; i++) {
          dummy.position.set(
            finiteOr(state[i * 6] as number, 0) * FIELD_SCALE,
            finiteOr(state[i * 6 + 1] as number, 0) * FIELD_SCALE,
            finiteOr(state[i * 6 + 2] as number, 0) * FIELD_SCALE,
          )
          axis.set(axes[i * 3] as number, axes[i * 3 + 1] as number, axes[i * 3 + 2] as number)
          dummy.quaternion.setFromAxisAngle(
            axis,
            (phases[i] as number) + cubeClock * (rates[i] as number),
          )
          dummy.scale.set(1, 1, 1)
          dummy.updateMatrix()
          cubes.setMatrixAt(i, dummy.matrix)
        }
        // Render exactly the instances just written: if a state ever
        // arrives shorter than the allocation, the tail must not keep
        // stale matrices on screen.
        cubes.count = n
        cubes.instanceMatrix.needsUpdate = true
      },
      setPointer(nx: number, ny: number): void {
        if (disposed) {
          return
        }
        // Non-finite input keeps the last good target: a single NaN
        // pointer event must not poison the lean for the whole visit.
        pointer.tx = Math.max(-1, Math.min(1, finiteOr(nx, pointer.tx)))
        pointer.ty = Math.max(-1, Math.min(1, finiteOr(ny, pointer.ty)))
      },
      setVertexLoad(load: ReadonlyArray<number>): void {
        if (disposed) {
          return
        }
        vertexLoadOverride = true
        applyVertexLoad(load)
      },
      pulse(): void {
        if (disposed || prefersReducedMotion) {
          return
        }
        burst = 1
      },
      pickFieldPoint(nx: number, ny: number): [number, number, number] | null {
        if (disposed) {
          return null
        }
        // Cubes render at state × FIELD_SCALE as children of the
        // machine group, whose yaw is animated every update — so
        // field space is the hit point run back through the group's
        // world transform (its matrixWorld from the last render is
        // the frame the cubes are actually shown in), with the
        // render scale undone.
        const hit = pickWorldPoint(nx, ny)
        if (hit === null) {
          return null
        }
        const local = machine.worldToLocal(pickLocal.copy(hit))
        return [local.x / FIELD_SCALE, local.y / FIELD_SCALE, local.z / FIELD_SCALE]
      },
      projectAnchors(): SceneAnchorPoint[] {
        if (disposed) {
          return []
        }
        const w = canvas.clientWidth || 1
        const h = canvas.clientHeight || 1
        const points: SceneAnchorPoint[] = []
        const push = (key: string, target: THREE.Object3D): void => {
          camera.updateMatrixWorld()
          target.getWorldPosition(anchorScratch)
          // `project` divides by w, so behind-camera points can
          // mirror x/y yet still report z<1. Front is decided by
          // the anchor lying along the camera's forward direction.
          camera.getWorldPosition(camPosScratch)
          camera.getWorldDirection(camDirScratch)
          const front =
            toAnchorScratch.subVectors(anchorScratch, camPosScratch).dot(camDirScratch) > 0
          anchorScratch.project(camera)
          points.push({
            key,
            x: (anchorScratch.x * 0.5 + 0.5) * w,
            y: (-anchorScratch.y * 0.5 + 0.5) * h,
            front: front && anchorScratch.z < 1,
          })
        }
        push('core', rig.anchors.core)
        rig.anchors.shells.forEach((shellAnchor, i) => {
          push(`shell-${i}`, shellAnchor)
        })
        return points
      },
      update(scrub: number, timeSec: number): void {
        if (disposed || document.hidden) {
          return
        }
        // A non-finite timeSec yields dt=0 and leaves the last good
        // sample in place: one bad timestamp must not poison the
        // ambient/burst/spin accumulators for every later frame.
        const dt =
          lastTimeSec === undefined || !Number.isFinite(timeSec)
            ? 0
            : Math.min(MAX_DT, Math.max(0, timeSec - lastTimeSec))
        if (Number.isFinite(timeSec)) {
          lastTimeSec = timeSec
        }
        ambient += dt
        burst *= Math.exp(-dt * 2.2)
        if (burst < 0.001) {
          burst = 0
        }

        // Chapter pose sampled from the scrub (tracks, not tweens):
        // orbit/pitch/dist steer the camera rig, scale/tilt pose
        // the lattice itself. Scrubbing back reverses all of it.
        const clamped = Math.max(0, Math.min(1, finiteOr(scrub, 0)))
        const pose = sampleChapterPose(clamped, poseScratch)
        orbit.rotation.y = pose.rotY
        pitch.rotation.x = pose.pitchX
        camera.position.z = pose.dist
        rig.root.scale.setScalar(pose.shellScale)
        rig.root.rotation.x = pose.shellTilt

        // Scrubbed spine: shells counter-rotate on the scrub (the
        // burst adds a decaying spin-up), integrated on the ambient
        // clock so clicks and idle wakes never jump the geometry.
        for (let s = 0; s < rig.shells.length; s++) {
          const shell = rig.shells[s]
          if (shell) {
            const dir = s % 2 === 0 ? 1 : -1
            shellSpin[s] = (shellSpin[s] as number) + dt * (0.12 + s * 0.05 + burst * 2.4)
            shellSpinX[s] = (shellSpinX[s] as number) + dt * (0.05 + burst * 0.8)
            shell.rotation.y = dir * (clamped * Math.PI * 2 + (shellSpin[s] as number))
            shell.rotation.x = dir * (clamped * Math.PI * 0.75 + (shellSpinX[s] as number))
          }
        }
        const pulseWave = 0.5 + 0.5 * Math.sin(ambient * 1.4)
        crystalSpin += dt * (0.6 + burst * 3)
        rig.crystal.rotation.y = crystalSpin
        rig.crystal.scale.setScalar(1 + burst * 0.35 + pulseWave * 0.04)
        rig.coreLight.intensity = 5 + pulseWave * 4 + burst * 26
        rig.materials.crystal.emissiveIntensity = 1.1 + burst * 2.2
        machine.rotation.y = Math.sin(ambient * 0.1) * 0.06
        if (!vertexLoadOverride) {
          applyVertexLoad(measuredVertexLoad())
        }

        // Intro settle: dolly eases from +7 to the chapter distance
        // on the ambient clock — deterministic, idle-safe.
        dolly.position.z = 7 * Math.exp(-ambient * 0.5)

        // Pointer lean, smoothed inline — no per-move animation
        // objects. Drift owns it; chapters own orbit/pitch.
        pointer.x += (pointer.tx - pointer.x) * 0.06
        pointer.y += (pointer.ty - pointer.y) * 0.06
        drift.rotation.y = pointer.x * 0.08
        drift.rotation.x = -pointer.y * 0.05
        camera.lookAt(0, 0.4, 0)

        // Ping ring: expand + fade over ~0.9s of ambient time,
        // billboarded to the camera, then hidden again.
        const pingAge = pingStartAmbient < 0 ? 2 : (ambient - pingStartAmbient) / 0.9
        if (pingAge < 1) {
          ping.visible = true
          const scale = 0.7 + pingAge * 2.8
          ping.scale.set(scale, scale, scale)
          camera.getWorldQuaternion(pingQuatScratch)
          ping.quaternion.copy(pingQuatScratch)
          pingMaterial.opacity = (1 - pingAge) * 0.85
        } else if (ping.visible) {
          ping.visible = false
        }

        renderer.render(scene, camera)
      },
      settleIntro(): void {
        ambient = Math.max(ambient, 12)
        // Reset both clocks to "no previous sample" (next update /
        // setCubes sees dt=0) instead of 0: a later update(t) with
        // t=page-age would otherwise derive dt=t-0 clamped to
        // MAX_DT and spuriously advance ambient/cubeClock. Keeps
        // settleIntro idempotent at any call time.
        lastTimeSec = undefined
        lastCubeTimeSec = undefined
        dolly.position.z = 7 * Math.exp(-ambient * 0.5)
      },
      resize(): void {
        applySize()
        syncAspect()
      },
      dispose(): void {
        disposed = true
        // Listeners off first: the context teardown below must not
        // flip the mount to its fallback on the way out.
        canvas.removeEventListener('pointerdown', onCanvasPointer)
        canvas.removeEventListener('webglcontextlost', onContextLost)
        canvas.removeEventListener('webglcontextrestored', onContextRestored)
        window.removeEventListener('resize', onDensityChange)
        densityQuery?.removeEventListener('change', onDensityChange)
        // The traverse is the single dispose site for every
        // InstancedMesh (cube field, thread nodes, shell beams/nodes)
        // and every geometry/material/texture — see
        // disposeSceneResources. (Pre-disposing `cubes` / `rig.nodes`
        // here would double-dispose them.)
        disposeSceneResources(scene)
        renderer.dispose()
        // Never forceContextLoss() here: the canvas may be reused by a
        // remount (React StrictMode mount-cleanup-mount), and a lost
        // context would poison the next renderer over the same node.
      },
    }
  } catch (error) {
    // Creation failed somewhere after the renderer was built:
    // run the armed cleanup (listeners + rig + renderer) exactly
    // once and let the original error reach the mount.
    pendingContextLost = false
    creationCleanup?.()
    throw error
  }
}

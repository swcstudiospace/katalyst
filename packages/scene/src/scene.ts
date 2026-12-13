/**
 * Showcase scene rig (SPE-47635): the spectrumwebco-marketing engine
 * rig — ported in v0.2 to Katalyst's green-on-charcoal brand tokens —
 * as the shared central object, now orbited by the pooled cube field
 * instead of a static swarm: an instanced cube mesh whose per-cube
 * matrices are written from the interleaved `physics.integrate`
 * state the `showcase-field` pool steps (see `cubeField.ts`).
 *
 * House rules (motion-playbook): reached only through a dynamic
 * `import()` after first paint; instancing for every repeated solid
 * (one draw call for the whole cube field); pixel ratio fixed at
 * min(devicePixelRatio, 2) for the whole visit — the site rule is
 * that resolution is never lowered from frame timing; `compileAsync`
 * + prewarm before the first visible frame; nothing rendered while
 * hidden (the mount owns visibility; `update()` also early-outs on
 * `document.hidden`).
 */

import * as THREE from 'three'
import { clampCubeCount } from './cubeField'
import { makeRng } from './formations'

export const CHARCOAL = 0x1d1e22
export const GREEN = 0x10b050
export const GREEN_ACCENT = 0x1cc05d

/** Spectrum ink mapped onto the Katalyst palette (HITL 2026-12-10: katalyst_green). */
const INK = {
  body: 0xf2fff7,
  panel: 0xd7efe1,
  metal: 0x9fb8aa,
  green: GREEN,
  deep: 0x0b4d2c,
  crystal: 0xbdf5d4,
  glow: GREEN_ACCENT,
  edge: 0x07130c,
} as const

/** Field state is in physics units; the stage renders it at this scale. */
export const FIELD_SCALE = 0.9

export interface SceneCounts {
  /** Physics cubes in the field (instanced). */
  cubes: number
  /** Crown fins + cap/emitter/bead assembly pieces. */
  spikes: number
  /** Rotor rings (each an instanced blade ring). */
  rotorSegments: number
}

export interface ShowcaseScene {
  counts: SceneCounts
  /** Advance the spine (scrub 0..1) and ambient clock, then render. */
  update: (scrub: number, timeSec: number) => void
  /** Push fresh cube positions; interleaved [px,py,pz,vx,vy,vz]×N. */
  setCubes: (state: Float64Array, timeSec: number) => void
  /** Pointer lean in −1..1; smoothed internally, no per-move animation. */
  setPointer: (nx: number, ny: number) => void
  /**
   * Field-space point under a pointer position (NDC −1..1): the ray
   * through the pointer, intersected with the plane through the
   * field centre facing the camera. Click impulses originate here.
   */
  pickFieldPoint: (nx: number, ny: number) => [number, number, number]
  resize: () => void
  dispose: () => void
}

interface EngineMaterials {
  body: THREE.MeshStandardMaterial
  panel: THREE.MeshStandardMaterial
  metal: THREE.MeshStandardMaterial
  green: THREE.MeshStandardMaterial
  deep: THREE.MeshStandardMaterial
  glass: THREE.MeshStandardMaterial
  crystal: THREE.MeshStandardMaterial
  unit: THREE.MeshStandardMaterial
  edge: THREE.LineBasicMaterial
  ghostSolid: THREE.MeshStandardMaterial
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
    body: std(INK.body),
    panel: std(INK.panel),
    metal: std(INK.metal, { metalness: 0.45, roughness: 0.38 }),
    green: std(INK.green, {
      roughness: 0.42,
      emissive: INK.glow,
      emissiveIntensity: 0.12,
    }),
    deep: std(INK.deep, { roughness: 0.5 }),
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
    edge: new THREE.LineBasicMaterial({ color: INK.edge, transparent: true, opacity: 0.62 }),
    ghostSolid: std(INK.panel, { opacity: 1 }),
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
    g.addColorStop(0, 'rgba(11, 77, 44, 0.55)')
    g.addColorStop(0.55, 'rgba(16, 176, 80, 0.12)')
    g.addColorStop(1, 'rgba(16, 176, 80, 0)')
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
  place: (index: number, dummy: THREE.Object3D) => void,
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
  return mesh
}

function buildChassis(m: EngineMaterials): THREE.Group {
  const chassis = new THREE.Group()
  const base = solid(new THREE.CylinderGeometry(2.5, 2.72, 0.36, 8), m.body, m.edge)
  base.position.y = 0.18
  base.rotation.y = Math.PI / 8
  const deck = solid(new THREE.CylinderGeometry(2.2, 2.38, 0.26, 8), m.panel, m.edge)
  deck.position.y = 0.49
  deck.rotation.y = Math.PI / 8
  const trim = solid(new THREE.CylinderGeometry(2.56, 2.56, 0.06, 8), m.green, m.edge)
  trim.position.y = 0.36
  trim.rotation.y = Math.PI / 8
  chassis.add(base, deck, trim)
  chassis.add(
    instanced(new THREE.BoxGeometry(1.04, 0.2, 0.08), m.deep, 4, (n, dummy) => {
      const angle = (n / 4) * Math.PI * 2
      dummy.position.set(Math.sin(angle) * 2.52, 0.19, Math.cos(angle) * 2.52)
      dummy.rotation.y = angle
    }),
    instanced(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 6), m.metal, 8, (n, dummy) => {
      const angle = (n / 8) * Math.PI * 2 + Math.PI / 8
      dummy.position.set(Math.sin(angle) * 2.0, 0.64, Math.cos(angle) * 2.0)
    }),
  )
  return chassis
}

interface Piston {
  arm: THREE.Group
  head: THREE.Group
}

function buildPiston(m: EngineMaterials, angle: number, radius = 1.9): Piston {
  const arm = new THREE.Group()
  arm.rotation.y = angle
  const slide = new THREE.Group()
  slide.position.z = radius
  const housing = solid(new THREE.CylinderGeometry(0.2, 0.22, 1.05, 12), m.metal, m.edge)
  housing.position.y = 1.13
  const collar = solid(new THREE.CylinderGeometry(0.25, 0.25, 0.1, 12), m.panel, m.edge)
  collar.position.y = 0.66
  const head = new THREE.Group()
  head.position.y = 1.66
  const rod = solid(new THREE.CylinderGeometry(0.075, 0.075, 0.5, 10), m.body, m.edge)
  rod.position.y = 0.1
  const cap = solid(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 12), m.green, m.edge)
  cap.position.y = 0.36
  head.add(rod, cap)
  slide.add(housing, collar, head)
  arm.add(slide)
  return { arm, head }
}

interface Core {
  core: THREE.Group
  crystal: THREE.Mesh
  coreLight: THREE.PointLight
}

function buildCore(m: EngineMaterials): Core {
  const core = new THREE.Group()
  const lower = solid(new THREE.CylinderGeometry(1.02, 1.12, 0.3, 6), m.panel, m.edge)
  lower.position.y = 0.76
  const upper = solid(new THREE.CylinderGeometry(1.02, 1.02, 0.2, 6), m.panel, m.edge)
  upper.position.y = 3.62
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.93, 0.93, 2.66, 6, 1, true), m.glass)
  shell.position.y = 2.2
  core.add(lower, upper, shell)
  core.add(
    instanced(new THREE.BoxGeometry(0.09, 2.66, 0.09), m.metal, 6, (n, dummy) => {
      const angle = (n / 6) * Math.PI * 2
      dummy.position.set(Math.sin(angle) * 0.96, 2.2, Math.cos(angle) * 0.96)
    }),
  )
  const crystal = solid(new THREE.OctahedronGeometry(0.52, 0), m.crystal, m.edge, 1)
  crystal.scale.set(1, 2.05, 1)
  crystal.position.y = 2.2
  const coreLight = new THREE.PointLight(INK.glow, 7, 7, 1.6)
  coreLight.position.y = 2.2
  core.add(crystal, coreLight)
  return { core, crystal, coreLight }
}

interface Rotor {
  mount: THREE.Group
  spin: THREE.Group
}

const ROTOR_Y = [1.35, 2.1, 2.85]

function buildRotor(m: EngineMaterials, y: number, variant: 0 | 1 | 2, ghost = false): Rotor {
  const mount = new THREE.Group()
  mount.position.y = y
  const spin = new THREE.Group()
  const bladeMat = ghost ? m.ghostSolid : variant === 0 ? m.green : variant === 1 ? m.deep : m.panel
  const ringMat = ghost ? m.ghostSolid : m.metal
  const edge = m.edge
  const hub = solid(new THREE.TorusGeometry(1.08, 0.075, 8, 40), ringMat, edge, 40)
  hub.rotation.x = Math.PI / 2
  const rim = solid(new THREE.TorusGeometry(1.56, 0.04, 6, 48), ringMat, edge, 40)
  rim.rotation.x = Math.PI / 2
  const blades = instanced(new THREE.BoxGeometry(0.44, 0.05, 0.22), bladeMat, 14, (n, dummy) => {
    const angle = (n / 14) * Math.PI * 2
    // Blade sits at x=1.32 in a pivot rotated by angle, pitched 0.55 rad.
    const pitched = new THREE.Object3D()
    pitched.position.x = 1.32
    pitched.rotation.x = 0.55
    pitched.updateMatrix()
    const pivot = new THREE.Object3D()
    pivot.rotation.y = angle
    pivot.updateMatrix()
    dummy.matrix.multiplyMatrices(pivot.matrix, pitched.matrix)
    dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale)
  })
  spin.add(hub, rim, blades)
  mount.add(spin)
  return { mount, spin }
}

interface Crown {
  crown: THREE.Group
  emitter: THREE.Mesh
}

function buildCrown(m: EngineMaterials): Crown {
  const crown = new THREE.Group()
  const plate = solid(new THREE.CylinderGeometry(1.32, 1.18, 0.2, 8), m.body, m.edge)
  plate.position.y = 3.86
  plate.rotation.y = Math.PI / 8
  crown.add(plate)
  crown.add(
    instanced(new THREE.BoxGeometry(0.06, 0.44, 0.5), m.metal, 16, (n, dummy) => {
      const angle = (n / 16) * Math.PI * 2
      dummy.position.set(Math.sin(angle) * 0.92, 4.18, Math.cos(angle) * 0.92)
      dummy.rotation.y = angle
    }),
  )
  const cap = solid(new THREE.CylinderGeometry(0.56, 0.72, 0.26, 8), m.panel, m.edge)
  cap.position.y = 4.52
  const emitter = solid(new THREE.CylinderGeometry(0.17, 0.27, 0.5, 12), m.green, m.edge)
  emitter.position.y = 4.88
  const bead = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), m.crystal)
  bead.position.y = 5.2
  crown.add(cap, emitter, bead)
  return { crown, emitter }
}

function buildCartridge(m: EngineMaterials): THREE.Group {
  const dock = new THREE.Group()
  const body = new THREE.Group()
  const shell = solid(new THREE.BoxGeometry(1.0, 0.42, 0.52), m.body, m.edge)
  const stripe = solid(new THREE.BoxGeometry(1.01, 0.08, 0.53), m.green, m.edge)
  stripe.position.y = 0.1
  const grip = solid(new THREE.BoxGeometry(0.62, 0.14, 0.08), m.panel, m.edge)
  grip.position.set(0, -0.05, 0.3)
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.02), m.crystal)
  led.position.set(0.36, -0.08, 0.27)
  body.add(shell, stripe, grip, led)
  dock.add(body)
  return dock
}

interface EngineRig {
  root: THREE.Group
  pistons: Piston[]
  crystal: THREE.Mesh
  coreLight: THREE.PointLight
  rotors: Rotor[]
  emitter: THREE.Mesh
  materials: EngineMaterials
}

function buildEngineRig(): EngineRig {
  const materials = createMaterials()
  const root = new THREE.Group()
  const chassis = buildChassis(materials)
  const pistons = Array.from({ length: 6 }, (_, n) =>
    buildPiston(materials, (n / 6) * Math.PI * 2 + Math.PI / 6),
  )
  const { core, crystal, coreLight } = buildCore(materials)
  const rotors = ROTOR_Y.map((y, n) => buildRotor(materials, y, n as 0 | 1 | 2, n === 2))
  const { crown, emitter } = buildCrown(materials)
  const cartridges = Array.from({ length: 4 }, (_, n) => {
    const dock = buildCartridge(materials)
    dock.rotation.y = (n / 4) * Math.PI * 2
    dock.children[0]?.position.set(0, 0.24, 2.86)
    return dock
  })
  const grid = new THREE.GridHelper(16, 32, GREEN_ACCENT, GREEN_ACCENT)
  const gridMat = grid.material as THREE.LineBasicMaterial
  gridMat.transparent = true
  gridMat.opacity = 0.14
  grid.position.y = -0.01
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(4.2, 48), materials.shadow)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = -0.005
  root.add(shadow, grid, chassis, core, crown)
  for (const p of pistons) {
    root.add(p.arm)
  }
  for (const r of rotors) {
    root.add(r.mount)
  }
  for (const c of cartridges) {
    root.add(c)
  }
  return { root, pistons, crystal, coreLight, rotors, emitter, materials }
}

export interface ShowcaseSceneOptions {
  /** Physics cubes in the field — the package's headline parameter. */
  cubeCount: number
}

export async function createShowcaseScene(
  canvas: HTMLCanvasElement,
  options: ShowcaseSceneOptions,
): Promise<ShowcaseScene> {
  // The field's one shared clamp: the instanced mesh is allocated
  // for exactly the bodies the field holds — never more.
  const cubeCount = clampCubeCount(options.cubeCount)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setClearColor(CHARCOAL, 1)

  // Site rule (motion-playbook, owner 2026-10-12): the stage renders at
  // a fixed min(devicePixelRatio, 2) for the whole visit and re-applies
  // it when the screen density changes. Never lower the resolution
  // from frame timing.
  const fixedDpr = (): number => Math.min(window.devicePixelRatio || 1, 2)
  const applySize = (): void => {
    const w = canvas.clientWidth || 1
    const h = canvas.clientHeight || 1
    renderer.setPixelRatio(fixedDpr())
    renderer.setSize(w, h, false)
  }
  applySize()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(CHARCOAL)
  scene.fog = new THREE.Fog(CHARCOAL, 18, 46)

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120)
  camera.position.set(0, 2.4, 20)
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

  scene.add(new THREE.AmbientLight(0xffffff, 0.55))
  const key = new THREE.DirectionalLight(0xffffff, 1.6)
  key.position.set(6, 10, 8)
  scene.add(key)

  // Machine sits on its chassis at y≈0; recentre the rig on the
  // stage's visual centre (spine column mid-height ≈ 0.4) so camera,
  // fog and field framing keep the v0.2 engine's proven composition.
  const machine = new THREE.Group()
  const rig = buildEngineRig()
  rig.root.position.y = -2.2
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

  // compileAsync + prewarm: no half-built first frame.
  try {
    await renderer.compileAsync(scene, camera)
  } catch {
    renderer.compile(scene, camera)
  }
  renderer.render(scene, camera)

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  let disposed = false

  const counts: SceneCounts = {
    cubes: cubeCount,
    spikes: 16 + 3, // crown fins + cap/emitter/bead assembly
    rotorSegments: rig.rotors.length,
  }

  return {
    counts,
    setCubes(state: Float64Array, timeSec: number): void {
      const n = Math.min(cubeCount, Math.floor(state.length / 6))
      for (let i = 0; i < n; i++) {
        dummy.position.set(
          (state[i * 6] as number) * FIELD_SCALE,
          (state[i * 6 + 1] as number) * FIELD_SCALE,
          (state[i * 6 + 2] as number) * FIELD_SCALE,
        )
        axis.set(axes[i * 3] as number, axes[i * 3 + 1] as number, axes[i * 3 + 2] as number)
        dummy.quaternion.setFromAxisAngle(
          axis,
          (phases[i] as number) + timeSec * (rates[i] as number),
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
      pointer.tx = Math.max(-1, Math.min(1, nx))
      pointer.ty = Math.max(-1, Math.min(1, ny))
    },
    pickFieldPoint(nx: number, ny: number): [number, number, number] {
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(nx, ny), camera)
      // Plane through the field centre, facing the camera.
      const normal = new THREE.Vector3()
      camera.getWorldDirection(normal)
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3())
      const hit = new THREE.Vector3()
      if (ray.ray.intersectPlane(plane, hit) === null) {
        return [0, 0, 0]
      }
      // Cubes render at state × FIELD_SCALE as children of the
      // machine group (only the central rig carries the −2.2
      // recentring), and the group's yaw is animated every update —
      // so field space is the hit point run back through the group's
      // world transform (its matrixWorld from the last render is the
      // frame the cubes are actually shown in), with the render
      // scale undone. Skipping the inverse rotation would drift the
      // impulse origin off the clicked point by that yaw.
      const local = machine.worldToLocal(hit)
      return [local.x / FIELD_SCALE, local.y / FIELD_SCALE, local.z / FIELD_SCALE]
    },
    update(scrub: number, timeSec: number): void {
      if (disposed || document.hidden) {
        return
      }

      // Scrubbed spine: rotors counter-spin on the scrub, the
      // crystal/emitter pulse on the ambient clock, pistons breathe.
      const clamped = Math.max(0, Math.min(1, scrub))
      for (let r = 0; r < rig.rotors.length; r++) {
        const rotor = rig.rotors[r]
        if (rotor) {
          rotor.spin.rotation.y =
            (r % 2 === 0 ? 1 : -1) * (clamped * Math.PI * 2 + timeSec * (0.2 + r * 0.08))
        }
      }
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 1.4)
      rig.crystal.rotation.y = timeSec * 0.6
      rig.coreLight.intensity = 5 + pulse * 4
      rig.emitter.scale.y = 1 + pulse * 0.12
      for (let p = 0; p < rig.pistons.length; p++) {
        const piston = rig.pistons[p]
        if (piston) {
          piston.head.position.y = 1.66 + Math.sin(timeSec * 1.8 + p * 1.05) * 0.12
        }
      }
      machine.rotation.y = Math.sin(timeSec * 0.1) * 0.06

      // Pointer lean, smoothed inline — no per-move animation objects.
      pointer.x += (pointer.tx - pointer.x) * 0.06
      pointer.y += (pointer.ty - pointer.y) * 0.06
      camera.position.x = pointer.x * 1.6
      camera.position.y = 2.4 + pointer.y * 1.0
      camera.lookAt(0, 0.4, 0)

      renderer.render(scene, camera)
    },
    resize(): void {
      applySize()
      syncAspect()
    },
    dispose(): void {
      disposed = true
      window.removeEventListener('resize', onDensityChange)
      densityQuery?.removeEventListener('change', onDensityChange)
      // InstancedMesh.dispose() releases the instanceMatrix /
      // instanceColor GPU buffers (F-23); the traverse below only
      // disposes geometry/material per mesh, so without this the
      // per-instance buffers for up to MAX_CUBE_COUNT cubes leak
      // on every unmount.
      cubes.dispose()
      scene.traverse((child) => {
        const mesh = child as THREE.Mesh
        if (mesh.geometry) {
          mesh.geometry.dispose()
        }
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) {
          for (const m of mat) {
            m.dispose()
          }
        } else if (mat) {
          mat.dispose()
        }
      })
      rig.materials.shadow.map?.dispose()
      renderer.dispose()
    },
  }
}

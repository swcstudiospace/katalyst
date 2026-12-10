/**
 * Stacked Engine scene: a green-on-charcoal machine of instanced rotors,
 * a crown and stacked cubes, wrapped in a pooled particle field.
 *
 * House rules (motion-playbook): this module is only ever reached through
 * a dynamic `import()` after first paint, so `three` never blocks the
 * hero. Instanced repeats, one draw call per system, capped adaptive
 * pixel ratio, and `compileAsync` + prewarm before the first visible
 * frame. The caller drives `update()` and renders nothing while idle —
 * this module renders only inside `update()`, and never when the page
 * is hidden.
 */

import * as THREE from 'three'

export const CHARCOAL = 0x1d1e22
export const GREEN = 0x10b050
export const GREEN_ACCENT = 0x1cc05d

export interface SceneCounts {
  cubes: number
  spikes: number
  rotorSegments: number
  particles: number
}

export interface EngineScene {
  counts: SceneCounts
  /** Advance the spine (scrub 0..1), ambient clock and pointer lean, then render. */
  update: (scrub: number, timeSec: number) => void
  /** Push fresh particle positions; interleaved [px,py,pz,vx,vy,vz]×N. */
  setParticles: (state: Float64Array) => void
  /** Pointer lean in −1..1; smoothed internally, no per-move animation. */
  setPointer: (nx: number, ny: number) => void
  resize: () => void
  dispose: () => void
}

function buildStackedCubes(root: THREE.Group, material: THREE.Material): number {
  const rings = 14
  const perRing = 42
  const count = rings * perRing
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), material, count)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const s = new THREE.Vector3(1, 1, 1)
  const p = new THREE.Vector3()
  let i = 0
  for (let r = 0; r < rings; r++) {
    const radius = 4.6 - r * 0.16
    const y = -3.4 + r * 0.52
    for (let k = 0; k < perRing; k++) {
      const a = (k / perRing) * Math.PI * 2 + r * 0.22
      p.set(Math.cos(a) * radius, y, Math.sin(a) * radius)
      e.set(0, -a, 0)
      q.setFromEuler(e)
      m.compose(p, q, s)
      mesh.setMatrixAt(i, m)
      i += 1
    }
  }
  mesh.instanceMatrix.needsUpdate = true
  root.add(mesh)
  return count
}

function buildCrown(root: THREE.Group, material: THREE.Material): number {
  const spikes = 28
  const mesh = new THREE.InstancedMesh(new THREE.ConeGeometry(0.22, 1.1, 6), material, spikes)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const s = new THREE.Vector3(1, 1, 1)
  const p = new THREE.Vector3()
  for (let k = 0; k < spikes; k++) {
    const a = (k / spikes) * Math.PI * 2
    p.set(Math.cos(a) * 2.5, 4.6, Math.sin(a) * 2.5)
    e.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35)
    q.setFromEuler(e)
    m.compose(p, q, s)
    mesh.setMatrixAt(k, m)
  }
  mesh.instanceMatrix.needsUpdate = true
  root.add(mesh)
  return spikes
}

export async function createEngineScene(
  canvas: HTMLCanvasElement,
  particleCount: number,
): Promise<EngineScene> {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setClearColor(CHARCOAL, 1)

  // Capped adaptive DPR: start at min(dpr, 2), step down when slow.
  const dprSteps = [Math.min(window.devicePixelRatio || 1, 2), 1.5, 1.25, 1].filter(
    (v, i, all) => all.indexOf(v) === i,
  )
  let dprIndex = 0
  let slowFrames = 0
  let lastFrameAt = performance.now()
  const applySize = (): void => {
    const w = canvas.clientWidth || 1
    const h = canvas.clientHeight || 1
    renderer.setPixelRatio(dprSteps[dprIndex] ?? 1)
    renderer.setSize(w, h, false)
  }
  applySize()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(CHARCOAL)
  scene.fog = new THREE.Fog(CHARCOAL, 18, 46)

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120)
  camera.position.set(0, 2.4, 16)
  const syncAspect = (): void => {
    const w = canvas.clientWidth || 1
    const h = canvas.clientHeight || 1
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  syncAspect()

  scene.add(new THREE.AmbientLight(0xffffff, 0.55))
  const key = new THREE.DirectionalLight(0xffffff, 1.6)
  key.position.set(6, 10, 8)
  scene.add(key)
  const rim = new THREE.DirectionalLight(GREEN_ACCENT, 1.1)
  rim.position.set(-7, 4, -6)
  scene.add(rim)

  const machine = new THREE.Group()
  scene.add(machine)

  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x2a2e35,
    roughness: 0.5,
    metalness: 0.8,
  })
  const greenMetal = new THREE.MeshStandardMaterial({
    color: GREEN,
    roughness: 0.35,
    metalness: 0.6,
    emissive: GREEN,
    emissiveIntensity: 0.25,
  })
  const accentMetal = new THREE.MeshStandardMaterial({
    color: GREEN_ACCENT,
    roughness: 0.3,
    metalness: 0.5,
    emissive: GREEN_ACCENT,
    emissiveIntensity: 0.45,
  })

  // Base plinth + spine column (the anime-scrubbed spine).
  const base = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.9, 0.7, 64), darkMetal)
  base.position.y = -4.2
  machine.add(base)
  const spine = new THREE.Group()
  machine.add(spine)
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 9.4, 24), greenMetal)
  spine.add(column)
  const crownRing = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.16, 12, 72), accentMetal)
  crownRing.rotation.x = Math.PI / 2
  crownRing.position.y = 4.1
  spine.add(crownRing)

  // Rotor rings around the column.
  const rotors: THREE.Mesh[] = []
  for (let r = 0; r < 3; r++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.4 + r * 0.7, 0.1, 10, 96),
      r === 1 ? accentMetal : greenMetal,
    )
    ring.rotation.x = Math.PI / 2 + (r - 1) * 0.12
    ring.position.y = -1.6 + r * 1.7
    machine.add(ring)
    rotors.push(ring)
  }

  const cubes = buildStackedCubes(machine, darkMetal)
  const spikes = buildCrown(spine, accentMetal)

  // Particle field: one Points draw call, positions fed by pool beats.
  const positions = new Float32Array(particleCount * 3)
  const particleGeometry = new THREE.BufferGeometry()
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const particles = new THREE.Points(
    particleGeometry,
    new THREE.PointsMaterial({
      color: GREEN_ACCENT,
      size: 0.045,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  machine.add(particles)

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
    cubes,
    spikes,
    rotorSegments: rotors.length,
    particles: particleCount,
  }

  return {
    counts,
    setParticles(state: Float64Array): void {
      const n = Math.min(particleCount, Math.floor(state.length / 6))
      for (let i = 0; i < n; i++) {
        positions[i * 3] = state[i * 6] * 0.9
        positions[i * 3 + 1] = state[i * 6 + 1] * 0.9
        positions[i * 3 + 2] = state[i * 6 + 2] * 0.9
      }
      particleGeometry.attributes.position.needsUpdate = true
    },
    setPointer(nx: number, ny: number): void {
      pointer.tx = Math.max(-1, Math.min(1, nx))
      pointer.ty = Math.max(-1, Math.min(1, ny))
    },
    update(scrub: number, timeSec: number): void {
      if (disposed || document.hidden) {
        return
      }
      const now = performance.now()
      const frameMs = now - lastFrameAt
      lastFrameAt = now
      if (frameMs > 26 && dprIndex < dprSteps.length - 1) {
        slowFrames += 1
        if (slowFrames >= 30) {
          dprIndex += 1
          slowFrames = 0
          applySize()
        }
      } else if (frameMs < 17) {
        slowFrames = 0
      }

      // Scrubbed spine: four full turns across the section + ambient drift.
      const clamped = Math.max(0, Math.min(1, scrub))
      spine.rotation.y = clamped * Math.PI * 4 + timeSec * 0.12
      spine.position.y = Math.sin(clamped * Math.PI) * 0.6
      for (let r = 0; r < rotors.length; r++) {
        const ring = rotors[r]
        if (ring) {
          ring.rotation.z =
            (r % 2 === 0 ? 1 : -1) * (clamped * Math.PI * 2 + timeSec * (0.2 + r * 0.08))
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
      renderer.dispose()
    },
  }
}

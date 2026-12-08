export interface Project {
  id: string
  name: string
  layer: string
  status: 'stable' | 'beta' | 'spike'
  description: string
}

export interface PersonRow {
  id: number
  name: string
  role: string
  score: number
}

const PROJECTS: Array<Project> = [
  {
    id: 'emp-shell',
    name: 'EMP shell',
    layer: 'Build',
    status: 'stable',
    description: 'Rspack + Module Federation 2 host that drives every Katalyst app.',
  },
  {
    id: 'tanstack-data',
    name: 'TanStack data layer',
    layer: 'Data',
    status: 'stable',
    description: 'Query, Router, Table, Form and Virtual wired into the framework packages.',
  },
  {
    id: 'multithreading',
    name: 'Multithreading core',
    layer: 'Native',
    status: 'spike',
    description: 'napi-rs rayon pool with typed kernels and a Web Worker + WASM browser backend.',
  },
  {
    id: 'create-katalyst',
    name: 'create-katalyst',
    layer: 'Tooling',
    status: 'beta',
    description: 'The scaffolding CLI that stamps out new Katalyst projects.',
  },
]

const FIRST_NAMES = [
  'Ada',
  'Bram',
  'Cleo',
  'Dario',
  'Elin',
  'Farid',
  'Greta',
  'Hugo',
  'Ines',
  'Jonas',
  'Kira',
  'Liam',
  'Mira',
  'Nils',
  'Opal',
  'Priya',
  'Quinn',
  'Rosa',
  'Stefan',
  'Tara',
]

const ROLES = ['Engineer', 'Designer', 'Analyst', 'Operator', 'Reviewer']

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Local async data source for the example app. Stands in for a network
 * fetch so routes and tests never depend on an external service.
 */
export async function fetchProjects(delayMs = 25): Promise<Array<Project>> {
  await new Promise((resolve) => setTimeout(resolve, delayMs))
  return PROJECTS.map((project) => ({ ...project }))
}

/** Deterministic row generator shared by the table and virtual-list examples. */
export function generateRows(count: number, seed = 42): Array<PersonRow> {
  const random = mulberry32(seed)
  const rows: Array<PersonRow> = []
  for (let i = 0; i < count; i++) {
    const first = FIRST_NAMES[Math.floor(random() * FIRST_NAMES.length)] ?? 'Ada'
    rows.push({
      id: i + 1,
      name: `${first} ${String.fromCharCode(65 + Math.floor(random() * 26))}.`,
      role: ROLES[Math.floor(random() * ROLES.length)] ?? 'Engineer',
      score: Math.floor(random() * 1000),
    })
  }
  return rows
}

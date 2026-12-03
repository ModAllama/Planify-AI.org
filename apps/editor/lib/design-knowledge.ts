import fs from 'node:fs'
import path from 'node:path'

// Knowledge tools for the design agent (step 7B4c). READ-ONLY: they never touch the plan or the
// editor scene. Server only (reads files under skills/house-design/).
//   load_skill(name)               -> text of knowledge/<name>.md
//   search_reference_layouts(...)  -> the closest example layouts (JSON files in reference_layouts/)
// The search is a plain filter today. It sits behind one function (searchLayouts) so a vector DB can
// replace it later without touching the agent.

export const SKILL_NAMES = ['saudi_building_code', 'spatial_planning'] as const
export type SkillName = (typeof SKILL_NAMES)[number]

export type RefLayout = {
  id: string
  label: string
  lot: { width: number; depth: number }
  bedrooms: number
  features: string[]
  rationale: string
  rooms: { name: string; type: string; x: number; z: number; w: number; d: number }[]
  adjacency: { a: string; b: string; rule: string }[]
}

const FALLBACK: Record<SkillName, string> = {
  saudi_building_code:
    'No verified code values are loaded. Do not state any value as "code". Working assumptions: 1.5 m free inside the lot, rooms at most 55% of the lot area. Custom defaults (not code): in a multi-floor house the maid room goes on an upper floor (or the roof) with a small bathroom beside it, and the laundry too when one is asked for; reception rooms (majlis, living, dining) and the driver room stay on the ground floor.',
  spatial_planning:
    'Guest zone (entrance, majlis) apart from bedrooms. One hall reaching every room. Kitchen next to dining. Each bedroom next to a bathroom. Rows of rooms with straight edges.',
}

function roots(): string[] {
  return [
    path.join(process.cwd(), 'skills', 'house-design'),
    path.join(process.cwd(), 'apps', 'editor', 'skills', 'house-design'),
  ]
}

export function isSkillName(v: string): v is SkillName {
  return (SKILL_NAMES as readonly string[]).includes(v)
}

/** The notes the agent can load: the built-in names plus every .md file in skills/house-design/knowledge/. */
export function listSkills(): string[] {
  const found = new Set<string>(SKILL_NAMES)
  for (const root of roots()) {
    try {
      for (const f of fs.readdirSync(path.join(root, 'knowledge'))) {
        if (f.endsWith('.md') && f.toLowerCase() !== 'readme.md') found.add(f.slice(0, -3))
      }
      break
    } catch {}
  }
  return [...found].filter((n) => /^[a-z0-9_-]{1,40}$/.test(n))
}

export function loadKnowledge(name: string): { text: string; source: 'file' | 'built-in' } {
  if (!/^[a-z0-9_-]{1,40}$/.test(name)) return { text: '', source: 'built-in' }
  for (const root of roots()) {
    try {
      return { text: fs.readFileSync(path.join(root, 'knowledge', `${name}.md`), 'utf8').trim(), source: 'file' }
    } catch {}
  }
  return { text: isSkillName(name) ? FALLBACK[name] : '', source: 'built-in' }
}

let layoutCache: RefLayout[] | null = null

export function loadLayouts(): RefLayout[] {
  if (layoutCache) return layoutCache
  const out: RefLayout[] = []
  for (const root of roots()) {
    const dir = path.join(root, 'reference_layouts')
    let files: string[] = []
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
    } catch {
      continue
    }
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
        const m = j.metadata
        if (!m || !Array.isArray(j.rooms)) continue
        out.push({
          id: String(m.id ?? f),
          label: String(m.label ?? ''),
          lot: { width: Number(m.plot_dimensions?.width) || 0, depth: Number(m.plot_dimensions?.depth) || 0 },
          bedrooms: Number(m.bedrooms) || 0,
          features: Array.isArray(m.features) ? m.features.map(String) : [],
          rationale: String(m.design_rationale ?? ''),
          rooms: j.rooms,
          adjacency: Array.isArray(j.adjacency) ? j.adjacency : [],
        })
      } catch {}
    }
    if (out.length > 0) break
  }
  layoutCache = out
  return out
}

export type LayoutQuery = { bedrooms?: number; lotWidth?: number; lotDepth?: number; features?: string[]; limit?: number }

/** Closest layouts first. Lower distance is better: bedrooms matter most, then lot size, then features. */
export function searchLayouts(q: LayoutQuery, all: RefLayout[] = loadLayouts()): RefLayout[] {
  const want = (q.features ?? []).map((f) => f.toLowerCase())
  const scored = all.map((l) => {
    let dist = 0
    if (q.bedrooms) dist += Math.abs(l.bedrooms - q.bedrooms) * 10
    if (q.lotWidth && q.lotDepth && l.lot.width && l.lot.depth) {
      dist += (Math.abs(l.lot.width - q.lotWidth) + Math.abs(l.lot.depth - q.lotDepth)) / 2
    }
    const have = l.features.map((f) => f.toLowerCase())
    for (const f of want) if (!have.includes(f)) dist += 6
    for (const f of have) if (!want.includes(f) && q.features) dist += 3
    return { l, dist }
  })
  scored.sort((a, b) => a.dist - b.dist)
  return scored.slice(0, Math.max(1, Math.min(2, q.limit ?? 2))).map((s) => s.l)
}

const n = (v: number) => String(Number(v.toFixed(2)))

/** Compact text for the prompt: rows of "name type WxD at x,z" plus the neighbour pairs and the rationale. */
export function formatLayout(l: RefLayout): string {
  const rooms = l.rooms.map((r) => `${r.name} (${r.type}) ${n(r.w)}x${n(r.d)} at x=${n(r.x)} z=${n(r.z)}`).join('; ')
  const pairs = l.adjacency.map((p) => `${p.a} ${p.rule} ${p.b}`).join('; ')
  return `${l.id} [${l.lot.width}x${l.lot.depth} lot, ${l.bedrooms} bedrooms${l.features.length ? `, ${l.features.join(', ')}` : ''}] ${l.label}\nWhy: ${l.rationale}\nRooms: ${rooms}\nPairs: ${pairs}`
}

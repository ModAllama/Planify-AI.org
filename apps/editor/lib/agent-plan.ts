import polygonClipping from 'polygon-clipping'
import { z } from 'zod'
import { simplifyRooms, weldRooms, type GRoom } from './geometry-check'

// Plan format the assistant may return (step 7B3). Pure module: no server imports,
// so the client panel can use it for the preview. Nothing here touches the scene.

export const MAX_ROOMS = 20
export const MAX_COORD = 100 // metres, from the origin
export const MIN_ROOM_AREA = 4 // m2
export const MAX_ROOM_AREA = 400 // m2

const point = z.array(z.number().finite()).length(2)

const opening = z.object({
  wallIndex: z.number().int().min(0),
  t: z.number().min(0).max(1).optional(),
  width: z.number().positive().max(6).optional(),
  height: z.number().positive().max(4).optional(),
})

export const roomSchema = z.object({
  name: z.string().trim().min(1).max(60),
  polygon: z.array(point).min(3).max(12),
  doors: z.array(opening).max(6).optional(),
  windows: z.array(opening).max(8).optional(),
})

export const planSchema = z.object({
  rooms: z.array(roomSchema).min(1).max(MAX_ROOMS),
  note: z.string().max(400).optional(),
  // Two-floor designs (step 7B4d). level: which storey this plan is for. frame: [minX, minZ, maxX, maxZ, area]
  // of the GROUND floor, so both floors are scaled and moved the same way and the stair stays aligned.
  level: z.enum(['ground', 'upper']).optional(),
  frame: z.array(z.number().finite()).length(5).optional(),
})

export type PlanRoom = z.infer<typeof roomSchema>
export type Plan = z.infer<typeof planSchema>
type Pt = [number, number]

export function polygonArea(poly: number[][]): number {
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as number[]
    const b = poly[(i + 1) % poly.length] as number[]
    sum += (a[0] as number) * (b[1] as number) - (b[0] as number) * (a[1] as number)
  }
  return Math.abs(sum) / 2
}

function cross(o: Pt, a: Pt, b: Pt) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

const EPS = 1e-9

/** True when the segments cross at a point inside both (touching ends or collinear overlap do not count). */
function properCross(a: Pt, b: Pt, c: Pt, d: Pt) {
  // Crossing counts only when the walls really go through each other: an end that is within 1 cm of the other wall is
  // rounding, not an overlap (slanted shared walls cannot be exact to the millimetre after rounding, agent-dev-76).
  const TOL = 0.01
  const lab = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const lcd = Math.hypot(d[0] - c[0], d[1] - c[1]) || 1
  const d1 = cross(a, b, c) / lab
  const d2 = cross(a, b, d) / lab
  const d3 = cross(c, d, a) / lcd
  const d4 = cross(c, d, b) / lcd
  return d1 * d2 < 0 && Math.min(Math.abs(d1), Math.abs(d2)) > TOL && d3 * d4 < 0 && Math.min(Math.abs(d3), Math.abs(d4)) > TOL
}

function edges(poly: number[][]): [Pt, Pt][] {
  return poly.map((p, i) => [p as Pt, poly[(i + 1) % poly.length] as Pt])
}

function selfIntersects(poly: number[][]): boolean {
  const e = edges(poly)
  for (let i = 0; i < e.length; i++) {
    for (let j = i + 1; j < e.length; j++) {
      if (j === i + 1 || (i === 0 && j === e.length - 1)) continue
      if (properCross(e[i]![0], e[i]![1], e[j]![0], e[j]![1])) return true
    }
  }
  return false
}

function centroid(poly: number[][]): Pt {
  let x = 0
  let z = 0
  for (const p of poly) {
    x += p[0] as number
    z += p[1] as number
  }
  return [x / poly.length, z / poly.length]
}

function inside(pt: Pt, poly: number[][]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as number[]
    const b = poly[j] as number[]
    const intersects =
      (a[1] as number) > pt[1] !== (b[1] as number) > pt[1] &&
      pt[0] <
        (((b[0] as number) - (a[0] as number)) * (pt[1] - (a[1] as number))) /
          ((b[1] as number) - (a[1] as number)) +
          (a[0] as number)
    if (intersects) hit = !hit
  }
  return hit
}

/** Two rooms overlap when their walls cross or one's middle lies inside the other. Shared edges are fine. */
export function roomsOverlap(a: number[][], b: number[][]): boolean {
  for (const [p, q] of edges(a)) {
    for (const [r, s] of edges(b)) if (properCross(p, q, r, s)) return true
  }
  // agent-dev-80: a concave room (a hall around a stair) can have its centroid inside its neighbour, so measure the shared AREA instead
  try {
    const ring = (p: number[][]) => [[...p.map((v) => [v[0] as number, v[1] as number] as [number, number])]]
    const res = polygonClipping.intersection(ring(a) as never, ring(b) as never)
    let ar = 0
    for (const poly of res) {
      const r = poly[0] ?? []
      ar += Math.abs(r.reduce((t, p, i) => { const q = r[(i + 1) % r.length] as [number, number]; return t + p[0] * q[1] - q[0] * p[1] }, 0) / 2)
    }
    return ar > 0.05
  } catch {
    return inside(centroid(a), b) || inside(centroid(b), a)
  }
}

/** agent-dev-82: removes overlaps left by rounding. For each overlapping pair the smaller room gives up the shared sliver (polygon difference),
 *  so the two rooms then share exactly one line. Rooms are never dropped and never grow. Up to 3 passes. */
export function healOverlaps<T extends { polygon: number[][] }>(rooms: T[]): T[] {
  const areaOf = (p: number[][]) => Math.abs(p.reduce((t, a, i) => { const q = p[(i + 1) % p.length] as number[]; return t + (a[0] as number) * (q[1] as number) - (q[0] as number) * (a[1] as number) }, 0) / 2)
  const out = rooms.map((r) => ({ ...r }))
  for (let pass = 0; pass < 3; pass++) {
    let changed = false
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i] as T
        const b = out[j] as T
        if (!roomsOverlap(a.polygon, b.polygon)) continue
        const [keep, lose] = areaOf(a.polygon) >= areaOf(b.polygon) ? [a, b] : [b, a]
        try {
          const ring = (p: number[][]) => [[...p.map((v) => [v[0] as number, v[1] as number] as [number, number])]]
          const res = polygonClipping.difference(ring(lose.polygon) as never, ring(keep.polygon) as never)
          let best: number[][] | null = null
          let bestA = 0
          for (const poly of res) {
            const r = (poly[0] ?? []).slice(0, -1) as number[][]
            const ar = r.length >= 3 ? areaOf(r) : 0
            if (ar > bestA) { bestA = ar; best = r }
          }
          if (best && bestA >= 0.5 * areaOf(lose.polygon)) { (lose as { polygon: number[][] }).polygon = best; changed = true }
        } catch {
          // leave the pair as it is
        }
      }
    }
    if (!changed) break
  }
  return out
}

// Usual upper bounds for a villa, by room name. Only warnings: the user decides.
const TYPE_CAPS: [RegExp, number][] = [
  [/bath|toilet|wc|\u062d\u0645\u0627\u0645/i, 12],
  [/laundry|store|storage|pantry|\u0645\u063a\u0633\u0644\u0629|\u0645\u062e\u0632\u0646/i, 12],
  [/entr|lobby|foyer|\u0645\u062f\u062e\u0644/i, 20],
  [/bed|\u0646\u0648\u0645/i, 30],
  [/kitchen|\u0645\u0637\u0628\u062e/i, 30],
  [/dining|\u0637\u0639\u0627\u0645|\u0633\u0641\u0631\u0629/i, 30],
  [/majlis|living|sitting|\u0645\u062c\u0644\u0633|\u0645\u0639\u064a\u0634\u0629|\u0635\u0627\u0644\u0629/i, 45],
  [/court|garden|\u0641\u0646\u0627\u0621|\u062d\u062f\u064a\u0642\u0629/i, 80],
]

export type PlanProblem = { room?: string; code: string; message: string }

export type PlanResult =
  | { ok: true; plan: Plan; areas: number[]; warnings: string[] }
  | { ok: false; problems: PlanProblem[] }

export function validatePlan(raw: unknown): PlanResult {
  const parsed = planSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      problems: [{ code: 'schema', message: parsed.error.issues[0]?.message ?? 'invalid plan' }],
    }
  }
  const plan = parsed.data
  const problems: PlanProblem[] = []
  const areas: number[] = []
  const names = new Set<string>()
  for (const room of plan.rooms) {
    const key = room.name.toLowerCase()
    if (names.has(key)) problems.push({ room: room.name, code: 'duplicate_name', message: 'duplicate room name' })
    names.add(key)
    if (room.polygon.some((p) => p.some((v) => Math.abs(v) > MAX_COORD))) {
      problems.push({ room: room.name, code: 'out_of_range', message: `coordinates beyond ${MAX_COORD} m` })
    }
    if (selfIntersects(room.polygon)) {
      problems.push({ room: room.name, code: 'self_intersect', message: 'polygon crosses itself' })
    }
    const area = Math.round(polygonArea(room.polygon) * 100) / 100
    areas.push(area)
    if (area < MIN_ROOM_AREA) problems.push({ room: room.name, code: 'too_small', message: `area ${area} m2 is under ${MIN_ROOM_AREA}` })
    if (area > MAX_ROOM_AREA) problems.push({ room: room.name, code: 'too_large', message: `area ${area} m2 is over ${MAX_ROOM_AREA}` })
    for (const d of [...(room.doors ?? []), ...(room.windows ?? [])]) {
      if (d.wallIndex >= room.polygon.length) {
        problems.push({ room: room.name, code: 'bad_wall_index', message: `wallIndex ${d.wallIndex} has no edge` })
      }
    }
  }
  for (let i = 0; i < plan.rooms.length; i++) {
    for (let j = i + 1; j < plan.rooms.length; j++) {
      const a = plan.rooms[i]!
      const b = plan.rooms[j]!
      if (roomsOverlap(a.polygon, b.polygon)) {
        problems.push({ room: `${a.name} / ${b.name}`, code: 'overlap', message: 'rooms overlap' })
      }
    }
  }
  const warnings: string[] = []
  plan.rooms.forEach((room, i) => {
    const cap = TYPE_CAPS.find(([pattern]) => pattern.test(room.name))
    if (cap && (areas[i] as number) > cap[1]) {
      warnings.push(`${room.name}: ${areas[i]} m2 is large for this room type (usual maximum ${cap[1]} m2)`)
    }
  })
  return problems.length > 0 ? { ok: false, problems } : { ok: true, plan, areas, warnings }
}

export type Bounds = { minX: number; minZ: number; maxX: number; maxZ: number }
export type FitReport = {
  scale: number
  lotWidth: number
  lotDepth: number
  lotArea: number
  totalBefore: number
  totalAfter: number
}

const snap = (v: number) => Number((Math.round(v / 0.05) * 0.05).toFixed(2))

/**
 * Fits a plan to the lot: one uniform scale (never up) so the plan stays inside the lot minus a
 * margin and covers at most maxCoverage of the lot, then centres it. A uniform scale keeps shared
 * edges shared. Coordinates snap to 5 cm (equal inputs give equal outputs). Doors and windows
 * keep their edge index and position along the edge.
 */
export function fitPlanToLot(
  plan: Plan,
  lot: Bounds,
  opts: { maxCoverage?: number; margin?: number } = {},
): { ok: true; plan: Plan; report: FitReport } | { ok: false; error: string } {
  const maxCoverage = opts.maxCoverage ?? 0.6
  const margin = opts.margin ?? 1.5
  const lotWidth = lot.maxX - lot.minX
  const lotDepth = lot.maxZ - lot.minZ
  const availW = lotWidth - 2 * margin
  const availD = lotDepth - 2 * margin
  if (!(availW > 3 && availD > 3)) return { ok: false, error: 'The lot is too small for a plan.' }
  const pts = plan.rooms.flatMap((r) => r.polygon)
  const own = {
    minX: Math.min(...pts.map((p) => p[0] as number)),
    maxX: Math.max(...pts.map((p) => p[0] as number)),
    minZ: Math.min(...pts.map((p) => p[1] as number)),
    maxZ: Math.max(...pts.map((p) => p[1] as number)),
  }
  // With a frame (two-floor designs) both floors use the ground floor's box and area for the fit.
  const f = plan.frame
  const { minX, maxX, minZ, maxZ } = f ? { minX: f[0] as number, minZ: f[1] as number, maxX: f[2] as number, maxZ: f[3] as number } : own
  const planW = maxX - minX
  const planD = maxZ - minZ
  if (!(planW > 0 && planD > 0)) return { ok: false, error: 'The plan has no size.' }
  const ownArea = plan.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
  const totalBefore = f ? Math.max(f[4] as number, ownArea) : ownArea
  const lotArea = lotWidth * lotDepth
  const scale = Math.min(
    1,
    availW / planW,
    availD / planD,
    Math.sqrt((maxCoverage * lotArea) / totalBefore),
  )
  if (scale < 0.4) {
    return {
      ok: false,
      error: `The plan is far too large for the lot (it would need ${Math.round(scale * 100)}% scale). Ask for fewer or smaller rooms.`,
    }
  }
  const cx = (lot.minX + lot.maxX) / 2
  const cz = (lot.minZ + lot.maxZ) / 2
  const offX = cx - ((minX + maxX) / 2) * scale
  const offZ = cz - ((minZ + maxZ) / 2) * scale
  const fitted: Plan = {
    ...plan,
    rooms: plan.rooms.map((r) => ({
      ...r,
      polygon: r.polygon.map((p) => [
        snap((p[0] as number) * scale + offX),
        snap((p[1] as number) * scale + offZ),
      ]),
    })),
  }
  // agent-dev-88: snapping each room's points on its own pulls slanted shared walls apart by up to 1 cm
  // at T-junctions; weld them back together before the check so a valid plan stays valid
  fitted.rooms = simplifyRooms(weldRooms(fitted.rooms.map((r, i) => ({ id: r.name ?? String(i), polygon: r.polygon as Pt[] })) as GRoom[])).map((s, i) => ({ ...fitted.rooms[i]!, polygon: s.polygon }))
  let check = validatePlan(fitted)
  if (!check.ok && check.problems.every((p) => p.code === 'overlap')) {
    // rounding left slivers between slanted walls: heal them instead of stopping the run
    fitted.rooms = healOverlaps(fitted.rooms)
    check = validatePlan(fitted)
  }
  if (!check.ok && check.problems.every((p) => p.code === 'self_intersect')) {
    // agent-dev-86: healing left a 1 mm zigzag that crosses the polygon: drop near-duplicate and near-collinear
    // vertices, then heal once more for any sliver the cleanup reopened
    fitted.rooms = healOverlaps(simplifyRooms(fitted.rooms.map((r, i) => ({ id: r.name ?? String(i), polygon: r.polygon as Pt[] })) as GRoom[]).map((s, i) => ({ ...fitted.rooms[i]!, polygon: s.polygon })))
    check = validatePlan(fitted)
  }
  if (!check.ok) return { ok: false, error: `After fitting: ${check.problems[0]?.message ?? 'invalid'}` }
  const totalAfter = fitted.rooms.reduce((sum, r) => sum + polygonArea(r.polygon), 0)
  return {
    ok: true,
    plan: fitted,
    report: { scale, lotWidth, lotDepth, lotArea, totalBefore: ownArea, totalAfter },
  }
}

const FENCE = /```(?:json)?\s*([\s\S]*?)```/gi

/** Finds the first fenced JSON block with a "plan" key. Returns null when the reply has none. */
function parseLoose(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch {}
  // Free models often leave trailing commas or use curly quotes.
  const fixed = source
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(fixed)
  } catch {
    return undefined
  }
}

function planFrom(json: unknown): unknown {
  if (!json || typeof json !== 'object') return undefined
  const obj = json as { plan?: unknown; rooms?: unknown }
  if ('plan' in obj) return obj.plan
  if (Array.isArray(obj.rooms)) return obj
  return undefined
}

/**
 * Finds a plan in a reply: a fenced json block (with or without the "plan" key), else the
 * widest {...} in the text. Tolerates trailing commas and curly quotes. Null when there is none.
 */
export function extractPlan(text: string): { raw: unknown; textWithoutPlan: string } | null {
  for (const match of text.matchAll(FENCE)) {
    const plan = planFrom(parseLoose(match[1] as string))
    if (plan !== undefined) return { raw: plan, textWithoutPlan: text.replace(match[0], '').trim() }
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const slice = text.slice(start, end + 1)
    const plan = planFrom(parseLoose(slice))
    if (plan !== undefined) return { raw: plan, textWithoutPlan: text.replace(slice, '').trim() }
  }
  return null
}

/**
 * Judges a model's final reply. Plain text is fine. A reply that carries a plan must pass the
 * schema and geometry checks, else it is rejected (the detail holds problem codes only).
 */
export function acceptPlanReply(reply: string): { ok: true } | { ok: false; detail: string } {
  const found = extractPlan(reply)
  // A reply that starts a plan but never closes it was cut off (token limit). Treat it as a failed attempt.
  if (!found) return /"rooms"\s*:|```json/i.test(reply) ? { ok: false, detail: 'plan cut off or not valid JSON' } : { ok: true }
  const result = validatePlan(found.raw)
  if (result.ok) return { ok: true }
  return { ok: false, detail: `invalid plan: ${[...new Set(result.problems.map((p) => p.code))].join(',')}` }
}

export function plansEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PASCAL_AGENT_TOOLS === 'true'
}

export const PLAN_PROMPT = [
  'To propose rooms, reply with one short sentence and one json block, nothing else:',
  '```json',
  '{"plan":{"rooms":[{"name":"Majlis","polygon":[[0,0],[6,0],[6,5],[0,5]]}]}}',
  '```',
  'Coordinates are [x, z] metres, corners in order, rooms must not overlap but may share an edge, at most 20 rooms. It is a preview for the user, say "proposed". No building-code numbers.',
  'Sizes: if the user gives a plot as A x B, treat it as A metres by B metres and keep every corner inside 0..A and 0..B; all rooms together at most 60% of the plot. Usual room areas in m2: majlis 20-35, living 20-35, dining 12-24, kitchen 12-20, bedroom 12-20 (master up to 28), bathroom 4-8, laundry 4-8, store 4-8, entrance 6-12. Put the kitchen next to the dining room, bathrooms next to bedrooms, the majlis near the entrance. Never exceed these sizes.',
].join(' ')

export const PLAN_PROMPT_LONG = [
  'When the user asks you to lay out or build rooms, you may propose a plan. A proposal is only a preview: nothing is changed in the editor until the user presses Apply, so say "proposed", never "built".',
  'Put the plan in one fenced json block, exactly this shape, and explain it in one or two short sentences outside the block:',
  '```json',
  '{"plan":{"rooms":[{"name":"Majlis","polygon":[[0,0],[6,0],[6,5],[0,5]],"doors":[{"wallIndex":2,"t":0.5}],"windows":[{"wallIndex":0,"t":0.5}]}]}}',
  '```',
  'Rules: coordinates are [x, z] in metres, corners in order. Edge i runs from corner i to corner i+1 and wallIndex means that edge. Rooms must not overlap but may share an edge. Each room is a simple polygon of 3 to 12 corners, between 4 and 400 m2. Windows only on outer edges. Use at most 20 rooms. Do not invent building-code numbers.',
].join(' ')

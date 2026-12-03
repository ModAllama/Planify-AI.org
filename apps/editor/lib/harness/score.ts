// Plan scorer for the offline harness (agent-dev-71). Pure geometry and rules. No scene, no model, no browser.
// It measures what code can measure (coverage, gaps, overlaps, access, adjacency, sizes, shapes). It does not measure taste.
// Every weight and size below is a DEFAULT, kept in this one file, and none is a building-code number.
import { planOpenings } from '../design-access'
import { layoutReport } from '../design-layout'
import { area, intersectionArea, minInteriorAngle, type GRoom, type Pt } from '../geometry-check'

export const WEIGHTS = { coverage: 25, overlap: 15, access: 20, adjacency: 15, sizes: 10, shape: 10, angle: 5 }

// agent-dev-88: single source of the size ranges is design-layout.ts (the code fallback caps by them too)
import { SIZE_RANGE } from '../design-layout'
export { SIZE_RANGE }
/** pairs that should share a wall of at least 1 m (defaults) */
export const MUST_TOUCH: [string, string][] = [['kitchen', 'dining'], ['guest_toilet', 'majlis'], ['stairs', 'hall']]
/** pairs that should not share a wall (defaults) */
export const MUST_NOT_TOUCH: [string, string][] = [['bedroom', 'majlis'], ['master_bedroom', 'majlis']]

export type Metrics = {
  rooms: number
  coverage: number
  gapArea: number
  overlapArea: number
  outsideArea: number
  unreachable: number
  adjacencyOk: number
  adjacencyTotal: number
  sizeBad: number
  shapeFindings: number
  sharpCorners: number
}
export type Score = { score: number; metrics: Metrics; notes: string[] }

const norm = (k: string | undefined) => (k ?? 'room').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_\d+$/, '')

/** length of the wall two rooms share (m), axis-parallel or not, by sampling the edges of A against the edges of B */
export function sharedLength(a: Pt[], b: Pt[], tol = 0.05): number {
  let total = 0
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!
    const q = a[(i + 1) % a.length]!
    const dx = q[0] - p[0]
    const dz = q[1] - p[1]
    const L = Math.hypot(dx, dz)
    if (L < 1e-6) continue
    for (let j = 0; j < b.length; j++) {
      const r = b[j]!
      const s = b[(j + 1) % b.length]!
      const d1 = Math.abs((r[0] - p[0]) * dz - (r[1] - p[1]) * dx) / L
      const d2 = Math.abs((s[0] - p[0]) * dz - (s[1] - p[1]) * dx) / L
      if (d1 > tol || d2 > tol) continue
      const t1 = ((r[0] - p[0]) * dx + (r[1] - p[1]) * dz) / L
      const t2 = ((s[0] - p[0]) * dx + (s[1] - p[1]) * dz) / L
      const lo = Math.max(0, Math.min(t1, t2))
      const hi = Math.min(L, Math.max(t1, t2))
      if (hi > lo) total += hi - lo
    }
  }
  return total
}

export function scorePlan(rooms: GRoom[], site: { buildable: Pt[]; frontEdge: number }): Score {
  if (!rooms.length) return { score: 0, metrics: { rooms: 0, coverage: 0, gapArea: Math.round(area(site.buildable) * 10) / 10, overlapArea: 0, outsideArea: 0, unreachable: 0, adjacencyOk: 0, adjacencyTotal: 0, sizeBad: 0, shapeFindings: 0, sharpCorners: 0 }, notes: ['no rooms'] }
  const notes: string[] = []
  const plot = area(site.buildable)
  let roomsArea = 0
  let outside = 0
  for (const r of rooms) {
    const ar = area(r.polygon)
    roomsArea += ar
    outside += ar - intersectionArea(r.polygon, site.buildable)
  }
  let overlap = 0
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) overlap += intersectionArea(rooms[i]!.polygon, rooms[j]!.polygon)
  const covered = Math.max(0, roomsArea - overlap - outside)
  const coverage = plot > 0 ? Math.min(1, covered / plot) : 0
  const gapArea = Math.max(0, plot - covered)

  const acc = planOpenings(rooms, site)
  const unreachable = acc.unreachable.length + (acc.notes.length ? 1 : 0)

  let adjTotal = 0
  let adjOk = 0
  const kinds = rooms.map((r) => norm(r.kind))
  for (const [x, y] of MUST_TOUCH) {
    const A = rooms.filter((_, i) => kinds[i] === x)
    const B = rooms.filter((_, i) => kinds[i] === y)
    if (!A.length || !B.length) continue
    adjTotal++
    if (A.some((a) => B.some((b) => sharedLength(a.polygon, b.polygon) >= 1))) adjOk++
    else notes.push(`${x} does not touch ${y}`)
  }
  for (const [x, y] of MUST_NOT_TOUCH) {
    const A = rooms.filter((_, i) => kinds[i] === x)
    const B = rooms.filter((_, i) => kinds[i] === y)
    if (!A.length || !B.length) continue
    adjTotal++
    if (!A.some((a) => B.some((b) => sharedLength(a.polygon, b.polygon) >= 1))) adjOk++
    else notes.push(`${x} touches ${y}`)
  }

  let sizeBad = 0
  rooms.forEach((r, i) => {
    const range = SIZE_RANGE[kinds[i]!]
    if (!range) return
    const ar = area(r.polygon)
    if (ar < range[0] || ar > range[1]) {
      sizeBad++
      notes.push(`${r.id} is ${ar.toFixed(1)} m2 (usual ${range[0]} to ${range[1]})`)
    }
  })
  const shape = layoutReport(rooms, site.buildable)
  const shapeFindings = shape ? (shape.match(/\(/g) ?? []).length : 0
  if (shape) notes.push(shape)
  const sharp = rooms.filter((r) => minInteriorAngle(r.polygon) < 45).length

  const n = Math.max(1, rooms.length)
  let score = 0
  score += WEIGHTS.coverage * coverage
  score += WEIGHTS.overlap * Math.max(0, 1 - (overlap + outside) / Math.max(1, plot * 0.05))
  score += WEIGHTS.access * (1 - Math.min(1, unreachable / n))
  score += WEIGHTS.adjacency * (adjTotal ? adjOk / adjTotal : 1)
  score += WEIGHTS.sizes * (1 - Math.min(1, sizeBad / n))
  score += WEIGHTS.shape * (1 - Math.min(1, shapeFindings / n))
  score += WEIGHTS.angle * (1 - Math.min(1, sharp / n))
  const metrics: Metrics = {
    rooms: rooms.length,
    coverage: Math.round(coverage * 1000) / 1000,
    gapArea: Math.round(gapArea * 10) / 10,
    overlapArea: Math.round(overlap * 10) / 10,
    outsideArea: Math.round(outside * 10) / 10,
    unreachable,
    adjacencyOk: adjOk,
    adjacencyTotal: adjTotal,
    sizeBad,
    shapeFindings,
    sharpCorners: sharp,
  }
  return { score: Math.round(score * 10) / 10, metrics, notes }
}

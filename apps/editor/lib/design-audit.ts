// TWO audits live here (merged in agent-dev-99 after 95 accidentally replaced the first):
//   1. auditPlan/auditText (the older rect-based geometry_audit rule engine, kept verbatim): it measures a plan the
//      model drew as rectangles and reports numbered errors for the model to repair. design-state.ts, design-agent.ts
//      and design.test.ts use it.
//   2. auditFloor (agent-dev-95/96): the geometry solver audit as a CODE stage after each floor verifies, on the model
//      path and the fallback path alike:
//      - sizes stay inside the logical ranges (design-layout SIZE_RANGE: tunable defaults, never code)
//      - no overlaps (auto-fixed with the existing heal)
//      - no voids: every part of the floor outline belongs to a room; on the upper floor the outline is the ground
//        outline, so a floor never leaves an accidental gap against the floor below it
//      - every room is reachable: from a street door on the ground floor, from the stair hall on an upper floor
// All auditFloor fixes move WALLS (the same resize_room primitive the model uses, or a wall lengthened along its own
// line), so shared walls stay shared and the plan stays valid for the editor. Whatever cannot be fixed cleanly is
// reported, never forced.
import polygonClipping from 'polygon-clipping'
import { healOverlaps, MAX_ROOM_AREA, MIN_ROOM_AREA } from './agent-plan'
import { connectRooms, planOpenings, type AccessSite } from './design-access'
import { resizeRoom } from './design-edit'
import { isRect, SIZE_RANGE } from './design-layout'
import { MIN_SHARED, sharedWall } from './design-rules'
import { area, bbox, simplifyRooms, type GRoom, type Pt } from './geometry-check'

// ---------- 1. the rect-based plan audit (verbatim from before agent-dev-95) ----------

// geometry_audit: a rule engine that checks the MATH of a floor plan. It never places or moves a
// room. It only measures what the model drew and reports specific errors with numbers, so the model
// can repair exactly those. Pure module: no server imports.

export type AuditRect = { x: number; z: number; w: number; d: number }
export type AuditInput = {
  program: { name: string; kind: string; target: number }[]
  placed: Record<string, AuditRect>
  pairs: { a: string; b: string; rule: 'adjacent' | 'apart' }[] | null
  box: { x0: number; z0: number; x1: number; z1: number }
  lotArea: number
  maxCoverage: number
  /** The ground floor stair when this is the upper floor: it must sit in exactly the same place. */
  stair?: { name: string; at: AuditRect } | null
}
export type AuditIssue = {
  code: 'missing' | 'min_side' | 'area_range' | 'out_of_bounds' | 'overlap' | 'stair_moved' | 'adjacency' | 'apart' | 'area_target' | 'no_access' | 'coverage'
  /** hard: the plan is mathematically wrong or invalid. soft: legal, but breaks the design brief. */
  severity: 'hard' | 'soft'
  rooms: string[]
  message: string
  fix: string
}
export type AuditResult = { issues: AuditIssue[]; hard: number; soft: number }

const MIN_SIDE = 1.2
const MAX_SIDE = 16
const EPS = 0.01
const f = (v: number) => String(Number(v.toFixed(2)))
const poly = (p: AuditRect) => [
  [p.x, p.z],
  [p.x + p.w, p.z],
  [p.x + p.w, p.z + p.d],
  [p.x, p.z + p.d],
]
const touches = (a: AuditRect, b: AuditRect) => sharedWall(poly(a), poly(b)) >= MIN_SHARED
const overlapBox = (a: AuditRect, b: AuditRect) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const d = Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z)
  return w > EPS && d > EPS ? { w, d } : null
}
/** Gap between two rectangles along the axis where they almost touch (0 when they overlap on both axes). */
const gap = (a: AuditRect, b: AuditRect) => {
  const gx = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), 0)
  const gz = Math.max(a.z - (b.z + b.d), b.z - (a.z + a.d), 0)
  return Math.max(gx, gz)
}

/** Rooms people walk through. Bedrooms, baths, stores and laundry are dead ends. */
const TRANSIT = new Set(['hall', 'entrance', 'living', 'majlis', 'dining', 'kitchen', 'stair'])

export function auditPlan(input: AuditInput): AuditResult {
  const issues: AuditIssue[] = []
  const add = (i: AuditIssue) => issues.push(i)
  const { box } = input
  const byName = new Map(input.program.map((r) => [r.name, r]))
  const names = input.program.map((r) => r.name)

  for (const r of input.program) {
    if (!input.placed[r.name]) add({ code: 'missing', severity: 'hard', rooms: [r.name], message: `${r.name} is not placed`, fix: `place ${r.name} (about ${f(r.target)} m2)` })
  }
  for (const n of names) {
    const p = input.placed[n]
    if (!p) continue
    if (p.w < MIN_SIDE - EPS || p.d < MIN_SIDE - EPS || p.w > MAX_SIDE + EPS || p.d > MAX_SIDE + EPS) {
      add({ code: 'min_side', severity: 'hard', rooms: [n], message: `${n} is ${f(p.w)} x ${f(p.d)} m, a side is outside ${MIN_SIDE}..${MAX_SIDE} m`, fix: `resize ${n} so both sides are between ${MIN_SIDE} and ${MAX_SIDE} m` })
    }
    const area = p.w * p.d
    if (area < MIN_ROOM_AREA - EPS || area > MAX_ROOM_AREA + EPS) {
      add({ code: 'area_range', severity: 'hard', rooms: [n], message: `${n} area is ${f(area)} m2 (allowed ${MIN_ROOM_AREA}..${MAX_ROOM_AREA})`, fix: `resize ${n} to at least ${MIN_ROOM_AREA} m2, for example 2 x 2` })
    }
    const over = [
      p.x < box.x0 - EPS ? `${f(box.x0 - p.x)} m past the west edge` : '',
      p.z < box.z0 - EPS ? `${f(box.z0 - p.z)} m past the north edge` : '',
      p.x + p.w > box.x1 + EPS ? `${f(p.x + p.w - box.x1)} m past the east edge` : '',
      p.z + p.d > box.z1 + EPS ? `${f(p.z + p.d - box.z1)} m past the south edge` : '',
    ].filter(Boolean)
    if (over.length) {
      add({ code: 'out_of_bounds', severity: 'hard', rooms: [n], message: `${n} is ${over.join(', ')} (box x ${f(box.x0)}..${f(box.x1)}, z ${f(box.z0)}..${f(box.z1)})`, fix: `move or shrink ${n} inside the box` })
    }
  }
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = input.placed[names[i] as string]
      const b = input.placed[names[j] as string]
      if (!a || !b) continue
      const o = overlapBox(a, b)
      if (o) {
        add({ code: 'overlap', severity: 'hard', rooms: [names[i] as string, names[j] as string], message: `${names[i]} and ${names[j]} overlap by ${f(o.w)} x ${f(o.d)} m`, fix: `move ${names[j]} by ${f(o.w)} m in x or ${f(o.d)} m in z, or shrink one of them` })
      }
    }
  }
  if (input.stair) {
    const p = input.placed[input.stair.name]
    const g = input.stair.at
    if (p && (Math.abs(p.x - g.x) > EPS || Math.abs(p.z - g.z) > EPS || Math.abs(p.w - g.w) > EPS || Math.abs(p.d - g.d) > EPS)) {
      add({ code: 'stair_moved', severity: 'hard', rooms: [input.stair.name], message: `${input.stair.name} must be exactly at x=${f(g.x)} z=${f(g.z)} w=${f(g.w)} d=${f(g.d)} (above the ground floor stair), it is at x=${f(p.x)} z=${f(p.z)} w=${f(p.w)} d=${f(p.d)}`, fix: `set ${input.stair.name} to the ground floor stair box` })
    }
  }
  for (const pair of input.pairs ?? []) {
    const a = input.placed[pair.a]
    const b = input.placed[pair.b]
    if (!a || !b) continue
    const t = touches(a, b)
    if (pair.rule === 'adjacent' && !t) {
      const g = gap(a, b)
      add({ code: 'adjacency', severity: 'soft', rooms: [pair.a, pair.b], message: `${pair.a} should share a wall (at least ${MIN_SHARED} m) with ${pair.b}, it does not${g > 0 ? ` (gap ${f(g)} m)` : ''}`, fix: g > 0 ? `close the ${f(g)} m gap by moving or enlarging one of them` : `slide one along the shared edge so they overlap by ${MIN_SHARED} m or more` })
    }
    if (pair.rule === 'apart' && t) add({ code: 'apart', severity: 'soft', rooms: [pair.a, pair.b], message: `${pair.a} should not share a wall with ${pair.b}`, fix: `put a hall or another room between them` })
  }
  for (const r of input.program) {
    const p = input.placed[r.name]
    if (!p) continue
    const area = p.w * p.d
    if (Math.abs(area - r.target) / r.target > 0.3) {
      add({ code: 'area_target', severity: 'soft', rooms: [r.name], message: `${r.name} is ${f(area)} m2, target ${f(r.target)} m2 (more than 30% off)`, fix: `resize ${r.name} toward ${f(r.target)} m2` })
    }
  }
  // Access: everyone must be reachable from the entrance (or the hall) by walking through shared walls,
  // passing only through transit rooms (hall, living, majlis, dining, kitchen, stair), not bedrooms or baths.
  const start = input.program.filter((r) => r.kind === 'entrance' && input.placed[r.name])
  const roots = start.length ? start : input.program.filter((r) => r.kind === 'hall' && input.placed[r.name])
  if (roots.length) {
    const reached = new Set(roots.map((r) => r.name))
    const queue = roots.map((r) => r.name)
    while (queue.length) {
      const cur = queue.shift() as string
      const cp = input.placed[cur] as AuditRect
      const kind = byName.get(cur)?.kind ?? 'other'
      if (!TRANSIT.has(kind)) continue
      for (const r of input.program) {
        const p = input.placed[r.name]
        if (!p || reached.has(r.name) || !touches(cp, p)) continue
        reached.add(r.name)
        queue.push(r.name)
      }
    }
    // The entrance usually opens onto the hall: add the hall network when the entrance touches it.
    const hall = input.program.find((r) => r.kind === 'hall' && input.placed[r.name])
    if (hall && start.length && !reached.has(hall.name)) {
      add({ code: 'no_access', severity: 'soft', rooms: [start[0]!.name, hall.name], message: `${start[0]!.name} does not touch ${hall.name}, so the hall cannot be reached from the entrance`, fix: `move ${start[0]!.name} or ${hall.name} so they share a wall` })
    }
    for (const r of input.program) {
      if (!input.placed[r.name] || reached.has(r.name)) continue
      add({ code: 'no_access', severity: 'soft', rooms: [r.name], message: `${r.name} cannot be reached: it touches no hall, living or other transit room that connects to the entrance`, fix: `make ${r.name} share a wall (at least ${MIN_SHARED} m) with the hall` })
    }
  }
  const total = Object.values(input.placed).filter(Boolean).reduce((s, p) => s + p.w * p.d, 0)
  if (input.lotArea > 0 && total > input.maxCoverage * input.lotArea + 0.5) {
    add({ code: 'coverage', severity: 'soft', rooms: [], message: `rooms cover ${f(total)} m2, more than ${Math.round(input.maxCoverage * 100)}% of the lot (${f(input.maxCoverage * input.lotArea)} m2)`, fix: 'shrink the biggest rooms' })
  }
  const hard = issues.filter((i) => i.severity === 'hard').length
  return { issues, hard, soft: issues.length - hard }
}

/** The audit as text for the model: hard errors first, with numbers and a fix each. */
export function auditText(r: AuditResult, limit = 10): string {
  if (r.issues.length === 0) return 'Geometry audit: no errors. Areas, bounds, overlaps, neighbours and access are all correct.'
  const sorted = [...r.issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'hard' ? -1 : 1))
  const lines = sorted.slice(0, limit).map((i) => `- [${i.severity.toUpperCase()} ${i.code}] ${i.message}. Fix: ${i.fix}.`)
  return `Geometry audit: ${r.hard} hard error(s), ${r.soft} soft issue(s).\n${lines.join('\n')}${sorted.length > limit ? `\n(${sorted.length - limit} more)` : ''}`
}

// ---------- 2. the per-floor geometry audit stage (agent-dev-95/96) ----------

export type FloorAuditIssue = { job: 'size' | 'overlap' | 'void' | 'reach'; room: string; detail: string; fixed: boolean }
export type FloorAuditResult = { rooms: GRoom[]; issues: FloorAuditIssue[] }

/** reversible flag: NEXT_PUBLIC_PLANIFY_AUDIT=0 switches the audit off */
export const auditOff = (): boolean => typeof process !== 'undefined' && !!process.env && process.env.NEXT_PUBLIC_PLANIFY_AUDIT === '0'

/** kinds that may absorb leftover area past their usual cap (a hall is a room, so the floor has no void) */
const ABSORBING = new Set(['hall', 'corridor', 'guest_entrance', 'living', 'family_living'])
/** the stair hall is fixed across floors: never grown, never shrunk, restored exactly at the end */
const NEVER_GROW = new Set(['stairs'])

type Ring = [number, number][]
const ring = (p: Pt[]): Ring => p.map((q) => [q[0], q[1]] as [number, number])
const unring = (r: Ring): Pt[] => (r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r) as Pt[]

/** all leftover pieces of a minus b */
function diffPieces(a: Pt[], b: Pt[][]): Pt[][] {
  try {
    const clips = b.filter((p) => p.length >= 3).map((p) => [ring(p)])
    const res = (clips.length ? polygonClipping.difference([[ring(a)]], ...(clips as [Ring][])) : [[ring(a)]]) as number[][][][]
    const out: Pt[][] = []
    for (const poly of res) {
      const r = unring((poly[0] ?? []) as Ring)
      if (r.length >= 3 && area(r) >= 0.03) out.push(r)
    }
    return out
  } catch {
    return []
  }
}

function intersectAreaOf(a: Pt[], b: Pt[]): number {
  try {
    const res = polygonClipping.intersection([[ring(a)]], [[ring(b)]]) as number[][][][]
    let t = 0
    for (const poly of res) {
      const r = unring((poly[0] ?? []) as Ring)
      if (r.length >= 3) t += area(r)
    }
    return t
  } catch {
    return 0
  }
}

const distToSeg = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)
}

/** how much of a's boundary runs along b's boundary (sampled, metres) */
function sharedLength(a: Pt[], b: Pt[]): number {
  let len = 0
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!
    const q = a[(i + 1) % a.length]!
    const edge = Math.hypot(q[0] - p[0], q[1] - p[1])
    const n = Math.max(1, Math.ceil(edge / 0.25))
    for (let k = 0; k < n; k++) {
      const s: Pt = [p[0] + ((q[0] - p[0]) * (k + 0.5)) / n, p[1] + ((q[1] - p[1]) * (k + 0.5)) / n]
      let best = Infinity
      for (let j = 0; j < b.length; j++) best = Math.min(best, distToSeg(s, b[j]!, b[(j + 1) % b.length]!))
      if (best < 0.08) len += edge / n
    }
  }
  return len
}

const rangeOf = (r: GRoom): [number, number] | undefined => (r.kind ? SIZE_RANGE[r.kind] : undefined)
const centroid = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]

type Side = 'n' | 's' | 'e' | 'w'

/** the side of the room that faces a point outside it */
function sideToward(r: GRoom, c: Pt): Side {
  const b = bbox(r.polygon)
  const dw = b.minX - c[0]
  const de = c[0] - b.maxX
  const dn = b.minZ - c[1]
  const ds = c[1] - b.maxZ
  const m = Math.max(dw, de, dn, ds)
  return m === dw ? 'w' : m === de ? 'e' : m === dn ? 'n' : 's'
}

/** move one wall by delta; keeps shared walls shared. Returns the fresh rooms or null. */
function moveWall(rooms: GRoom[], id: string, side: Side, delta: number): GRoom[] | null {
  const fixed = rooms.filter((r) => NEVER_GROW.has(r.kind ?? '')).map((r) => ({ id: r.id, polygon: r.polygon }))
  const ed = resizeRoom(rooms, { id, side, delta: Math.round(delta * 100) / 100 })
  if ('error' in ed) return null
  const out = ed.rooms as GRoom[]
  // a wall move must never shift a fixed room (the stair hall repeats exactly on every floor)
  for (const f of fixed) {
    const now = out.find((r) => r.id === f.id)
    if (!now) return null
    if (now.polygon.length !== f.polygon.length || now.polygon.some((q, i) => Math.hypot(q[0] - f.polygon[i]![0], q[1] - f.polygon[i]![1]) > 1e-9)) return null
  }
  return out
}

export function auditFloor(roomsIn: GRoom[], outline: Pt[], opts: { site?: AccessSite; upper?: boolean } = {}): FloorAuditResult {
  const issues: FloorAuditIssue[] = []
  let rooms = roomsIn.map((r) => ({ ...r, polygon: r.polygon.map((p) => [...p] as Pt) }))
  if (outline.length < 3 || !rooms.length) return { rooms, issues }

  // job 2: overlaps auto-fixed
  const overlapBefore = rooms.reduce((t, r, i) => t + rooms.slice(i + 1).reduce((s, o) => s + intersectAreaOf(r.polygon, o.polygon), 0), 0)
  if (overlapBefore > 0.01) {
    rooms = healOverlaps(rooms) as GRoom[]
    const after = rooms.reduce((t, r, i) => t + rooms.slice(i + 1).reduce((s, o) => s + intersectAreaOf(r.polygon, o.polygon), 0), 0)
    issues.push({ job: 'overlap', room: '-', detail: `${overlapBefore.toFixed(1)} m2 overlapping`, fixed: after < overlapBefore - 0.005 })
  }

  // wall moves are only safe on an all-rectangle plan: on slanted or rotated rooms a moved corner kinks the
  // neighbour's slanted wall. There the audit heals overlaps and reports, and leaves geometry to the model/packer.
  const allRect = rooms.every((r) => isRect(r.polygon))

  // job 1: sizes inside the logical ranges. An oversized room pulls one wall in; the neighbour on that wall gets the strip.
  for (let i = 0; i < rooms.length && allRect; i++) {
    const r = rooms[i]!
    const rg = rangeOf(r)
    if (!rg || ABSORBING.has(r.kind ?? '') || NEVER_GROW.has(r.kind ?? '')) continue
    const a0 = area(r.polygon)
    if (a0 <= rg[1] * 1.1) {
      if (a0 < rg[0] * 0.9) issues.push({ job: 'size', room: r.id, detail: `${a0.toFixed(1)} m2 under the usual ${rg[0]} m2`, fixed: false })
      continue
    }
    for (let k = 0; k < 4; k++) {
      const cur = rooms[i]!
      const excess = area(cur.polygon) - rg[1]
      if (excess <= 0.05) break
      const b = bbox(cur.polygon)
      const w = b.maxX - b.minX
      const d = b.maxZ - b.minZ
      // the side with the longest shared edge with a neighbour
      let bestSide: Side = 'n'
      let bestShared = -1
      for (const side of ['n', 's', 'e', 'w'] as Side[]) {
        const stripBox: Pt[] =
          side === 'n' ? [[b.minX, b.minZ], [b.maxX, b.minZ], [b.maxX, b.minZ + 0.5], [b.minX, b.minZ + 0.5]]
          : side === 's' ? [[b.minX, b.maxZ - 0.5], [b.maxX, b.maxZ - 0.5], [b.maxX, b.maxZ], [b.minX, b.maxZ]]
          : side === 'w' ? [[b.minX, b.minZ], [b.minX + 0.5, b.minZ], [b.minX + 0.5, b.maxZ], [b.minX, b.maxZ]]
          : [[b.maxX - 0.5, b.minZ], [b.maxX, b.minZ], [b.maxX, b.maxZ], [b.maxX - 0.5, b.maxZ]]
        let shared = 0
        for (const o of rooms) if (o.id !== cur.id) shared = Math.max(shared, sharedLength(stripBox, o.polygon))
        if (shared > bestShared) { bestShared = shared; bestSide = side }
      }
      const edgeLen = bestSide === 'n' || bestSide === 's' ? w : d
      const perp = bestSide === 'n' || bestSide === 's' ? d : w
      const depth = Math.max(0.15, Math.min(excess / Math.max(0.5, edgeLen), 0.3 * perp))
      // a shrink must hand the strip to the neighbour; if it would open a void instead, keep the room oversized and report
      const voidBefore = diffPieces(outline, rooms.map((x) => x.polygon)).reduce((t2, p2) => t2 + area(p2), 0)
      const next = moveWall(rooms, cur.id, bestSide, -depth)
      if (!next) break
      const voidAfter = diffPieces(outline, next.map((x) => x.polygon)).reduce((t2, p2) => t2 + area(p2), 0)
      if (voidAfter > voidBefore + 0.05) break
      rooms = next
    }
    issues.push({ job: 'size', room: r.id, detail: `${a0.toFixed(1)} m2 over the usual ${rg[1]} m2`, fixed: area(rooms[i]!.polygon) <= rg[1] * 1.1 + 0.05 })
  }

  if (!allRect) {
    for (const r of rooms) {
      const rg = rangeOf(r)
      if (!rg || ABSORBING.has(r.kind ?? '') || NEVER_GROW.has(r.kind ?? '')) continue
      const a = area(r.polygon)
      if (a > rg[1] * 1.1) issues.push({ job: 'size', room: r.id, detail: `${a.toFixed(1)} m2 over the usual ${rg[1]} m2 (slanted plan, left for the model)`, fixed: false })
    }
  }

  // job 3: no voids. A leftover piece is filled ONLY in the clean case: exactly one adjacent room, the piece
  // spans that room's whole facing wall, and the wall can move straight across the piece (rect extension). Anything
  // else is reported and left for the packer or the model, never forced into broken geometry.
  for (let iter = 0; iter < 6 && allRect; iter++) {
    const voids = diffPieces(outline, rooms.map((r) => r.polygon))
    if (!voids.length) break
    let progressed = false
    for (const piece of voids) {
      const pa = area(piece)
      const c = centroid(piece)
      const scored = rooms
        .filter((r) => !NEVER_GROW.has(r.kind ?? ''))
        .map((r) => ({ r, shared: sharedLength(piece, r.polygon) }))
        .filter((x) => x.shared > 0.15)
        .sort((p, q) => q.shared - p.shared)
      if (scored.length !== 1) continue // several neighbours: splitting a void safely is the packer's job, report it
      const pick = scored[0]!.r
      if (!isRect(pick.polygon) || piece.length > 5) continue
      const pb = bbox(piece)
      const rb = bbox(pick.polygon)
      const side = sideToward(pick, c)
      // the piece must span the room's full facing wall (else the wall move eats the room next to the piece)
      const wallSpan = side === 'n' || side === 's' ? rb.maxX - rb.minX : rb.maxZ - rb.minZ
      const pieceSpan = side === 'n' || side === 's' ? pb.maxX - pb.minX : pb.maxZ - pb.minZ
      if (Math.abs(pieceSpan - wallSpan) > 0.3 || scored[0]!.shared < wallSpan - 0.3) continue
      // move the wall across the piece, but never past the room's usual cap: a partial fill is reported, an oversized room is worse
      let depth = side === 'n' || side === 's' ? pb.maxZ - pb.minZ : pb.maxX - pb.minX
      const rg = rangeOf(pick)
      const cap = rg ? rg[1] * 1.1 : area(pick.polygon) + 40
      const head = cap - area(pick.polygon)
      if (head <= 0.5) continue
      if (pa > head) depth = Math.max(0.15, depth * (head / pa))
      const before = area(pick.polygon)
      const next = moveWall(rooms, pick.id, side, depth)
      if (next) {
        const gained = area(next.find((x) => x.id === pick.id)!.polygon) - before
        if (gained > 0.03) {
          rooms = next
          issues.push({ job: 'void', room: pick.id, detail: `${gained.toFixed(1)} m2 of empty floor added`, fixed: true })
          progressed = true
        }
      }
    }
    if (!progressed) break
  }
  const leftover = diffPieces(outline, rooms.map((r) => r.polygon)).reduce((t, p) => t + area(p), 0)
  if (leftover > Math.max(0.5, area(outline) * 0.005)) issues.push({ job: 'void', room: '-', detail: `${leftover.toFixed(1)} m2 of the floor is still empty`, fixed: false })
  // hygiene, only where needed: simplify rooms that exceed the editor's 12-point limit, and heal only real overlaps
  // (an unneeded heal/simplify pass can move a wall and open the very void this stage exists to close)
  if (rooms.some((r) => r.polygon.length > 12)) rooms = simplifyRooms(rooms, 0.02, 12)
  const razor = rooms.reduce((t, r, i) => t + rooms.slice(i + 1).reduce((s2, o) => s2 + intersectAreaOf(r.polygon, o.polygon), 0), 0)
  if (razor > 0.01) rooms = healOverlaps(rooms) as GRoom[]
  // the fixed stair hall never moves: restore its exact polygon and trim anything that grew into it
  for (const r of rooms) {
    if (!NEVER_GROW.has(r.kind ?? '')) continue
    const orig = roomsIn.find((x) => x.id === r.id)
    if (!orig) continue
    r.polygon = orig.polygon.map((q) => [...q] as Pt)
    for (const o of rooms) {
      if (o.id === r.id || NEVER_GROW.has(o.kind ?? '')) continue
      if (intersectAreaOf(o.polygon, r.polygon) > 0.01) {
        const cut = diffPieces(o.polygon, [r.polygon])
        if (cut.length === 1 && area(cut[0]!) >= 1) o.polygon = cut[0]!
      }
    }
  }

  // job 4: reachability. Runs last, on the final geometry of jobs 1-3. The stair hall is fixed, so it is never the
  // growth anchor and never cut; a room only it could connect is reported instead.
  if (opts.site) {
    const up = { upper: !!opts.upper }
    const before = planOpenings(rooms, opts.site, up)
    let after = before
    if (before.unreachable.length) {
      const grown = connectRooms(rooms, opts.site, up)
      if (grown !== rooms) {
        const rep2 = planOpenings(grown, opts.site, up)
        for (const u of before.unreachable) {
          if (!rep2.unreachable.some((v) => v.id === u.id)) {
            issues.push({ job: 'reach', room: u.id, detail: 'had no way in; a shared wall was lengthened until a door fits', fixed: true })
          }
        }
        rooms = grown
        after = rep2
      }
    }
    for (const u of after.unreachable) {
      issues.push({ job: 'reach', room: u.id, detail: opts.upper ? 'no way in from the stairs' : 'no way in from the entrance', fixed: false })
    }
    for (const n of after.notes) issues.push({ job: 'reach', room: '-', detail: n, fixed: false })
  }
  return { rooms, issues }
}

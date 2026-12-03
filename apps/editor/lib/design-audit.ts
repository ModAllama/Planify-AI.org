import { MAX_ROOM_AREA, MIN_ROOM_AREA } from './agent-plan'
import { MIN_SHARED, sharedWall } from './design-rules'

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

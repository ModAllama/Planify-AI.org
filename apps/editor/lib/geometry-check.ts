// Planify geometry checker for the design agent (pure JS, no dependencies, runs in bun and in the browser).
// It checks only three things, as Mahmoud asked: rooms must not overlap, sizes must be sane,
// and walls between rooms must meet with no gaps. It does NOT apply any building code.
// Polygons are [x, z] metres. Rooms may have any simple shape (rectangle, L, trapezoid, triangle...).
// The checker reports and may snap tiny errors (repairGeometry); the model rewrites the numbers.

export type Pt = [number, number]
export type GRoom = { id: string; kind?: string; polygon: Pt[]; floor?: number; stairLayout?: 'straight' | 'l' | 'u'; stairTurn?: 'left' | 'right' }
/** DEFAULT minimum interior angle of a room corner, in degrees (agent-dev-69). A logical rule, not tied to a building code.
 *  NEXT_PUBLIC_PLANIFY_MIN_ANGLE changes it; 0 turns it off. Right angles are never required. */
export const MIN_ANGLE_DEG = 45
export function minAngleFromEnv(): number {
  const raw = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NEXT_PUBLIC_PLANIFY_MIN_ANGLE
  const n = raw === undefined || raw === '' ? Number.NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 && n < 90 ? n : MIN_ANGLE_DEG
}

export type GeoOpts = {
  /** buildable polygon; rooms must stay inside it */
  site?: Pt[]
  /** sanity limits, not code values: smaller room area (m2) is an error */
  minArea?: number
  /** sanity limit: a room whose widest inscribed circle is thinner than this (m) is an error */
  minWidth?: number
  /** overlap area (m2) under which two rooms count as not overlapping */
  overlapTol?: number
  /** parallel walls closer than this (m) but not touching are a gap */
  gapTol?: number
  /** optional: interior angle (degrees) under which a corner is an error. Off when not set. */
  minAngleDeg?: number
}
export type GeoFix =
  | { kind: 'shrink'; room: string; side: 'min-x' | 'max-x' | 'min-z' | 'max-z'; by: number }
  | { kind: 'move_wall'; room: string; by: number }
  | { kind: 'grow'; room: string; to: number }
export type GeoError = {
  code: 'invalid' | 'overlap' | 'too_small' | 'too_narrow' | 'gap' | 'misaligned' | 'outside_site' | 'sharp_angle'
  rooms: string[]
  message: string
  amount?: number
  at?: Pt
  fix?: GeoFix
}
export type RoomStat = { id: string; area: number; width: number; depth: number; inscribed: number; minAngle: number }
export type GeoResult = { ok: boolean; errors: GeoError[]; stats: RoomStat[] }

const EPS = 1e-9
const r2 = (n: number) => Math.round(n * 100) / 100
const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

export function signedArea(p: Pt[]): number {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!
    const b = p[(i + 1) % p.length]!
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}
export const area = (p: Pt[]) => Math.abs(signedArea(p))
const ccw = (p: Pt[]): Pt[] => (signedArea(p) < 0 ? [...p].reverse() : p)

export function bbox(p: Pt[]) {
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const q of p) {
    minX = Math.min(minX, q[0])
    maxX = Math.max(maxX, q[0])
    minZ = Math.min(minZ, q[1])
    maxZ = Math.max(maxZ, q[1])
  }
  return { minX, minZ, maxX, maxZ }
}

function segInter(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(a, b, c)
  const d2 = cross(a, b, d)
  const d3 = cross(c, d, a)
  const d4 = cross(c, d, b)
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
}

/** true when no two non-neighbour edges cross and the polygon has area */
export function isSimple(p: Pt[]): boolean {
  const n = p.length
  if (n < 3 || area(p) < 1e-6) return false
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue
      if (segInter(p[i]!, p[(i + 1) % n]!, p[j]!, p[(j + 1) % n]!)) return false
    }
  }
  return true
}

function pointInTri(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const d1 = cross(a, b, p)
  const d2 = cross(b, c, p)
  const d3 = cross(c, a, p)
  return d1 >= -EPS && d2 >= -EPS && d3 >= -EPS
}
const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9

/** ear clipping; returns counter-clockwise triangles */
export function triangulate(poly: Pt[]): Pt[][] {
  const p = ccw(poly)
  const idx = p.map((_, i) => i)
  const tris: Pt[][] = []
  let guard = 0
  while (idx.length > 3 && guard++ < 5000) {
    let found = false
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length]!
      const i1 = idx[k]!
      const i2 = idx[(k + 1) % idx.length]!
      const a = p[i0]!
      const b = p[i1]!
      const c = p[i2]!
      if (cross(a, b, c) <= 1e-12) continue
      let ok = true
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue
        const q = p[j]!
        if (same(q, a) || same(q, b) || same(q, c)) continue
        if (pointInTri(q, a, b, c)) {
          ok = false
          break
        }
      }
      if (ok) {
        tris.push([a, b, c])
        idx.splice(k, 1)
        found = true
        break
      }
    }
    if (!found) {
      const k = idx.findIndex((_, m) => {
        const a = p[idx[(m + idx.length - 1) % idx.length]!]!
        const b = p[idx[m]!]!
        const c = p[idx[(m + 1) % idx.length]!]!
        return Math.abs(cross(a, b, c)) <= 1e-12
      })
      if (k < 0) break
      idx.splice(k, 1)
    }
  }
  if (idx.length === 3) {
    const t = idx.map((i) => p[i]!)
    if (cross(t[0]!, t[1]!, t[2]!) > 1e-12) tris.push(t)
  }
  return tris
}

/** Sutherland-Hodgman: subject clipped by a convex counter-clockwise polygon */
export function clipConvex(subject: Pt[], clip: Pt[]): Pt[] {
  let out = subject
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!
    const b = clip[(i + 1) % clip.length]!
    const input = out
    out = []
    for (let j = 0; j < input.length; j++) {
      const cur = input[j]!
      const prev = input[(j + input.length - 1) % input.length]!
      const cs = cross(a, b, cur)
      const ps = cross(a, b, prev)
      if (cs >= 0) {
        if (ps < 0) out.push(hit(prev, cur, a, b))
        out.push(cur)
      } else if (ps >= 0) {
        out.push(hit(prev, cur, a, b))
      }
    }
  }
  return out
}
function hit(p: Pt, q: Pt, a: Pt, b: Pt): Pt {
  const dx = q[0] - p[0]
  const dz = q[1] - p[1]
  const ex = b[0] - a[0]
  const ez = b[1] - a[1]
  const den = dx * ez - dz * ex
  if (Math.abs(den) < 1e-15) return q
  const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den
  return [p[0] + t * dx, p[1] + t * dz]
}

/** area shared by two polygons (any simple shapes) */
export function intersectionArea(a: Pt[], b: Pt[]): number {
  const A = bbox(a)
  const B = bbox(b)
  if (A.maxX <= B.minX || B.maxX <= A.minX || A.maxZ <= B.minZ || B.maxZ <= A.minZ) return 0
  const ta = triangulate(a)
  const tb = triangulate(b)
  let s = 0
  for (const x of ta) for (const y of tb) s += area(clipConvex(x, y))
  return s
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const ex = b[0] - a[0]
  const ez = b[1] - a[1]
  const l = ex * ex + ez * ez || 1
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l))
  return Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ez)
}
export function pointInPoly(p: Pt, poly: Pt[]): boolean {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!
    const b = poly[j]!
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}
function signedDist(p: Pt, poly: Pt[]): number {
  let d = Infinity
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i]!, poly[(i + 1) % poly.length]!))
  return pointInPoly(p, poly) ? d : -d
}

/** diameter of the largest circle that fits inside the polygon (the room's real width). */
export function inscribedWidth(poly: Pt[]): number {
  const b = bbox(poly)
  const w = b.maxX - b.minX
  const h = b.maxZ - b.minZ
  const size = Math.min(w, h)
  if (size <= 0) return 0
  type Cell = { x: number; z: number; h: number; d: number; max: number }
  const mk = (x: number, z: number, hh: number): Cell => {
    const d = signedDist([x, z], poly)
    return { x, z, h: hh, d, max: d + hh * Math.SQRT2 }
  }
  let cells: Cell[] = []
  const half = size / 2
  for (let x = b.minX; x < b.maxX; x += size) for (let z = b.minZ; z < b.maxZ; z += size) cells.push(mk(x + half, z + half, half))
  let best = mk((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, 0)
  for (const c of cells) if (c.d > best.d) best = c
  let guard = 0
  // agent-dev-82: 5 cm precision is enough for a width check, and 0.5 cm made a rotated plot take 5-10 s
  while (cells.length && guard++ < 600) {
    cells.sort((p, q) => q.max - p.max)
    const c = cells.shift()!
    if (c.d > best.d) best = c
    if (c.max - best.d <= 0.05) continue
    const hh = c.h / 2
    cells.push(mk(c.x - hh, c.z - hh, hh), mk(c.x + hh, c.z - hh, hh), mk(c.x - hh, c.z + hh, hh), mk(c.x + hh, c.z + hh, hh))
    if (cells.length > 400) cells = cells.slice(0, 400)
  }
  return best.d > 0 ? best.d * 2 : 0
}

/** smallest interior angle in degrees */
export function minInteriorAngle(poly: Pt[]): number {
  const p = ccw(poly)
  let m = 360
  for (let i = 0; i < p.length; i++) {
    const a = p[(i + p.length - 1) % p.length]!
    const b = p[i]!
    const c = p[(i + 1) % p.length]!
    const v1: Pt = [a[0] - b[0], a[1] - b[1]]
    const v2: Pt = [c[0] - b[0], c[1] - b[1]]
    let ang = Math.atan2(v2[0] * v1[1] - v2[1] * v1[0], v2[0] * v1[0] + v2[1] * v1[1])
    if (ang < 0) ang += Math.PI * 2
    m = Math.min(m, (ang * 180) / Math.PI)
  }
  return m
}

const dedupe = (p: Pt[]): Pt[] => {
  const out: Pt[] = []
  for (const q of p) if (!out.length || !same(out[out.length - 1]!, q)) out.push(q)
  while (out.length > 1 && same(out[0]!, out[out.length - 1]!)) out.pop()
  return out
}

type Edge = { a: Pt; b: Pt; u: Pt; len: number }
const edgesOf = (poly: Pt[]): Edge[] =>
  ccw(poly).map((a, i, arr) => {
    const b = arr[(i + 1) % arr.length]!
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return { a, b, u: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as Pt, len }
  })

/** parallel facing walls of two rooms that are close but not on the same line */
function wallPairs(A: Pt[], B: Pt[], maxD: number) {
  const out: { d: number; facing: boolean; at: Pt; ea: Edge; eb: Edge }[] = []
  for (const ea of edgesOf(A)) {
    const n: Pt = [-ea.u[1], ea.u[0]] // left normal of a counter-clockwise edge = into room A
    for (const eb of edgesOf(B)) {
      if (Math.abs(ea.u[0] * eb.u[1] - ea.u[1] * eb.u[0]) > 0.02) continue
      if (ea.u[0] * eb.u[0] + ea.u[1] * eb.u[1] > 0) continue // must run the opposite way
      const d0 = (eb.a[0] - ea.a[0]) * n[0] + (eb.a[1] - ea.a[1]) * n[1]
      const d1 = (eb.b[0] - ea.a[0]) * n[0] + (eb.b[1] - ea.a[1]) * n[1]
      const d = (d0 + d1) / 2
      if (Math.abs(d) <= 1e-6 || Math.abs(d) > maxD) continue
      const t0 = (eb.a[0] - ea.a[0]) * ea.u[0] + (eb.a[1] - ea.a[1]) * ea.u[1]
      const t1 = (eb.b[0] - ea.a[0]) * ea.u[0] + (eb.b[1] - ea.a[1]) * ea.u[1]
      const lo = Math.max(0, Math.min(t0, t1))
      const hi = Math.min(ea.len, Math.max(t0, t1))
      if (hi - lo < 0.2) continue
      const mid = (lo + hi) / 2
      out.push({ d, facing: d < 0, at: [ea.a[0] + ea.u[0] * mid, ea.a[1] + ea.u[1] * mid], ea, eb })
    }
  }
  return out
}

const sameFloor = (a: GRoom, b: GRoom) => (a.floor ?? 0) === (b.floor ?? 0)

export function checkGeometry(rooms: GRoom[], opts: GeoOpts = {}): GeoResult {
  const minArea = opts.minArea ?? 1
  const minWidth = opts.minWidth ?? 0.6
  const overlapTol = opts.overlapTol ?? 0.01
  const gapTol = opts.gapTol ?? 0.15
  const errors: GeoError[] = []
  const stats: RoomStat[] = []
  const valid: GRoom[] = []

  for (const r of rooms) {
    const poly = dedupe(r.polygon as Pt[])
    if (poly.length < 3 || !poly.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])) || !isSimple(poly)) {
      errors.push({ code: 'invalid', rooms: [r.id], message: `${r.id}: the shape is not a valid polygon (needs 3+ points, some area, no crossing edges).` })
      continue
    }
    valid.push({ ...r, polygon: poly })
    const b = bbox(poly)
    const ar = area(poly)
    const ins = inscribedWidth(poly)
    const ang = minInteriorAngle(poly)
    stats.push({ id: r.id, area: r2(ar), width: r2(b.maxX - b.minX), depth: r2(b.maxZ - b.minZ), inscribed: r2(ins), minAngle: r2(ang) })
    if (ar < minArea) {
      errors.push({ code: 'too_small', rooms: [r.id], amount: r2(ar), message: `${r.id}: area ${r2(ar)} m2 is under ${minArea} m2.`, fix: { kind: 'grow', room: r.id, to: minArea } })
    } else if (ins < minWidth) {
      errors.push({ code: 'too_narrow', rooms: [r.id], amount: r2(ins), message: `${r.id}: only ${r2(ins)} m wide at its widest, under ${minWidth} m.` })
    }
    if (opts.minAngleDeg && ang < opts.minAngleDeg) {
      errors.push({ code: 'sharp_angle', rooms: [r.id], amount: r2(ang), message: `${r.id}: has a ${r2(ang)} degree corner, under ${opts.minAngleDeg}.` })
    }
    if (opts.site) {
      const out = ar - intersectionArea(poly, opts.site)
      if (out > overlapTol) {
        errors.push({ code: 'outside_site', rooms: [r.id], amount: r2(out), message: `${r.id}: ${r2(out)} m2 of it is outside the buildable area.` })
      }
    }
  }

  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const A = valid[i]!
      const B = valid[j]!
      if (!sameFloor(A, B)) continue
      const ov = intersectionArea(A.polygon, B.polygon)
      if (ov > overlapTol) {
        const a = bbox(A.polygon)
        const b = bbox(B.polygon)
        const dx = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
        const dz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ)
        const alongX = dx <= dz
        const side: 'min-x' | 'max-x' | 'min-z' | 'max-z' = alongX
          ? (b.minX + b.maxX) / 2 >= (a.minX + a.maxX) / 2 ? 'min-x' : 'max-x'
          : (b.minZ + b.maxZ) / 2 >= (a.minZ + a.maxZ) / 2 ? 'min-z' : 'max-z'
        const by = r2(Math.max(0, Math.min(dx, dz)))
        errors.push({
          code: 'overlap',
          rooms: [A.id, B.id],
          amount: r2(ov),
          message: `${A.id} and ${B.id} overlap by ${r2(ov)} m2 (about ${by} m deep). Shrink ${B.id} on its ${side} side by ${by} m, or move it.`,
          fix: { kind: 'shrink', room: B.id, side, by },
        })
      }
      for (const w of wallPairs(A.polygon, B.polygon, gapTol)) {
        const abs = r2(Math.abs(w.d))
        errors.push({
          code: w.facing ? 'gap' : 'misaligned',
          rooms: [A.id, B.id],
          amount: abs,
          at: [r2(w.at[0]), r2(w.at[1])],
          message: w.facing
            ? `${A.id} and ${B.id} have a ${abs} m gap between their walls. Make the walls meet on one line.`
            : `${A.id} and ${B.id} walls are ${abs} m off the same line. Make them share one line.`,
          fix: { kind: 'move_wall', room: B.id, by: w.facing ? abs : -abs },
        })
      }
    }
  }
  return { ok: errors.length === 0, errors, stats }
}

export type RepairResult = { rooms: GRoom[]; changes: string[]; remaining: GeoError[]; ok: boolean }

/**
 * Cheap snap for tiny errors only (walls and corners within a few cm). It never fixes real overlaps or bad sizes:
 * those go back to the model with the numbers from checkGeometry.
 * Output polygons are counter-clockwise. With grid > 0 every coordinate is rounded to that grid (shared corners stay identical).
 */
export function repairGeometry(rooms: GRoom[], opts: GeoOpts & { snapTol?: number; grid?: number } = {}): RepairResult {
  const snapTol = opts.snapTol ?? 0.05
  const gapTol = opts.gapTol ?? 0.15
  const changes: string[] = []
  let cur: GRoom[] = rooms.map((r) => ({ ...r, polygon: ccw(dedupe((r.polygon as Pt[]).map((q) => [q[0], q[1]] as Pt))).map((q) => [q[0], q[1]] as Pt) }))

  for (let pass = 0; pass < 3; pass++) {
    let moved = 0
    // 1. walls that face or nearly coincide: move both to the middle line
    for (let i = 0; i < cur.length; i++) {
      for (let j = i + 1; j < cur.length; j++) {
        const A = cur[i]!
        const B = cur[j]!
        if (!sameFloor(A, B) || A.polygon.length < 3 || B.polygon.length < 3) continue
        for (const w of wallPairs(A.polygon, B.polygon, gapTol)) {
          const n: Pt = [-w.ea.u[1], w.ea.u[0]]
          const sa: Pt = [(n[0] * w.d) / 2, (n[1] * w.d) / 2]
          const sb: Pt = [-sa[0], -sa[1]]
          for (const v of A.polygon) if (same(v, w.ea.a) || same(v, w.ea.b)) { v[0] += sa[0]; v[1] += sa[1] }
          for (const v of B.polygon) if (same(v, w.eb.a) || same(v, w.eb.b)) { v[0] += sb[0]; v[1] += sb[1] }
          moved++
          changes.push(`${A.id}/${B.id}: wall moved ${r2(Math.abs(w.d))} m to meet`)
          break
        }
      }
    }
    // 2. corners that are within snapTol of each other become one point
    const refs: { p: Pt; room: number }[] = []
    cur.forEach((r, ri) => r.polygon.forEach((p) => refs.push({ p, room: ri })))
    const parent = refs.map((_, i) => i)
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)))
    for (let i = 0; i < refs.length; i++) {
      for (let j = i + 1; j < refs.length; j++) {
        const ri = refs[i]!
        const rj = refs[j]!
        if (ri.room === rj.room || !sameFloor(cur[ri.room]!, cur[rj.room]!)) continue
        const dd = Math.hypot(ri.p[0] - rj.p[0], ri.p[1] - rj.p[1])
        if (dd <= snapTol && dd > 1e-9) parent[find(i)] = find(j)
      }
    }
    const groups = new Map<number, number[]>()
    refs.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]))
    for (const g of groups.values()) {
      if (g.length < 2) continue
      const mx = g.reduce((s, i) => s + refs[i]!.p[0], 0) / g.length
      const mz = g.reduce((s, i) => s + refs[i]!.p[1], 0) / g.length
      const diff = g.some((i) => Math.abs(refs[i]!.p[0] - mx) > 1e-9 || Math.abs(refs[i]!.p[1] - mz) > 1e-9)
      if (!diff) continue
      for (const i of g) {
        refs[i]!.p[0] = mx
        refs[i]!.p[1] = mz
      }
      moved++
      changes.push(`${g.length} corners snapped together near [${r2(mx)}, ${r2(mz)}]`)
    }
    cur = cur.map((r) => ({ ...r, polygon: dedupe(r.polygon) }))
    if (!moved) break
  }

  const g = opts.grid ?? 0
  if (g > 0) {
    const rd = (n: number) => Math.round(n / g) * g + 0
    cur = cur.map((r) => ({ ...r, polygon: dedupe(r.polygon.map((q) => [rd(q[0]), rd(q[1])] as Pt)) }))
    changes.push(`coordinates rounded to ${g} m`)
  }
  const res = checkGeometry(cur, opts)
  return { rooms: cur, changes, remaining: res.errors, ok: res.ok }
}

/** compact text for the model: what is wrong and the exact numbers it needs to rewrite the plan */
export function geometryReport(res: GeoResult, max = 8): string {
  if (res.ok) return 'GEOMETRY OK: no overlaps, no gaps, sizes sane.'
  const lines = res.errors.slice(0, max).map((e) => `- [${e.code}] ${e.message}`)
  if (res.errors.length > max) lines.push(`- ... and ${res.errors.length - max} more`)
  return `GEOMETRY ERRORS (${res.errors.length}):\n${lines.join('\n')}`
}

/**
 * Welds the rooms of a finished plan (agent-dev-76). Rounding each room alone leaves a corner of one room a hair off the
 * slanted wall of its neighbour (0.0004 m is enough for the editor to call it an overlap). A corner that is within tol of a
 * neighbour's wall (and not at that wall's end) is moved exactly onto the wall, and the same point is added to the
 * neighbour's wall as a corner, so both rooms share one identical line. Straight, axis-aligned plans are not changed.
 */
/** agent-dev-86: drop vertices nearer than tol to their predecessor or nearly on the line between their neighbours.
 *  Welding and clipping leave 1 mm zigzags that can cross the polygon, and enough T-junction insertions push a room
 *  past the plan schema's 12-point limit (sweep traps hit both). Still over the limit after that, drop the flattest
 *  vertices until it fits. */
export function simplifyRooms(rooms: GRoom[], tol = 0.02, maxPts = 12): GRoom[] {
  const dev = (a: Pt, b: Pt, c: Pt) => {
    const L = Math.hypot(c[0] - a[0], c[1] - a[1])
    return L < 1e-9 ? 0 : Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / L
  }
  // agent-dev-88: a vertex that coincides with another room's vertex anchors a shared wall (weldRooms put it there);
  // dropping it reopens a sliver against that neighbour, so it is never simplified away while a choice exists
  const anchor = (r: GRoom, q: Pt) => rooms.some((o) => o !== r && o.polygon.some((w) => Math.hypot(w[0] - q[0], w[1] - q[1]) < 0.005))
  return rooms.map((r) => {
    let p = r.polygon.filter((q, i) => i === 0 || Math.hypot(q[0] - r.polygon[i - 1]![0], q[1] - r.polygon[i - 1]![1]) >= tol)
    while (p.length > 3 && Math.hypot(p[0]![0] - p[p.length - 1]![0], p[0]![1] - p[p.length - 1]![1]) < tol) p = p.slice(0, -1)
    let changed = true
    while (changed && p.length > 3) {
      changed = false
      for (let i = 0; i < p.length; i++) {
        if (anchor(r, p[i]!)) continue
        if (dev(p[(i - 1 + p.length) % p.length]!, p[i]!, p[(i + 1) % p.length]!) < tol) { p = [...p.slice(0, i), ...p.slice(i + 1)]; changed = true; break }
      }
    }
    while (p.length > maxPts) {
      let bi = -1
      let bdev = Infinity
      for (let i = 0; i < p.length; i++) {
        const d = dev(p[(i - 1 + p.length) % p.length]!, p[i]!, p[(i + 1) % p.length]!)
        if (d < bdev && (!anchor(r, p[i]!) || bi === -1)) { bdev = d; bi = i }
      }
      p = [...p.slice(0, bi), ...p.slice(bi + 1)]
    }
    return { ...r, polygon: p }
  })
}

export function weldRooms(rooms: GRoom[], tol = 0.03): GRoom[] {
  const out = rooms.map((r) => ({ ...r, polygon: r.polygon.map((p) => [p[0], p[1]] as Pt) }))
  for (let a = 0; a < out.length; a++) {
    for (let b = 0; b < out.length; b++) {
      if (a === b) continue
      const A = out[a]!
      const B = out[b]!
      for (let i = 0; i < A.polygon.length; i++) {
        const v = A.polygon[i]!
        for (let k = 0; k < B.polygon.length; k++) {
          const p = B.polygon[k]!
          const q = B.polygon[(k + 1) % B.polygon.length]!
          const ex = q[0] - p[0]
          const ez = q[1] - p[1]
          const l2 = ex * ex + ez * ez
          if (l2 < 1e-12) continue
          const t = ((v[0] - p[0]) * ex + (v[1] - p[1]) * ez) / l2
          if (t <= 0 || t >= 1) continue
          const px = p[0] + t * ex
          const pz = p[1] + t * ez
          const d = Math.hypot(v[0] - px, v[1] - pz)
          if (d > tol || Math.hypot(v[0] - p[0], v[1] - p[1]) < tol || Math.hypot(v[0] - q[0], v[1] - q[1]) < tol) continue
          if (d > 1e-12) A.polygon[i] = [px, pz]
          if (!B.polygon.some((w) => Math.hypot(w[0] - px, w[1] - pz) < 1e-9)) B.polygon.splice(k + 1, 0, [px, pz])
          break
        }
      }
    }
  }
  return out
}

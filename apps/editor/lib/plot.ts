// The plot (the site polygon) as the base of a design: setbacks per edge and the largest
// building box that fits inside. Pure code, no scene access, so it can be tested alone.
// SETBACKS (agent-dev-72): every edge has its OWN setback, 0 unless the user types one in the plot card. The old rule
// (front 5% of street width, other edges 2 m; the user's own, NOT verified against the official Saudi code) is no longer
// applied by code. The two constants stay only so the Saudi-code skill text and old callers can name them.
import polygonClipping from 'polygon-clipping'

export const SETBACK_FRONT_RATIO = 0.05
export const SETBACK_OTHER_M = 2
export const DEFAULT_STREET_WIDTH_M = 20
export const MIN_BOX_M = 4

export type Pt = [number, number]
export type PlotInfo = { points: Pt[]; streetEdges: number[]; streetWidth: number; setbacks?: number[] }
export type PlotBox = { minX: number; minZ: number; maxX: number; maxZ: number; width: number; depth: number }
export type PlotResult = { ok: true; box: PlotBox; setbacks: number[]; area: number } | { ok: false; error: string }

export function polyArea(p: Pt[]): number {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i] as Pt
    const b = p[(i + 1) % p.length] as Pt
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}

/** Setback in metres for each edge i (point i to point i+1): the user's own numbers, 0 where none was typed. */
export function edgeSetbacks(n: number, _streetEdges: number[], _streetWidth: number, explicit?: number[]): number[] {
  return Array.from({ length: n }, (_, i) => {
    const v = explicit?.[i]
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, 100) : 0
  })
}

const shoelace = (p: Pt[]): number => {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i] as Pt
    const b = p[(i + 1) % p.length] as Pt
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

/**
 * The plot after its setbacks, as a polygon that follows the real plot shape (slanted sides, concave plots).
 * Each edge is moved inward by its own setback (mitred corners), then cut with the plot by polygon-clipping so a
 * setback that overshoots is cleaned up. With no setbacks this is the plot itself: nothing is thrown away.
 * Null when the setbacks leave nothing. When the cut leaves several pieces the largest is returned.
 */
export function buildablePolygon(plot: PlotInfo): Pt[] | null {
  const pts = plot.points
  const n = pts.length
  if (n < 3) return null
  const sb = edgeSetbacks(n, plot.streetEdges, plot.streetWidth, plot.setbacks)
  if (sb.every((v) => v === 0)) return pts.map((p) => [p[0], p[1]] as Pt)
  const sign = shoelace(pts) >= 0 ? 1 : -1
  const line = (i: number) => {
    const a = pts[i] as Pt
    const b = pts[(i + 1) % n] as Pt
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz) || 1
    const nx = (sign > 0 ? -dz : dz) / len
    const nz = (sign > 0 ? dx : -dx) / len
    const d = sb[i] as number
    return { p: [a[0] + nx * d, a[1] + nz * d] as Pt, d: [dx / len, dz / len] as Pt, n: [nx, nz] as Pt, off: d }
  }
  const lines = pts.map((_, i) => line(i))
  const moved: Pt[] = pts.map((v, i) => {
    const l0 = lines[(i + n - 1) % n]!
    const l1 = lines[i]!
    const cross = l0.d[0] * l1.d[1] - l0.d[1] * l1.d[0]
    if (Math.abs(cross) < 1e-9) return [v[0] + l1.n[0] * l1.off, v[1] + l1.n[1] * l1.off] as Pt
    const t = ((l1.p[0] - l0.p[0]) * l1.d[1] - (l1.p[1] - l0.p[1]) * l1.d[0]) / cross
    return [l0.p[0] + l0.d[0] * t, l0.p[1] + l0.d[1] * t] as Pt
  })
  const ring = (p: Pt[]) => [...p.map((q) => [q[0], q[1]] as [number, number]), [p[0]![0], p[0]![1]] as [number, number]]
  let out: ReturnType<typeof polygonClipping.intersection>
  try {
    out = polygonClipping.intersection([ring(pts)], [ring(moved)])
  } catch {
    return null
  }
  let best: Pt[] | null = null
  let bestA = 1e-6
  for (const poly of out) {
    const outer = (poly[0] ?? []).slice(0, -1).map((q) => [q[0], q[1]] as Pt)
    const a = polyArea(outer)
    // An overshooting setback turns the moved polygon inside out; keep only pieces that really clear every edge by its setback.
    const clears = outer.every((v) => pts.every((_, i) => segDist(v, pts[i] as Pt, pts[(i + 1) % n] as Pt) >= (sb[i] as number) - 1e-3))
    if (outer.length >= 3 && clears && a > bestA) {
      best = outer
      bestA = a
    }
  }
  return best
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const ex = b[0] - a[0]
  const ez = b[1] - a[1]
  const l2 = ex * ex + ez * ez || 1
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l2))
  return Math.hypot(p[0] - (a[0] + t * ex), p[1] - (a[1] + t * ez))
}

function inside(poly: Pt[], x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt
    const b = poly[j] as Pt
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

/** The plot after its setbacks, and the largest axis-aligned rectangle inside it (0.25 m grid). */
export function buildableBox(plot: PlotInfo): PlotResult {
  const pts = plot.points
  if (pts.length < 3) return { ok: false, error: 'The plot needs at least 3 corners.' }
  const setbacks = edgeSetbacks(pts.length, plot.streetEdges, plot.streetWidth)
  const area = pts
  const okPt = (x: number, z: number) => {
    if (!inside(pts, x, z)) return false
    for (let i = 0; i < pts.length; i++) {
      if (segDist([x, z], pts[i] as Pt, pts[(i + 1) % pts.length] as Pt) < (setbacks[i] as number) - 1e-6) return false
    }
    return true
  }
  const xs = area.map((p) => p[0])
  const zs = area.map((p) => p[1])
  const x0 = Math.min(...xs)
  const z0 = Math.min(...zs)
  const step = 0.25
  const cols = Math.ceil((Math.max(...xs) - x0) / step)
  const rows = Math.ceil((Math.max(...zs) - z0) / step)
  if (cols * rows > 400000) return { ok: false, error: 'The plot is too large to measure.' }
  const eps = 0.001
  const ok = (r: number, c: number) => {
    const xa = x0 + c * step + eps
    const xb = x0 + (c + 1) * step - eps
    const za = z0 + r * step + eps
    const zb = z0 + (r + 1) * step - eps
    return okPt(xa, za) && okPt(xb, za) && okPt(xa, zb) && okPt(xb, zb)
  }
  const h = new Array<number>(cols).fill(0)
  let best = { a: 0, c0: 0, c1: 0, r1: 0, hh: 0 }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) h[c] = ok(r, c) ? (h[c] as number) + 1 : 0
    for (let c = 0; c < cols; c++) {
      let m = h[c] as number
      for (let k = c; k < cols && (h[k] as number) > 0; k++) {
        m = Math.min(m, h[k] as number)
        const w = k - c + 1
        // Prefer plans that are not extreme strips: area, with a mild penalty for very thin boxes.
        const ratio = Math.min(w, m) / Math.max(w, m)
        const score = w * m * (0.6 + 0.4 * Math.min(1, ratio * 2))
        if (score > best.a) best = { a: score, c0: c, c1: k, r1: r, hh: m }
      }
    }
  }
  if (best.a === 0) return { ok: false, error: 'The setbacks leave no room to build on this plot.' }
  const box = {
    minX: x0 + best.c0 * step,
    maxX: x0 + (best.c1 + 1) * step,
    minZ: z0 + (best.r1 - best.hh + 1) * step,
    maxZ: z0 + (best.r1 + 1) * step,
  } as PlotBox
  box.width = box.maxX - box.minX
  box.depth = box.maxZ - box.minZ
  if (box.width < MIN_BOX_M || box.depth < MIN_BOX_M) return { ok: false, error: 'The building box is too small after the setbacks.' }
  return { ok: true, box, setbacks, area: polyArea(pts) }
}

/** Which side of the building box faces the street: n (min z), s (max z), w (min x), e (max x). */
export function frontSide(plot: PlotInfo): 'n' | 's' | 'e' | 'w' | null {
  const i = plot.streetEdges[0]
  if (i === undefined) return null
  const a = plot.points[i] as Pt | undefined
  const b = plot.points[(i + 1) % plot.points.length] as Pt | undefined
  if (!a || !b) return null
  const mx = (a[0] + b[0]) / 2 - plot.points.reduce((s, p) => s + p[0], 0) / plot.points.length
  const mz = (a[1] + b[1]) / 2 - plot.points.reduce((s, p) => s + p[1], 0) / plot.points.length
  return Math.abs(mx) > Math.abs(mz) ? (mx > 0 ? 'e' : 'w') : mz > 0 ? 's' : 'n'
}

/** The plot edge that lies furthest toward a side: n = lowest z, s = highest z, w = lowest x, e = highest x. */
export function edgeForSide(points: Pt[], side: 'n' | 's' | 'e' | 'w'): number {
  let best = 0
  let bestV = Number.POSITIVE_INFINITY
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length] as Pt
    const mx = (a[0] + b[0]) / 2
    const mz = (a[1] + b[1]) / 2
    const v = side === 'n' ? mz : side === 's' ? -mz : side === 'w' ? mx : -mx
    if (v < bestV) {
      bestV = v
      best = i
    }
  })
  return best
}

// ---- Planify 56: turn the building box to follow the plot ----
// The box above is axis-aligned, so on a slanted plot (a diamond, a skewed lot) it comes out small. Here the plot is
// turned so each of its edges lies along an axis in turn, the largest box is measured, and the best angle wins.
// The design is drawn in that turned frame and the finished plan is turned back at Apply. Flag PLANIFY_PLOT_TURN=0 keeps the old behaviour.
export const turnOn = () => process.env.PLANIFY_PLOT_TURN !== '0'
/** A turned box must be at least this much larger than the axis-aligned one before the plan is turned (a small gain is not worth slanted walls). */
export const TURN_MIN_GAIN = 1.12

export type OrientedFit = {
  angle: number // radians, 0 = the plan stays axis-aligned
  width: number
  depth: number
  center: Pt // the box centre in plot coordinates
  gain: number // box area / axis-aligned box area
  area: number
  baseArea: number
}

export const turnPt = (p: Pt, a: number, about: Pt = [0, 0]): Pt => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const x = p[0] - about[0]
  const z = p[1] - about[1]
  return [about[0] + x * c - z * s, about[1] + x * s + z * c]
}

const centroidOf = (pts: Pt[]): Pt => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]

/** Turns the plot by -angle about its centroid, so the turned frame's axes follow the plot. */
export function plotInFrame(plot: PlotInfo, angle: number): PlotInfo {
  const g = centroidOf(plot.points)
  return { ...plot, points: plot.points.map((p) => turnPt(p, -angle, g)) }
}

/** The best box over the plot's own edge directions (plus no turn). Null when even the axis-aligned box fails. */
export function orientedFit(plot: PlotInfo): OrientedFit | null {
  const base = buildableBox(plot)
  if (!base.ok) return null
  const baseArea = base.box.width * base.box.depth
  const g = centroidOf(plot.points)
  const n = plot.points.length
  const angles: number[] = []
  for (let i = 0; i < n; i++) {
    const a = plot.points[i] as Pt
    const b = plot.points[(i + 1) % n] as Pt
    let t = Math.atan2(b[1] - a[1], b[0] - a[0])
    t = ((t % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2) // edges 90 degrees apart give the same frame
    if (t > 0.02 && Math.PI / 2 - t > 0.02 && !angles.some((x) => Math.abs(x - t) < 0.02)) angles.push(t)
  }
  let best: OrientedFit = { angle: 0, width: base.box.width, depth: base.box.depth, center: [(base.box.minX + base.box.maxX) / 2, (base.box.minZ + base.box.maxZ) / 2], gain: 1, area: baseArea, baseArea }
  if (!turnOn()) return best
  for (const t of angles) {
    const r = buildableBox(plotInFrame(plot, t))
    if (!r.ok) continue
    const area = r.box.width * r.box.depth
    if (area > best.area * (best.angle === 0 ? TURN_MIN_GAIN : 1.0001)) {
      const q: Pt = [(r.box.minX + r.box.maxX) / 2, (r.box.minZ + r.box.maxZ) / 2]
      best = { angle: t, width: r.box.width, depth: r.box.depth, center: turnPt(q, t, g), gain: area / baseArea, area, baseArea }
    }
  }
  return best
}

/** frontSide() in the turned frame (the sides the solver uses). */
export function frontSideIn(plot: PlotInfo, angle: number): 'n' | 's' | 'e' | 'w' | null {
  return frontSide(angle === 0 ? plot : plotInFrame(plot, angle))
}

/** The four corners of the (turned) building box in plot coordinates, for drawing. */
export function orientedCorners(fit: OrientedFit): Pt[] {
  const hw = fit.width / 2
  const hd = fit.depth / 2
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Pt[]).map((q) => {
    const t = turnPt(q, fit.angle)
    return [t[0] + fit.center[0], t[1] + fit.center[1]] as Pt
  })
}

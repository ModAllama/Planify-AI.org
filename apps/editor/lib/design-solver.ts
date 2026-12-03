import { MAX_ROOM_AREA, MIN_ROOM_AREA } from './agent-plan'
import { countFacts, featureFacts } from './design-brief'
import type { Kind } from './design-rules'
import type { Placed, ProgramRoom } from './design-state'

// Agent development 48: the geometry solver. The model (or the user's brief) decides WHICH rooms exist
// and how big they should be; this code decides every coordinate, so rooms never overlap and always fit.
// Layout: a public band (entrance, majlis, dining, kitchen...) along the front, a hall spine across the
// middle that touches every room, and a private band (bedroom + bath pairs) at the back.

export type Box = { x0: number; z0: number; x1: number; z1: number }

const GRID = 0.05
const snap = (v: number) => Math.round(v / GRID) * GRID
const r2 = (v: number) => Number(v.toFixed(2))
const MIN_SIDE = 1.4
const MAX_SIDE = 16
const MIN_ROW_W = 1.9
const MIN_BATH_W = 1.5
const minWidth = (r: ProgramRoom, depth: number) => Math.max(r.kind === 'bath' ? MIN_BATH_W : MIN_ROW_W, (MIN_ROOM_AREA + 0.2) / depth)

/** Public rooms go on the front band, in this order (kitchen next to dining, entrance next to majlis). */
const PUBLIC_ORDER: Kind[] = ['entrance', 'majlis', 'living', 'dining', 'kitchen', 'laundry', 'store', 'stair', 'other']

/** One row of rooms across a band: widths follow the targets, each at least minW, and the row is filled exactly. */
function fillRow(rooms: ProgramRoom[], x0: number, width: number, z: number, depth: number, out: Record<string, Placed>) {
  const mins = rooms.map((r) => minWidth(r, depth))
  // Water-filling: widths follow the targets; a room below its minimum is fixed there and the rest share what is left.
  const fixed = new Set<number>()
  let w = [...mins]
  for (let iter = 0; iter <= rooms.length; iter++) {
    const left = width - [...fixed].reduce((s, k) => s + (mins[k] as number), 0)
    const freeTotal = rooms.reduce((s, r, k) => (fixed.has(k) ? s : s + r.target), 0)
    w = rooms.map((r, k) => (fixed.has(k) ? (mins[k] as number) : (left * r.target) / freeTotal))
    const low = w.map((v, k) => (!fixed.has(k) && v < (mins[k] as number) ? k : -1)).filter((k) => k >= 0)
    if (low.length === 0) break
    low.forEach((k) => fixed.add(k))
  }
  let x = x0
  rooms.forEach((room, k) => {
    const last = k === rooms.length - 1
    const wk = last ? r2(x0 + width - x) : r2(Math.floor((w[k] as number) / GRID) * GRID)
    out[room.name] = { x: r2(x), z: r2(z), w: wk, d: r2(depth) }
    x += wk
  })
}

/** Splits rooms into the fewest rows where every room still gets its minimum width at the row depth. */
function rowsFor(rooms: ProgramRoom[], width: number, depth: number): ProgramRoom[][] {
  let count = rooms.length
  for (let r = 1; r <= rooms.length; r++) {
    const rd = depth / r
    const size = Math.ceil(rooms.length / r)
    const chunks: ProgramRoom[][] = []
    for (let i = 0; i < rooms.length; i += size) chunks.push(rooms.slice(i, i + size))
    if (rd >= MIN_SIDE && chunks.every((c) => c.reduce((s, room) => s + minWidth(room, rd), 0) <= width)) {
      count = r
      break
    }
  }
  const size = Math.ceil(rooms.length / count)
  const rows: ProgramRoom[][] = []
  for (let i = 0; i < rooms.length; i += size) rows.push(rooms.slice(i, i + size))
  return rows
}

/** Orders private rooms bedroom, bath, bedroom, bath so each bedroom touches a bath. */
function privateOrder(rooms: ProgramRoom[]): ProgramRoom[] {
  const beds = rooms.filter((r) => r.kind === 'bed')
  const baths = rooms.filter((r) => r.kind === 'bath')
  const rest = rooms.filter((r) => r.kind !== 'bed' && r.kind !== 'bath')
  const out: ProgramRoom[] = []
  const n = Math.max(beds.length, baths.length)
  for (let i = 0; i < n; i++) {
    if (beds[i]) out.push(beds[i] as ProgramRoom)
    if (baths[i]) out.push(baths[i] as ProgramRoom)
  }
  return [...out, ...rest]
}

/** Places the whole program inside the box. Returns the rectangles (no overlaps, inside the box) or null when it cannot. */
export type SolveOpts = { pubReverse?: boolean; privReverse?: boolean; hallDepth?: number }

export function solveLayout(box: Box, program: ProgramRoom[], opts: SolveOpts = {}): Record<string, Placed> | null {
  const W = Math.min(MAX_SIDE, box.x1 - box.x0)
  const D = box.z1 - box.z0
  if (program.length === 0 || W < MIN_SIDE * 2 || D < MIN_SIDE * 2) return null
  const hall = program.find((r) => r.kind === 'hall')
  const rooms = program.filter((r) => r !== hall)
  const priv0 = privateOrder(rooms.filter((r) => r.kind === 'bed' || r.kind === 'bath'))
  const pub0 = rooms
    .filter((r) => r.kind !== 'bed' && r.kind !== 'bath')
    .sort((a, b) => PUBLIC_ORDER.indexOf(a.kind) - PUBLIC_ORDER.indexOf(b.kind))
  // Variants (agent development 56): the same rooms in the reverse order along the band.
  const priv = opts.privReverse ? [...priv0].reverse() : priv0
  const pub = opts.pubReverse ? [...pub0].reverse() : pub0
  const out: Record<string, Placed> = {}
  const hallDepth = priv.length > 0 && pub.length > 0 ? (opts.hallDepth ?? Math.min(2, Math.max(1.4, (hall?.target ?? 10) / W))) : 0
  const sumPub = pub.reduce((s, r) => s + r.target, 0)
  const sumPriv = priv.reduce((s, r) => s + r.target, 0)
  // Use only as much depth as the targets need; if the box is too small, everything shrinks together.
  const wantDepth = (sumPub + sumPriv) / W + hallDepth
  const depth = Math.min(D, Math.max(wantDepth, MIN_SIDE * 2))
  const bands = (priv.length > 0 ? 1 : 0) + (pub.length > 0 ? 1 : 0)
  if (bands === 0) return null
  const room = depth - hallDepth
  const dPub = pub.length > 0 ? (priv.length > 0 ? (room * sumPub) / (sumPub + sumPriv) : room) : 0
  const dPriv = priv.length > 0 ? room - dPub : 0
  let z = box.z0
  const place = (list: ProgramRoom[], d: number) => {
    const rows = rowsFor(list, W, d)
    const rd = d / rows.length
    rows.forEach((row) => {
      fillRow(row, box.x0, W, snap(z), r2(snap(rd)), out)
      z += snap(rd)
    })
  }
  if (pub.length > 0) {
    place(pub, snap(dPub))
  }
  if (hall && hallDepth > 0) {
    out[hall.name] = { x: r2(box.x0), z: r2(snap(z)), w: r2(W), d: r2(hallDepth) }
    z += hallDepth
  } else if (hall) {
    // No bands to connect: the hall becomes a strip at the end.
    out[hall.name] = { x: r2(box.x0), z: r2(snap(z)), w: r2(W), d: r2(Math.max(MIN_SIDE, 1.5)) }
    z += 1.5
  }
  if (priv.length > 0) {
    place(priv, snap(dPriv))
  }
  // Safety net: inside the box, area limits, no overlap. A failed check means "cannot".
  const names = Object.keys(out)
  for (const n of names) {
    const p = out[n] as Placed
    if (p.x < box.x0 - 0.01 || p.z < box.z0 - 0.01 || p.x + p.w > box.x1 + 0.01 || p.z + p.d > box.z1 + 0.01) return null
    if (p.w < MIN_SIDE - 0.01 || p.d < MIN_SIDE - 0.01) return null
    if (p.w * p.d < MIN_ROOM_AREA || p.w * p.d > MAX_ROOM_AREA) return null
  }
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = out[names[i] as string] as Placed
      const b = out[names[j] as string] as Placed
      if (a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.z < b.z + b.d - 0.01 && b.z < a.z + a.d - 0.01) return null
    }
  }
  return out
}

/** A normal Saudi villa programme from the stated facts (bedrooms, bathrooms, features), scaled to the box. */
export function defaultProgram(opts: { message: string; answers: string[]; box: Box; ar: boolean }): ProgramRoom[] {
  const texts = [opts.message, ...opts.answers]
  const counts = countFacts(texts)
  const feats = featureFacts(texts)
  const beds = Math.min(6, Math.max(1, counts.bedrooms ?? 3))
  const baths = Math.min(beds + 1, Math.max(1, counts.bathrooms ?? Math.max(2, beds)))
  const noMajlis = feats.refused.some((f) => /majlis|\u0645\u062c\u0644\u0633/i.test(f))
  const n = (en: string, ar: string) => (opts.ar ? ar : en)
  const list: ProgramRoom[] = [
    { name: n('Hall', '\u0645\u0645\u0631'), kind: 'hall', target: r2(1.6 * Math.min(16, opts.box.x1 - opts.box.x0)) },
    { name: n('Entrance', '\u0645\u062f\u062e\u0644'), kind: 'entrance', target: 6 },
  ]
  if (!noMajlis) list.push({ name: n('Majlis', '\u0645\u062c\u0644\u0633'), kind: 'majlis', target: 26 })
  list.push({ name: n('Dining', '\u063a\u0631\u0641\u0629 \u0637\u0639\u0627\u0645'), kind: 'dining', target: 16 })
  list.push({ name: n('Kitchen', '\u0645\u0637\u0628\u062e'), kind: 'kitchen', target: 14 })
  for (let i = 1; i <= beds; i++) {
    list.push({ name: i === 1 ? n('Master bedroom', '\u063a\u0631\u0641\u0629 \u0646\u0648\u0645 \u0631\u0626\u064a\u0633\u064a\u0629') : n(`Bedroom ${i}`, `\u063a\u0631\u0641\u0629 \u0646\u0648\u0645 ${i}`), kind: 'bed', target: i === 1 ? 20 : 15 })
  }
  for (let i = 1; i <= baths; i++) list.push({ name: n(`Bath ${i}`, `\u062d\u0645\u0627\u0645 ${i}`), kind: 'bath', target: i === 1 ? 6 : 5 })
  if (feats.wanted.includes('maid room')) list.push({ name: n('Maid room', '\u063a\u0631\u0641\u0629 \u062e\u0627\u062f\u0645\u0629'), kind: 'other', target: 10 })
  if (feats.wanted.includes('driver room')) list.push({ name: n('Driver room', '\u063a\u0631\u0641\u0629 \u0633\u0627\u0626\u0642'), kind: 'other', target: 9 })
  // Scale to the box: about 80 percent of it is rooms.
  const boxArea = (opts.box.x1 - opts.box.x0) * (opts.box.z1 - opts.box.z0)
  const base = list.reduce((s, r) => s + r.target, 0)
  const k = Math.min(1.5, Math.max(0.5, (Math.min(16, opts.box.x1 - opts.box.x0) * (opts.box.z1 - opts.box.z0) * 0.8) / base))
  void boxArea
  return list.map((r) => (r.kind === 'hall' ? r : { ...r, target: r2(Math.max(MIN_ROOM_AREA + 0.5, r.target * k)) }))
}

export type Front = 'n' | 's' | 'e' | 'w'

/**
 * solveLayout with the public band on the street side. The solver builds with the front at the low-z
 * edge ("n"); other sides are the same layout mirrored or turned (rooms swap width and depth when turned).
 */
export function solveOriented(box: Box, program: ProgramRoom[], front: Front | undefined, opts: SolveOpts = {}): Record<string, Placed> | null {
  if (!front || front === 'n') return solveLayout(box, program, opts)
  if (front === 's') {
    const out = solveLayout(box, program, opts)
    if (!out) return null
    const m: Record<string, Placed> = {}
    for (const [k, v] of Object.entries(out)) m[k] = { ...v, z: r2(box.z0 + box.z1 - v.z - v.d) }
    return m
  }
  // e / w: solve in the turned box, then turn back.
  const turned: Box = { x0: box.z0, z0: box.x0, x1: box.z1, z1: box.x1 }
  const out = solveLayout(turned, program, opts)
  if (!out) return null
  const m: Record<string, Placed> = {}
  for (const [k, v] of Object.entries(out)) {
    const x = v.z
    m[k] = { x: front === 'w' ? r2(x) : r2(box.x0 + box.x1 - x - v.d), z: r2(v.x), w: v.d, d: v.w }
  }
  return m
}

/**
 * Many candidate layouts for the same programme (agent development 56): the band orders reversed or not, three hall depths,
 * and the mirror image. The first one is the layout the solver always drew. Pure code, a few milliseconds in total.
 * The caller scores them with the audit and keeps the best. Flag PLANIFY_AGENT_CANDIDATES=0 returns only the first.
 */
export function solveVariants(box: Box, program: ProgramRoom[], front: Front | undefined): Record<string, Placed>[] {
  const first = solveOriented(box, program, front)
  if (!first) return []
  if (process.env.PLANIFY_AGENT_CANDIDATES === '0') return [first]
  const out: Record<string, Placed>[] = [first]
  const seen = new Set<string>([JSON.stringify(first)])
  const add = (v: Record<string, Placed> | null) => {
    if (!v) return
    const key = JSON.stringify(v)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(v)
    }
  }
  const sideways = front === 'e' || front === 'w'
  const mirror = (v: Record<string, Placed>): Record<string, Placed> => {
    // Mirror across the axis that runs from the front to the back, so the entrance side stays the same.
    const m: Record<string, Placed> = {}
    for (const [k, p] of Object.entries(v)) m[k] = sideways ? { ...p, z: r2(box.z0 + box.z1 - p.z - p.d) } : { ...p, x: r2(box.x0 + box.x1 - p.x - p.w) }
    return m
  }
  for (const pubReverse of [false, true]) {
    for (const privReverse of [false, true]) {
      for (const hallDepth of [undefined, 1.4, 1.8, 2.2]) {
        const v = solveOriented(box, program, front, { pubReverse, privReverse, hallDepth })
        add(v)
        if (v) add(mirror(v))
      }
    }
  }
  return out
}

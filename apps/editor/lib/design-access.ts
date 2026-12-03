// Doors, windows and access for a drawn plan (agent-dev-65). Pure code, no scene, no model.
//   planOpenings  finds the shared walls, puts a door where two rooms should connect, an outside door on the street side,
//                 a window on an outer wall of each habitable room, and lists rooms that nobody can walk into.
//   accessReport  the same check as a short text for the model (the rooms with no way in and what to change).
// The sizes are ordinary defaults, not building-code numbers; change them in OPENING_SIZES. Nothing here claims to meet a code.
import type { GRoom, Pt } from './geometry-check'

export type PlacedOpening = { id: string; type: 'door' | 'window'; room: string; edge: number; at: number; width: number; to?: string }
export type AccessResult = {
  openings: PlacedOpening[]
  /** rooms nobody can walk into (no door could be placed) */
  unreachable: { id: string; kind: string }[]
  /** rooms with an outside door */
  entrances: string[]
  /** a problem that is not a single room, for example no room touches the street side */
  notes: string[]
}

export const OPENING_SIZES = { door: 0.9, doorSmall: 0.8, doorOutside: 1.0, window: 1.2, windowSmall: 0.6 }
/** a shared wall shorter than this cannot take a door (door width plus a little wall on each side) */
export const MIN_DOOR_WALL = 1.2

const PASSABLE = new Set(['hall', 'corridor', 'living', 'family_living', 'dining', 'guest_entrance', 'kitchen', 'majlis_hall'])
const LEAF = new Set(['bathroom', 'guest_toilet', 'dressing', 'store', 'laundry', 'maid_room', 'driver_room', 'prep_kitchen'])
const SMALL = new Set(['bathroom', 'guest_toilet', 'store', 'dressing', 'laundry'])
const HABITABLE = new Set(['majlis', 'living', 'family_living', 'dining', 'bedroom', 'master_bedroom', 'kitchen', 'prep_kitchen', 'maid_room', 'driver_room', 'office', 'hall'])
const OUTSIDE_DOOR_KINDS = ['hall', 'guest_entrance', 'driver_room']
const ENTRANCE_FALLBACK = ['living', 'family_living', 'dining', 'majlis', 'kitchen']
const norm = (k: string | undefined) => (k ?? 'room').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')

const groupOf = (id: string) => (id.endsWith('@a') ? 'a' : id.endsWith('@b') ? 'b' : '')
const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1])

type Shared = { a: string; b: string; edgeA: number; edgeB: number; t: number; length: number }

/** the walls two rooms share: same line, overlapping part of at least MIN_DOOR_WALL. t is the middle of the shared part along edge A (0 to 1). */
export function sharedWalls(rooms: GRoom[], tol = 0.04): Shared[] {
  const out: Shared[] = []
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i]!
      const B = rooms[j]!
      A.polygon.forEach((a0, ea) => {
        const a1 = A.polygon[(ea + 1) % A.polygon.length]!
        const L = len(a0, a1)
        if (L < tol) return
        const u: Pt = [(a1[0] - a0[0]) / L, (a1[1] - a0[1]) / L]
        B.polygon.forEach((b0, eb) => {
          const b1 = B.polygon[(eb + 1) % B.polygon.length]!
          const dist = (p: Pt) => Math.abs((p[0] - a0[0]) * u[1] - (p[1] - a0[1]) * u[0])
          if (dist(b0) > tol || dist(b1) > tol) return
          const tb0 = (b0[0] - a0[0]) * u[0] + (b0[1] - a0[1]) * u[1]
          const tb1 = (b1[0] - a0[0]) * u[0] + (b1[1] - a0[1]) * u[1]
          const lo = Math.max(0, Math.min(tb0, tb1))
          const hi = Math.min(L, Math.max(tb0, tb1))
          if (hi - lo > tol) out.push({ a: A.id, b: B.id, edgeA: ea, edgeB: eb, t: (lo + hi) / 2 / L, length: hi - lo })
        })
      })
    }
  }
  return out
}

/** the free (not shared) parts of one room edge, as [from, to] distances along it */
function freeParts(rooms: GRoom[], room: GRoom, edge: number, tol = 0.04): [number, number][] {
  const a0 = room.polygon[edge]!
  const a1 = room.polygon[(edge + 1) % room.polygon.length]!
  const L = len(a0, a1)
  if (L < tol) return []
  const u: Pt = [(a1[0] - a0[0]) / L, (a1[1] - a0[1]) / L]
  const cut: [number, number][] = []
  for (const o of rooms) {
    if (o.id === room.id) continue
    o.polygon.forEach((b0, k) => {
      const b1 = o.polygon[(k + 1) % o.polygon.length]!
      const dist = (p: Pt) => Math.abs((p[0] - a0[0]) * u[1] - (p[1] - a0[1]) * u[0])
      if (dist(b0) > tol || dist(b1) > tol) return
      const t0 = (b0[0] - a0[0]) * u[0] + (b0[1] - a0[1]) * u[1]
      const t1 = (b1[0] - a0[0]) * u[0] + (b1[1] - a0[1]) * u[1]
      const lo = Math.max(0, Math.min(t0, t1))
      const hi = Math.min(L, Math.max(t0, t1))
      if (hi - lo > tol) cut.push([lo, hi])
    })
  }
  cut.sort((x, y) => x[0] - y[0])
  const free: [number, number][] = []
  let at = 0
  for (const [lo, hi] of cut) {
    if (lo - at > tol) free.push([at, lo])
    at = Math.max(at, hi)
  }
  if (L - at > tol) free.push([at, L])
  return free
}

const onLine = (p: Pt, s0: Pt, s1: Pt, tol: number) => {
  const L = len(s0, s1)
  return L > 0 && Math.abs((p[0] - s0[0]) * (s1[1] - s0[1]) - (p[1] - s0[1]) * (s1[0] - s0[0])) / L <= tol
}

export type AccessSite = { buildable: Pt[]; frontEdge: number }

export function planOpenings(rooms: GRoom[], site: AccessSite): AccessResult {
  const notes: string[] = []
  const openings: PlacedOpening[] = []
  const kindOf = new Map(rooms.map((r) => [r.id, norm(r.kind)]))
  const byId = new Map(rooms.map((r) => [r.id, r]))
  const shared = sharedWalls(rooms)
  const fs0 = site.buildable[site.frontEdge]!
  const fs1 = site.buildable[(site.frontEdge + 1) % site.buildable.length]!
  let n = 0
  const nextId = (p: string) => `${p}${++n}`

  // outside doors: on the longest free part of an edge. The street side is preferred for the entrance rooms.
  const outerSpot = (r: GRoom, front: boolean): { edge: number; at: number; length: number } | null => {
    let best: { edge: number; at: number; length: number } | null = null
    r.polygon.forEach((p0, e) => {
      const p1 = r.polygon[(e + 1) % r.polygon.length]!
      if (front && !(onLine(p0, fs0, fs1, 0.06) && onLine(p1, fs0, fs1, 0.06))) return
      const L = len(p0, p1)
      for (const [lo, hi] of freeParts(rooms, r, e)) {
        if (hi - lo >= MIN_DOOR_WALL && (!best || hi - lo > best.length)) best = { edge: e, at: (lo + hi) / 2 / L, length: hi - lo }
      }
    })
    return best
  }

  const entrances = new Set<string>()
  const addOutside = (r: GRoom, spot: { edge: number; at: number }) => {
    openings.push({ id: nextId('d'), type: 'door', room: r.id, edge: spot.edge, at: spot.at, width: OPENING_SIZES.doorOutside })
    entrances.add(r.id)
  }
  const groups = [...new Set(rooms.map((r) => groupOf(r.id)))]
  for (const g of groups) {
    const mine = rooms.filter((r) => groupOf(r.id) === g)
    let any = false
    for (const kind of OUTSIDE_DOOR_KINDS) {
      for (const r of mine.filter((x) => norm(x.kind) === kind)) {
        const spot = outerSpot(r, kind !== 'driver_room') ?? (kind === 'driver_room' ? outerSpot(r, false) : null)
        if (spot) {
          addOutside(r, spot)
          if (kind !== 'driver_room') any = true
        }
      }
    }
    if (!any) {
      for (const kind of ENTRANCE_FALLBACK) {
        const cand = mine.filter((x) => norm(x.kind) === kind).map((r) => ({ r, s: outerSpot(r, true) })).filter((c) => c.s)
        const first = cand[0]
        if (first?.s) {
          addOutside(first.r, first.s)
          any = true
          break
        }
      }
    }
    if (!any && mine.length) notes.push(g ? `no room of villa ${g} touches the street side with a wall of ${MIN_DOOR_WALL} m or more` : `no room touches the street side with a wall of ${MIN_DOOR_WALL} m or more`)
  }

  // inside doors: grow the reachable set from the entrances, one connection at a time
  const reach = new Set(entrances)
  const door = (s: Shared, from: string, to: string) => {
    const fromIsA = s.a === from
    const room = fromIsA ? s.a : s.b
    const edge = fromIsA ? s.edgeA : s.edgeB
    const R = byId.get(room)!
    const p0 = R.polygon[edge]!
    const p1 = R.polygon[(edge + 1) % R.polygon.length]!
    const L = len(p0, p1)
    // t was measured on edge A; for edge B the same middle point is found by projecting
    const pa = byId.get(s.a)!.polygon[s.edgeA]!
    const pa1 = byId.get(s.a)!.polygon[(s.edgeA + 1) % byId.get(s.a)!.polygon.length]!
    const mid: Pt = [pa[0] + (pa1[0] - pa[0]) * s.t, pa[1] + (pa1[1] - pa[1]) * s.t]
    const at = fromIsA ? s.t : Math.min(1, Math.max(0, ((mid[0] - p0[0]) * (p1[0] - p0[0]) + (mid[1] - p0[1]) * (p1[1] - p0[1])) / (L * L)))
    const small = SMALL.has(kindOf.get(from)!) || SMALL.has(kindOf.get(to)!)
    openings.push({ id: nextId('d'), type: 'door', room, edge, at, width: small ? OPENING_SIZES.doorSmall : OPENING_SIZES.door, to })
  }
  const score = (from: string, to: string) => {
    const kf = kindOf.get(from)!
    const kt = kindOf.get(to)!
    let s = PASSABLE.has(kf) ? 10 : 0
    if (kf === 'hall' || kf === 'corridor') s += 5
    if (kt === 'guest_toilet' && (kf === 'hall' || kf === 'majlis' || kf === 'guest_entrance')) s += 6
    if (kt === 'bathroom' && (kf === 'bedroom' || kf === 'master_bedroom')) s += 6
    if (kt === 'dressing' && kf === 'master_bedroom') s += 8
    if (kt === 'maid_room' && (kf === 'kitchen' || kf === 'laundry')) s += 6
    if (kt === 'dining' && kf === 'kitchen') s += 3
    if (kt === 'majlis' && kf === 'guest_entrance') s += 8
    return s
  }
  const allowed = (from: string, to: string) => {
    const kf = kindOf.get(from)!
    const kt = kindOf.get(to)!
    if (groupOf(from) !== groupOf(to)) return false
    if (kt === 'stairs') return PASSABLE.has(kf)
    if (kf === 'stairs') return false
    if (PASSABLE.has(kf)) return true
    if (kf === 'bedroom' || kf === 'master_bedroom') return LEAF.has(kt) && kt !== 'maid_room' && kt !== 'driver_room'
    return false
  }
  for (let guard = 0; guard < rooms.length + 2; guard++) {
    let best: { s: Shared; from: string; to: string; score: number } | null = null
    for (const s of shared) {
      if (s.length < MIN_DOOR_WALL) continue
      for (const [from, to] of [[s.a, s.b], [s.b, s.a]] as [string, string][]) {
        if (!reach.has(from) || reach.has(to) || !allowed(from, to)) continue
        const sc = score(from, to) * 100 + s.length
        if (!best || sc > best.score) best = { s, from, to, score: sc }
      }
    }
    if (!best) break
    door(best.s, best.from, best.to)
    reach.add(best.to)
  }
  const unreachable = rooms.filter((r) => !reach.has(r.id)).map((r) => ({ id: r.id, kind: norm(r.kind) }))

  // windows: one on the longest outer wall of each habitable room, a small one for a bathroom
  for (const r of rooms) {
    const k = kindOf.get(r.id)!
    if (!HABITABLE.has(k) && k !== 'bathroom' && k !== 'guest_toilet') continue
    const small = k === 'bathroom' || k === 'guest_toilet'
    const need = (small ? OPENING_SIZES.windowSmall : OPENING_SIZES.window) + 0.6
    let best: { edge: number; at: number; length: number } | null = null
    r.polygon.forEach((p0, e) => {
      const p1 = r.polygon[(e + 1) % r.polygon.length]!
      const L = len(p0, p1)
      for (const [lo, hi] of freeParts(rooms, r, e)) {
        if (hi - lo < need) continue
        // keep clear of an outside door on the same wall
        const door0 = openings.find((o) => o.type === 'door' && o.room === r.id && o.edge === e && !o.to)
        const mid = (lo + hi) / 2
        const doorAt = door0 ? door0.at * L : null
        const at = doorAt !== null && Math.abs(doorAt - mid) < (door0!.width + OPENING_SIZES.window) / 2 + 0.2 ? (doorAt > mid ? (lo + doorAt - door0!.width / 2) / 2 : (hi + doorAt + door0!.width / 2) / 2) : mid
        if (doorAt !== null && Math.abs(doorAt - at) < (door0!.width + OPENING_SIZES.window) / 2) continue
        if (!best || hi - lo > best.length) best = { edge: e, at: at / L, length: hi - lo }
      }
    })
    if (best) {
      const b = best as { edge: number; at: number }
      openings.push({ id: nextId('w'), type: 'window', room: r.id, edge: b.edge, at: b.at, width: small ? OPENING_SIZES.windowSmall : OPENING_SIZES.window })
    }
  }
  return { openings, unreachable, entrances: [...entrances], notes }
}

/** The finding for the model: rooms with no way in, and what to change. null when every room can be reached. */
export function accessReport(rooms: GRoom[], site: AccessSite): string | null {
  const r = planOpenings(rooms, site)
  if (r.unreachable.length === 0 && r.notes.length === 0) return null
  const lines: string[] = []
  if (r.unreachable.length) {
    lines.push(`ACCESS: no door can be placed into: ${r.unreachable.map((u) => `${u.id} (${u.kind})`).join(', ')}.`)
    lines.push(`A door needs a shared wall of at least ${MIN_DOOR_WALL} m with a room that is already connected to the entrance (hall, corridor, living, dining, kitchen, or the bedroom a bathroom or dressing room belongs to). Bedrooms are not walked through. Move those rooms next to a connecting room, or move a connecting room next to them, then call the same tool again.`)
  }
  for (const n of r.notes) lines.push(`ENTRANCE: ${n}. Put the hall, the guest entrance or the living room on the street side.`)
  return lines.join('\n')
}

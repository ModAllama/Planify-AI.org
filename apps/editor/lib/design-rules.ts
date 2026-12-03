import type { Plan } from './agent-plan'

// Design rules as data (step 7B4). Pure module: no server imports, so the panel can show the
// check for ANY plan, including one that came straight from a model. Nothing here changes a scene.
//
// The thresholds are working assumptions, not values from a building code or a cited standard.
// The Gulf privacy rules follow one academic study of Jeddah houses (see pascal-design-pipeline.md).
// Edit this file to change a rule; nothing else needs to change.

export type Kind =
  | 'hall'
  | 'bath'
  | 'bed'
  | 'kitchen'
  | 'majlis'
  | 'entrance'
  | 'dining'
  | 'living'
  | 'laundry'
  | 'store'
  | 'stair'
  | 'other'

// Order matters: the first match wins ("Master Bath" is a bath, not a bedroom).
const KIND_PATTERNS: [Kind, RegExp][] = [
  ['hall', /hall|corridor|passage|\u0645\u0645\u0631|\u062f\u0647\u0644\u064a\u0632|\u0631\u062f\u0647\u0629/i],
  ['stair', /stair|\u062f\u0631\u062c/i],
  ['bath', /bath|toilet|wc|\u062d\u0645\u0627\u0645/i],
  ['bed', /bed|\u0646\u0648\u0645/i],
  ['kitchen', /kitchen|\u0645\u0637\u0628\u062e/i],
  ['majlis', /majlis|\u0645\u062c\u0644\u0633/i],
  ['entrance', /entr|lobby|foyer|\u0645\u062f\u062e\u0644/i],
  ['dining', /dining|\u0633\u0641\u0631\u0629|\u0637\u0639\u0627\u0645/i],
  ['living', /living|sitting|family|\u0645\u0639\u064a\u0634\u0629|\u0635\u0627\u0644\u0629/i],
  ['laundry', /laundry|\u0645\u063a\u0633\u0644\u0629/i],
  ['store', /store|storage|pantry|\u0645\u062e\u0632\u0646/i],
]

export function kindOf(name: string): Kind {
  return KIND_PATTERNS.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other'
}

/** Two rooms count as neighbours when they share at least this much wall (metres). */
export const MIN_SHARED = 0.9
const COLLINEAR = 0.06

type Pt = number[]

/** Length of wall two polygons share (collinear overlapping edges). */
export function sharedWall(a: Pt[], b: Pt[]): number {
  let total = 0
  for (let i = 0; i < a.length; i++) {
    const p = a[i] as Pt
    const q = a[(i + 1) % a.length] as Pt
    const dx = (q[0] as number) - (p[0] as number)
    const dz = (q[1] as number) - (p[1] as number)
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const ux = dx / len
    const uz = dz / len
    for (let j = 0; j < b.length; j++) {
      const r = b[j] as Pt
      const s = b[(j + 1) % b.length] as Pt
      const rx = (r[0] as number) - (p[0] as number)
      const rz = (r[1] as number) - (p[1] as number)
      const sx = (s[0] as number) - (p[0] as number)
      const sz = (s[1] as number) - (p[1] as number)
      if (Math.abs(ux * rz - uz * rx) > COLLINEAR || Math.abs(ux * sz - uz * sx) > COLLINEAR) continue
      const tr = ux * rx + uz * rz
      const ts = ux * sx + uz * sz
      const overlap = Math.min(len, Math.max(tr, ts)) - Math.max(0, Math.min(tr, ts))
      if (overlap > 0) total += overlap
    }
  }
  return total
}

export type RuleCode =
  | 'no_hall'
  | 'hall_miss'
  | 'detached'
  | 'kitchen_dining'
  | 'majlis_entrance'
  | 'bed_bath'
  | 'majlis_bed'

export type Violation = {
  code: RuleCode
  level: 'must' | 'should'
  rooms: string[]
  message: string
}
export type DesignCheck = { score: number; violations: Violation[]; passed: RuleCode[] }

// Rooms that must open onto the hall/corridor. Bathrooms, laundry and stores are reached through
// the room next to them, so they are exempt.
const SERVED: Kind[] = ['stair', 'bed', 'kitchen', 'majlis', 'entrance', 'dining', 'living']

/** Pairs of kinds that should share a wall (want 'adjacent') or should not (want 'apart'). */
export const PAIR_RULES: {
  code: RuleCode
  a: Kind
  b: Kind
  want: 'adjacent' | 'apart'
  weight: number
  message: string
}[] = [
  { code: 'kitchen_dining', a: 'kitchen', b: 'dining', want: 'adjacent', weight: 10, message: 'Kitchen should share a wall with the dining room' },
  { code: 'majlis_entrance', a: 'majlis', b: 'entrance', want: 'adjacent', weight: 8, message: 'Majlis should be next to the entrance' },
  { code: 'majlis_bed', a: 'majlis', b: 'bed', want: 'apart', weight: 6, message: 'Majlis (guests) should not share a wall with a bedroom' },
]

const WEIGHT = { no_hall: 25, hall_miss: 8, detached: 10, bed_bath: 6 }

/** `kinds` lets the caller state each room's type (the agent declares it); otherwise it is guessed from the name. */
export function checkDesign(plan: Plan, kinds?: Record<string, Kind>): DesignCheck {
  const rooms = plan.rooms.map((r) => ({ name: r.name, polygon: r.polygon, kind: kinds?.[r.name] ?? kindOf(r.name) }))
  const touch = (i: number, j: number) =>
    sharedWall(rooms[i]!.polygon, rooms[j]!.polygon) >= MIN_SHARED
  const violations: Violation[] = []
  const passed: RuleCode[] = []
  let penalty = 0
  const add = (v: Violation, weight: number) => {
    violations.push(v)
    penalty += weight
  }

  // Circulation: a hall or corridor exists and every served room touches it.
  const halls = rooms.map((r, i) => (r.kind === 'hall' ? i : -1)).filter((i) => i >= 0)
  if (rooms.length >= 6) {
    if (halls.length === 0) {
      add({ code: 'no_hall', level: 'must', rooms: [], message: 'No hall or corridor connects the rooms' }, WEIGHT.no_hall)
    } else {
      passed.push('no_hall')
      const missing = rooms
        .map((r, i) => (SERVED.includes(r.kind) && !halls.some((h) => touch(i, h)) ? r.name : null))
        .filter((n): n is string => n !== null)
      if (missing.length === 0) passed.push('hall_miss')
      else {
        add(
          { code: 'hall_miss', level: 'must', rooms: missing, message: `Not connected to the hall: ${missing.join(', ')}` },
          Math.min(24, WEIGHT.hall_miss * missing.length),
        )
      }
    }
  }

  // Detached rooms: no neighbour at all.
  const detached = rooms
    .map((r, i) => (rooms.some((_, j) => j !== i && touch(i, j)) ? null : r.name))
    .filter((n): n is string => n !== null)
  if (rooms.length > 1) {
    if (detached.length === 0) passed.push('detached')
    else {
      add(
        { code: 'detached', level: 'must', rooms: detached, message: `Detached from the other rooms: ${detached.join(', ')}` },
        Math.min(20, WEIGHT.detached * detached.length),
      )
    }
  }

  // Pair rules, only when both kinds are in the plan.
  for (const rule of PAIR_RULES) {
    const as = rooms.map((r, i) => (r.kind === rule.a ? i : -1)).filter((i) => i >= 0)
    const bs = rooms.map((r, i) => (r.kind === rule.b ? i : -1)).filter((i) => i >= 0)
    if (as.length === 0 || bs.length === 0) continue
    const pairs = as.flatMap((i) => bs.filter((j) => j !== i).map((j) => [i, j] as const))
    if (rule.want === 'adjacent') {
      if (pairs.some(([i, j]) => touch(i, j))) passed.push(rule.code)
      else add({ code: rule.code, level: 'should', rooms: [rooms[as[0]!]!.name, rooms[bs[0]!]!.name], message: rule.message }, rule.weight)
    } else {
      const bad = pairs.filter(([i, j]) => touch(i, j))
      if (bad.length === 0) passed.push(rule.code)
      else {
        add(
          { code: rule.code, level: 'should', rooms: [...new Set(bad.flatMap(([i, j]) => [rooms[i]!.name, rooms[j]!.name]))], message: rule.message },
          rule.weight,
        )
      }
    }
  }

  // Every bedroom has a bathroom next to it.
  const beds = rooms.map((r, i) => (r.kind === 'bed' ? i : -1)).filter((i) => i >= 0)
  const baths = rooms.map((r, i) => (r.kind === 'bath' ? i : -1)).filter((i) => i >= 0)
  if (beds.length > 0 && baths.length > 0) {
    const without = beds.filter((i) => !baths.some((j) => touch(i, j))).map((i) => rooms[i]!.name)
    if (without.length === 0) passed.push('bed_bath')
    else {
      add(
        { code: 'bed_bath', level: 'should', rooms: without, message: `No bathroom next to: ${without.join(', ')}` },
        Math.min(18, WEIGHT.bed_bath * without.length),
      )
    }
  }

  return { score: Math.max(0, Math.round(100 - penalty)), violations, passed }
}

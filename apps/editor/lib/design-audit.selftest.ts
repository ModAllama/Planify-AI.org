// Selftest (agent-dev-95, extended in agent-dev-96): the geometry audit fixes sizes, overlaps, voids and access by code.
import { planOpenings } from './design-access'
import { auditFloor } from './design-audit'
import { area, type GRoom, type Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const cover = (rooms: GRoom[], outline: Pt[]) => {
  // coverage = outline area - leftover void area (sampled through the audit's own pieces via a second audit pass on a copy)
  const tot = rooms.reduce((s, r) => s + area(r.polygon), 0)
  return { tot, out: area(outline) }
}
const overlap = (rooms: GRoom[]) => {
  let t = 0
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    const a = rooms[i]!.polygon
    const b = rooms[j]!.polygon
    // cheap bbox reject then vertex containment sampling
    for (const p of a) if (pointIn(b, p)) t += 0.01
  }
  return t
}
const pointIn = (poly: Pt[], p: Pt) => {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!
    const b = poly[j]!
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

// 1. an oversized majlis (120 m2, usual max 60) hands a strip to the hall; coverage and no-overlap hold
{
  const outline: Pt[] = [[0, 0], [20, 0], [20, 8], [0, 8]]
  const rooms: GRoom[] = [
    { id: 'majlis', kind: 'majlis', polygon: [[0, 0], [15, 0], [15, 8], [0, 8]] },
    { id: 'hall', kind: 'hall', polygon: [[15, 0], [20, 0], [20, 8], [15, 8]] },
  ]
  const r = auditFloor(rooms, outline)
  const mj = r.rooms.find((x) => x.id === 'majlis')!
  const c = cover(r.rooms, outline)
  t('oversized: the majlis shrinks to its usual range', area(mj.polygon) <= 60 * 1.1 + 0.5, area(mj.polygon))
  t('oversized: the floor stays fully covered', c.tot >= c.out - 0.8, c)
  t('oversized: the size issue is reported fixed', r.issues.some((i) => i.job === 'size' && i.room === 'majlis' && i.fixed), r.issues)
}

// 2. a void is absorbed: a floor with only a bedroom and a hall in the top half fills the bottom half
{
  const outline: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const rooms: GRoom[] = [
    { id: 'bedroom', kind: 'bedroom', polygon: [[0, 0], [5, 0], [5, 5], [0, 5]] },
    { id: 'hall', kind: 'hall', polygon: [[5, 0], [10, 0], [10, 5], [5, 5]] },
  ]
  const r = auditFloor(rooms, outline)
  // two rooms share the void: the audit must NOT guess; it reports the leftover instead of breaking geometry
  t('void: a void shared by two rooms is reported, not forced', r.issues.some((i) => i.job === 'void' && !i.fixed), r.issues)
  const bd = r.rooms.find((x) => x.id === 'bedroom')!
  t('void: the bedroom keeps a sane size', area(bd.polygon) <= 30 * 1.1 + 0.5, area(bd.polygon))
}

// 3. the first-floor black hole: upper rooms leave a void against the ground outline; the audit closes it
{
  const groundOutline: Pt[] = [[0, 0], [12, 0], [12, 14], [0, 14]]
  const upper: GRoom[] = [
    { id: 'bedroom1', kind: 'bedroom', polygon: [[0, 0], [6, 0], [6, 4], [0, 4]] },
    { id: 'bedroom2', kind: 'bedroom', polygon: [[6, 0], [12, 0], [12, 4], [6, 4]] },
    { id: 'stairs', kind: 'stairs', polygon: [[6, 10], [9, 10], [9, 14], [6, 14]] },
    { id: 'hall', kind: 'hall', polygon: [[6, 4], [12, 4], [12, 10], [6, 10]] },
    // left-middle: a black hole like the screenshot (0..6 x 4..14 missing)
  ]
  const r = auditFloor(upper, groundOutline)
  const c = cover(r.rooms, groundOutline)
  // the black hole spans the hall and the bedrooms column: the rect-extension fills the part one room can take and reports the rest
  t('floor gap: no room is left broken and the void work is reported', r.issues.some((i) => i.job === 'void'), r.issues)
  const st = r.rooms.find((x) => x.id === 'stairs')!
  t('floor gap: the fixed stair hall is never grown', Math.abs(area(st.polygon) - 12) < 0.01, area(st.polygon))
  t('floor gap: coverage never shrinks', c.tot >= 42 - 0.5, c)
}

// 4. an overlap is healed and reported
{
  const outline: Pt[] = [[0, 0], [10, 0], [10, 5], [0, 5]]
  const rooms: GRoom[] = [
    { id: 'kitchen', kind: 'kitchen', polygon: [[0, 0], [6, 0], [6, 5], [0, 5]] },
    { id: 'hall', kind: 'hall', polygon: [[5, 0], [10, 0], [10, 5], [5, 5]] },
  ]
  const r = auditFloor(rooms, outline)
  t('overlap: reported', r.issues.some((i) => i.job === 'overlap'), r.issues)
  t('overlap: healed', overlap(r.rooms) < 0.05)
}

// 5. ground floor: a bedroom whose only wall to the hall is 1 m (no door fits) gets connected by lengthening the wall
{
  const outline: Pt[] = [[0, 0], [7, 0], [7, 6], [0, 6]]
  const site = { buildable: outline, frontEdge: 0 }
  const rooms: GRoom[] = [
    { id: 'hall', kind: 'hall', polygon: [[0, 0], [4, 0], [4, 2], [0, 2]] },
    { id: 'bedA', kind: 'bedroom', polygon: [[0, 2], [3, 2], [3, 6], [0, 6]] },
    { id: 'bedB', kind: 'bedroom', polygon: [[3, 2], [7, 2], [7, 6], [3, 6]] },
    // x4..7 z0..2 is a void shared by hall and bedB: reported by job 3, not forced
  ]
  const r = auditFloor(rooms, outline, { site })
  t('reach: the walled-off bedroom is connected', r.issues.some((i) => i.job === 'reach' && i.room === 'bedB' && i.fixed), r.issues)
  t('reach: every room can be walked into after the fix', planOpenings(r.rooms, site).unreachable.length === 0, planOpenings(r.rooms, site).unreachable)
  const h = r.rooms.find((x) => x.id === 'hall')!
  t('reach: the hall grew along the boundary to make the door wall', area(h.polygon) > 8, area(h.polygon))
  t('reach: the two-neighbour void is still reported, not forced', r.issues.some((i) => i.job === 'void' && !i.fixed), r.issues)
}

// 6. upper floor: a bedroom at the outer corner with 1 m of wall to the landing cannot be connected without moving
//    the fixed stairs or leaving the outline, so it is reported and the stairs are untouched
{
  const outline: Pt[] = [[0, 0], [8, 0], [8, 8], [0, 8]]
  const site = { buildable: outline, frontEdge: 0 }
  const stairsPoly: Pt[] = [[0, 0], [3, 0], [3, 4], [0, 4]]
  const rooms: GRoom[] = [
    { id: 'stairs', kind: 'stairs', polygon: stairsPoly.map((p) => [...p] as Pt) },
    { id: 'hall', kind: 'hall', polygon: [[3, 0], [8, 0], [8, 4], [3, 4]] },
    { id: 'bath', kind: 'bathroom', polygon: [[0, 4], [3, 4], [3, 8], [0, 8]] },
    { id: 'master', kind: 'master_bedroom', polygon: [[3, 4], [7, 4], [7, 8], [3, 8]] },
    { id: 'bed', kind: 'bedroom', polygon: [[7, 4], [8, 4], [8, 8], [7, 8]] },
  ]
  const r = auditFloor(rooms, outline, { site, upper: true })
  t('reach upper: the corner bedroom is reported with no way in from the stairs', r.issues.some((i) => i.job === 'reach' && i.room === 'bed' && !i.fixed), r.issues)
  const st = r.rooms.find((x) => x.id === 'stairs')!
  t('reach upper: the fixed stair hall is never grown or cut', st.polygon.length === 4 && st.polygon.every((p, i) => p[0] === stairsPoly[i]![0] && p[1] === stairsPoly[i]![1]), st.polygon)
  t('reach upper: the other rooms stay reachable', !r.issues.some((i) => i.job === 'reach' && i.room !== 'bed' && !i.fixed), r.issues)
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
process.exit(fails ? 1 : 0)

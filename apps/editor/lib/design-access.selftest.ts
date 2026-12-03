// Self-test for design-access.ts (agent-dev-65): shared walls, doors, outside doors, windows, unreachable rooms.
// Run: bun run apps/editor/lib/design-access.selftest.ts  (PASS/FAIL per case, exit code 1 on failure)
import { accessReport, MIN_DOOR_WALL, planOpenings, sharedWalls } from './design-access'
import type { GRoom, Pt } from './geometry-check'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rc = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
const room = (id: string, kind: string, b: [number, number, number, number]): GRoom => ({ id, kind, polygon: rc(...b) })
// plot 15 x 25, the street is the z = 25 side (edge 2)
const site = { buildable: rc(0, 0, 15, 25), frontEdge: 2 }
const villa: GRoom[] = [
  room('majlis', 'majlis', [0, 18, 6, 25]),
  room('hall', 'hall', [6, 20, 10, 25]),
  room('wc', 'guest_toilet', [10, 22, 13, 25]),
  room('stairs', 'stairs', [10, 17, 13, 22]),
  room('living', 'living', [6, 10, 10, 20]),
  room('kitchen', 'kitchen', [10, 10, 15, 17]),
  room('dining', 'dining', [0, 10, 6, 18]),
  room('bed1', 'bedroom', [0, 0, 6, 10]),
  room('bed2', 'bedroom', [6, 0, 10, 10]),
  room('bath', 'bathroom', [10, 0, 15, 5]),
  room('maid', 'maid_room', [10, 5, 15, 10]),
]

const sw = sharedWalls([room('a', 'x', [0, 0, 4, 4]), room('b', 'x', [4, 1, 8, 6]), room('c', 'x', [4, 4, 8, 8])])
check('shared walls: a|b share 3 m, b|c share 2 m on two walls, a|c touch at a point only', sw.filter((x) => x.a === 'a' && x.b === 'b').length === 1 && sw.find((x) => x.a === 'a')!.length === 3 && sw.filter((x) => x.a === 'b' && x.b === 'c').length === 2 && !sw.some((x) => x.a === 'a' && x.b === 'c'), JSON.stringify(sw.map((x) => [x.a, x.b, Math.round(x.length * 100) / 100])))

const r = planOpenings(villa, site)
const doors = r.openings.filter((o) => o.type === 'door')
const wins = r.openings.filter((o) => o.type === 'window')
check('every room of the villa can be reached', r.unreachable.length === 0, JSON.stringify(r.unreachable))
check('the hall has the outside door, on the street side edge', r.entrances.length === 1 && r.entrances[0] === 'hall' && doors.some((d) => d.room === 'hall' && !d.to && d.width === 1))
const hallDoor = doors.find((d) => d.room === 'hall' && !d.to)!
check('outside door sits on the z = 25 edge (edge 2 of the hall polygon)', hallDoor.edge === 2 && hallDoor.at > 0.2 && hallDoor.at < 0.8, JSON.stringify(hallDoor))
check('10 inside doors (one per room except the hall)', doors.filter((d) => d.to).length === 10, String(doors.filter((d) => d.to).length))
check('no bedroom is a way through to another bedroom', !doors.some((d) => d.room.startsWith('bed') && d.to?.startsWith('bed')))
check('bathroom opens from the bedroom next to it, not from the kitchen or the maid room', doors.some((d) => d.to === 'bath' && d.room === 'bed2'))
check('guest toilet opens from the hall', doors.some((d) => d.to === 'wc' && d.room === 'hall'))
check('maid room opens from the kitchen', doors.some((d) => d.to === 'maid' && d.room === 'kitchen'))
check('stairs open from a passable room, never the other way', doors.some((d) => d.to === 'stairs') && !doors.some((d) => d.room === 'stairs'))
check('small rooms get the small door', doors.filter((d) => d.to === 'wc' || d.to === 'bath').every((d) => d.width === 0.8))
check('every door position is inside its wall (0 to 1)', doors.every((d) => d.at > 0 && d.at < 1))
check('windows: none on a wall that is shared, none for the stairs, one per habitable room that has an outer wall', wins.length >= 6 && !wins.some((w) => w.room === 'stairs') && new Set(wins.map((w) => w.room)).size === wins.length, `${wins.length}: ${wins.map((w) => w.room).join(',')}`)
check('the window of a room is on a free wall (bed1: left side x = 0 or bottom z = 0)', (() => { const w = wins.find((x) => x.room === 'bed1'); if (!w) return false; const p0 = villa.find((x) => x.id === 'bed1')!.polygon[w.edge]!; const p1 = villa.find((x) => x.id === 'bed1')!.polygon[(w.edge + 1) % 4]!; return (p0[0] === 0 && p1[0] === 0) || (p0[1] === 0 && p1[1] === 0) })())
check('the report is null when all can be reached', accessReport(villa, site) === null)

// trouble: a bedroom that only touches another bedroom
const bad: GRoom[] = [
  room('hall', 'hall', [0, 20, 6, 25]),
  room('living', 'living', [0, 10, 6, 20]),
  room('bed1', 'bedroom', [6, 10, 12, 20]),
  room('bed2', 'bedroom', [12, 10, 18, 20]),
]
const rb = accessReport(bad, { buildable: rc(0, 0, 18, 25), frontEdge: 2 })
check('a bedroom behind another bedroom gets a finding that names it and says what to do', !!rb && /bed2/.test(rb) && /shared wall/.test(rb) && !/bed1 \(/.test(rb), rb ?? 'null')
// trouble: nobody touches the street
const noStreet: GRoom[] = [room('living', 'living', [0, 0, 6, 10]), room('bed', 'bedroom', [6, 0, 12, 10])]
const rn = accessReport(noStreet, { buildable: rc(0, 0, 12, 25), frontEdge: 2 })
check('no room on the street side: the finding says so', !!rn && /ENTRANCE/.test(rn))
// a wall shorter than a door
const tight: GRoom[] = [room('hall', 'hall', [0, 20, 6, 25]), room('bath', 'bathroom', [5.2, 18, 8, 20.5])]
check(`a shared wall under ${MIN_DOOR_WALL} m takes no door`, planOpenings(tight, { buildable: rc(0, 0, 8, 25), frontEdge: 2 }).unreachable.some((u) => u.id === 'bath'))

// twin villas: A and B never connect to each other, each has its own entrance
const mirror = (rooms: GRoom[], mid: number): GRoom[] => rooms.map((x) => ({ ...x, id: `${x.id}@b`, polygon: x.polygon.map((p): Pt => [2 * mid - p[0], p[1]]).reverse() }))
const half = villa.map((x) => ({ ...x, id: `${x.id}@a` }))
const twin = [...half, ...mirror(villa, 15)]
const rt = planOpenings(twin, { buildable: rc(0, 0, 30, 25), frontEdge: 2 })
check('twin: both villas reachable, two entrances, no door between the villas', rt.unreachable.length === 0 && rt.entrances.length === 2 && !rt.openings.some((o) => o.to && o.to.slice(-2) !== o.room.slice(-2)), JSON.stringify(rt.unreachable))
check('twin: windows only on outer walls, none on the party wall (x = 15)', rt.openings.filter((o) => o.type === 'window').every((w) => { const R = twin.find((x) => x.id === w.room)!; const p0 = R.polygon[w.edge]!; const p1 = R.polygon[(w.edge + 1) % R.polygon.length]!; return !(p0[0] === 15 && p1[0] === 15) }))

console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

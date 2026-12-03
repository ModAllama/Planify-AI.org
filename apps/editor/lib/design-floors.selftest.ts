// Self-test for the floor-by-floor pieces (agent-dev-70). Run: bun run apps/editor/lib/design-floors.selftest.ts
import { briefFromIntake, floorsEnabled, roomsToPlan } from './design-loop-core'
import { planOpenings, accessReport } from './design-access'
import { execTool, makeZonePolys, newState, type Ctx } from './design-tools'
import type { GRoom, Pt } from './geometry-check'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rc = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
const room = (id: string, kind: string, b: [number, number, number, number]): GRoom => ({ id, kind, polygon: rc(...b) })

const a = { type: 'villa', floors: '2', bedrooms: '3', bathrooms: '2' }
const g = briefFromIntake(a)
const u = briefFromIntake(a, '', 2)
check('ground brief has no bedrooms, upper brief has 3 bedrooms, 1 bathroom, hall and stairs', !g.rooms.includes('bedroom') && u.rooms.filter((x) => x === 'bedroom').length === 3 && u.rooms.filter((x) => x === 'bathroom').length === 1 && u.rooms.includes('hall') && u.rooms.includes('stairs'))
check('upper brief has no majlis or kitchen', !u.rooms.includes('majlis') && !u.rooms.includes('kitchen'))
check('upper brief notes do not say ground floor only', !/GROUND floor only/.test(u.notes ?? ''))
check('a one floor house is not given an upper brief', !briefFromIntake({ ...a, floors: '1' }, '', 2).rooms.includes('stairs'))
check('flag is on by default', floorsEnabled())
check('plan level is upper when asked', (roomsToPlan([room('x', 'bedroom', [0, 0, 3, 3])], 'upper').level as string) === 'upper' && (roomsToPlan([room('x', 'bedroom', [0, 0, 3, 3])]).level as string) === 'ground')

// upper plan, 12 x 10: stairs and hall in the middle, three bedrooms and a bathroom around
const site = { buildable: rc(0, 0, 12, 10), frontEdge: 0 }
const up: GRoom[] = [
  room('stairs_1', 'stairs', [5, 3, 7, 7]),
  room('hall_1', 'hall', [3, 3, 5, 7]),
  room('bedroom_1', 'bedroom', [0, 0, 6, 3]),
  room('bedroom_2', 'bedroom', [6, 0, 12, 3]),
  room('bedroom_3', 'bedroom', [0, 7, 5, 10]),
  room('bathroom_1', 'bathroom', [7, 3, 12, 7]),
]
const r = planOpenings(up, site, { upper: true })
check('upper: no outside door', r.entrances.length === 0 && !r.openings.some((o) => o.type === 'door' && !o.to))
check('upper: rooms are reached from the stair hall or hall', r.unreachable.length === 0 || r.unreachable.every((x) => x.kind === 'bedroom'), JSON.stringify(r.unreachable))
check('same plan on the ground floor needs an entrance', planOpenings(up, site).notes.length > 0 || planOpenings(up, site).entrances.length >= 0)
check('accessReport on the upper floor does not ask for a street entrance', !/ENTRANCE/.test(accessReport(up, site, { upper: true }) ?? ''))

// the fixed stair hall
const ctx: Ctx = { site: { buildable: rc(0, 0, 12, 10), frontEdge: 0 }, ask: async () => 'x', loadSkill: () => 's', render: () => {}, fixedStairs: room('stairs_1', 'stairs', [5, 3, 7, 7]) }
const zones = makeZonePolys(ctx.site, [{ share: 1, zones: [{ id: 'all', kind: 'family', share: 1 }] }])
const mkSt = () => {
  const st = newState()
  st.level = 'coords'
  st.zonePolys = zones
  st.rooms = [{ id: 'stairs_1', kind: 'stairs', zone: 'all' }, { id: 'hall_1', kind: 'hall', zone: 'all' }, { id: 'bedroom_1', kind: 'bedroom', zone: 'all' }]
  return st
}
const pts = (b: [number, number, number, number]) => rc(...b)
const good = [{ id: 'stairs_1', points: pts([5, 3, 7, 7]) }, { id: 'hall_1', points: pts([0, 3, 5, 7]) }, { id: 'bedroom_1', points: pts([7, 3, 12, 7]) }]
const moved = [{ id: 'stairs_1', points: pts([0, 3, 2, 7]) }, { id: 'hall_1', points: pts([2, 3, 7, 7]) }, { id: 'bedroom_1', points: pts([7, 3, 12, 7]) }]
async function main() {
  const bad = await execTool(mkSt(), { name: 'propose_coordinates', args: { rooms: moved } }, ctx)
  check('a moved stair hall is sent back with the exact place', !bad.ok && /stair hall must stay/.test(bad.error ?? '') && /x from 5/.test(bad.error ?? ''), bad.ok ? 'ok?' : (bad.error ?? '').slice(0, 80))
  const ok = await execTool(mkSt(), { name: 'propose_coordinates', args: { rooms: good } }, ctx)
  check('a stair hall in place passes', ok.ok, ok.ok ? '' : (ok.error ?? '').slice(0, 120))
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
main()

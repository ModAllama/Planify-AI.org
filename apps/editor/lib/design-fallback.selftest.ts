// Selftest (agent-dev-75): the code fallback must give a plan people can walk through. node design-fallback.selftest.js
import { planOpenings } from './design-access'
import { fallbackRooms, makeZonePolys, seedCoordinates, type ZoneRow } from './design-tools'
import type { Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const rows: ZoneRow[] = [
  { share: 0.3, zones: [{ id: 'front', kind: 'public', share: 1 }] },
  { share: 0.4, zones: [{ id: 'mid', kind: 'family', share: 1 }] },
  { share: 0.3, zones: [{ id: 'back', kind: 'private', share: 1 }] },
]
for (const [w, d] of [[15, 25], [20, 25], [30, 20]] as [number, number][]) {
  const buildable: Pt[] = [[0, 0], [w, 0], [w, d], [0, d]]
  const site = { buildable, frontEdge: 0 }
  const brief = { type: 'villa' as const, rooms: ['majlis', 'guest_toilet', 'living', 'hall', 'dining', 'kitchen', 'bedroom', 'bedroom', 'bedroom', 'bathroom', 'bathroom', 'bathroom'] }
  const zp = makeZonePolys(site, rows)
  const rooms = fallbackRooms(brief, zp)
  t(`${w}x${d}: hall goes to the front zone`, rooms.find((r) => r.kind === 'hall')?.zone === 'front')
  const coords = seedCoordinates(zp, rooms)
  const plan = planOpenings(coords, site)
  t(`${w}x${d}: code fallback leaves no room unreachable`, plan.unreachable.length === 0, plan.unreachable.map((u) => u.id))
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
process.exit(fails ? 1 : 0)

// Selftest for the edit tools (agent-dev-74): node design-edit.selftest.js
import { moveRoom, resizeRoom } from './design-edit'
import { execTool, newState, type Ctx } from './design-tools'
import { area, type GRoom, type Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const rect = (id: string, x0: number, z0: number, x1: number, z1: number): GRoom => ({ id, kind: id, polygon: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] })
const base = [rect('living', 0, 0, 6, 8), rect('kitchen', 6, 0, 12, 8)]
const ok = (r: ReturnType<typeof moveRoom>): GRoom[] => ('rooms' in r ? r.rooms : [])
const b1 = ok(resizeRoom(base, { id: 'living', side: 'e', delta: 1 }))
t('resize east wall with neighbours: living grows, kitchen shrinks, still no gap', area(b1[0]!.polygon) === 56 && area(b1[1]!.polygon) === 40, b1)
const b2 = ok(resizeRoom(base, { id: 'living', side: 'e', delta: 1, with_neighbours: false }))
t('with_neighbours false: neighbour stays (an overlap results)', area(b2[1]!.polygon) === 48 && area(b2[0]!.polygon) === 56)
const b3 = ok(moveRoom(base, { id: 'kitchen', dx: 0, dz: 2 }))
t('move_room shifts the whole room only', b3[1]!.polygon[0]![1] === 2 && b3[0]!.polygon[0]![1] === 0)
t('input is not mutated', base[0]!.polygon[1]![0] === 6 && base[1]!.polygon[0]![0] === 6)
t('unknown room gives an error naming the rooms', 'error' in resizeRoom(base, { id: 'x', side: 'n', delta: 1 }) && (resizeRoom(base, { id: 'x', side: 'n', delta: 1 }) as { error: string }).error.includes('living'))
t('bad side, zero delta and huge step are refused', 'error' in resizeRoom(base, { id: 'living', side: 'q', delta: 1 }) && 'error' in resizeRoom(base, { id: 'living', side: 'n', delta: 0 }) && 'error' in moveRoom(base, { id: 'living', dx: 99, dz: 0 }))
const nw = ok(resizeRoom(base, { id: 'living', side: 'n', delta: '0,5' }))
t('comma decimals and string numbers are read', nw[0]!.polygon[0]![1] === -0.5)

async function run() {
  const site = { buildable: [[0, 0], [12, 0], [12, 8], [0, 8]] as Pt[], frontEdge: 0 }
  const ctx: Ctx = { site, ask: async () => '', loadSkill: () => null, render: () => {}, defaultBrief: { type: 'villa', rooms: [] } }
  const st = newState()
  st.level = 'coords'
  st.rooms = [{ id: 'living', kind: 'living', zone: 'z', size: 'medium' }, { id: 'kitchen', kind: 'kitchen', zone: 'z', size: 'medium' }]
  const first = await execTool(st, { name: 'move_room', args: { id: 'living', dx: 1 } }, ctx)
  t('edit before any rooms sent gives a clear error', first.ok === false)
  const overlapped = [rect('living', 0, 0, 7, 8), rect('kitchen', 6, 0, 12, 8)]
  const r1 = await execTool(st, { name: 'propose_coordinates', args: { rooms: overlapped.map((r) => ({ id: r.id, points: r.polygon })) } }, ctx)
  t('overlapping rooms fail the gate and are kept as the working copy', r1.ok === false && st.work?.length === 2, r1)
  const r2 = await execTool(st, { name: 'resize_room', args: { id: 'living', side: 'e', delta: -1, with_neighbours: false } }, ctx)
  t('one resize_room call fixes the overlap and passes the same gates', r2.ok === true && st.coords.length === 2, r2)
  const r3 = await execTool(st, { name: 'move_room', args: { id: 'zzz', dx: 1 } }, ctx)
  t('unknown room in the loop returns an error, no crash', r3.ok === false)
}
run().then(() => {
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  process.exit(fails ? 1 : 0)
})

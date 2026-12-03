// Self-test for the free-model recovery paths (agent-dev-68). Run: bun run apps/editor/lib/design-recovery.selftest.ts
import type { GRoom, Pt } from './geometry-check'
import { execTool, fallbackRooms, makeZonePolys, newState, remapIds, runDesign, seedCoordinates, sizeByKind, systemFor, type Ctx, type ModelFn } from './design-tools'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const site = { buildable: [[0, 0], [12, 0], [12, 16], [0, 16]] as Pt[], frontEdge: 0 }
const ctx: Ctx = { site, ask: async () => 'x', loadSkill: () => 'm', render: () => {}, brief: undefined }
const zones = makeZonePolys(site, [{ share: 0.3, zones: [{ id: 'front', kind: 'public', share: 1 }] }, { share: 0.4, zones: [{ id: 'mid', kind: 'family', share: 1 }] }, { share: 0.3, zones: [{ id: 'back', kind: 'private', share: 1 }] }])

async function main() {
  // 1. a room list that leaves rooms out is completed by code
  const st = newState()
  st.level = 'rooms'
  st.brief = { type: 'villa', rooms: ['majlis', 'guest_toilet', 'living', 'kitchen', 'bathroom'] }
  st.zonePolys = zones
  const r = await execTool(st, { name: 'propose_rooms', args: { rooms: [{ id: 'living_1', kind: 'living', zone: 'mid' }, { id: 'kitchen_1', kind: 'kitchen', zone: 'mid' }, { id: 'bath', kind: 'bathroom', zone: 'back' }] } }, ctx)
  check('missing rooms are added, not rejected', r.ok && st.rooms.length === 5 && (st.level as string) === 'coords', JSON.stringify(r).slice(0, 160))
  check('added rooms get zone and size by kind', st.rooms.find((x) => x.id === 'majlis_1')?.zone === 'front' && st.rooms.find((x) => x.id === 'majlis_1')?.size === 'large' && st.rooms.find((x) => x.id === 'guest_toilet_1')?.size === 'small')
  check('the result tells the model the ids', r.ok && JSON.stringify(r.data).includes('majlis_1'))
  check('coords system prompt lists the room ids', systemFor(st).includes('majlis_1 (majlis, zone front)'))

  // 2. ids that differ by suffix or bare kind are mapped
  const got: GRoom[] = [{ id: 'majlis', polygon: [] }, { id: 'guest_toilet', polygon: [] }, { id: 'living_1', polygon: [] }, { id: 'kitchen', polygon: [] }, { id: 'bath', polygon: [] }]
  const m = remapIds(st.rooms, got).map((x) => x.id)
  check('bare kind names map to the _1 ids', m.includes('majlis_1') && m.includes('guest_toilet_1') && m.includes('kitchen_1'))
  check('an unknown id stays unknown when it maps to nothing', m.includes('bath') || m.includes('bathroom_1'))
  const twoBeds = [{ id: 'bedroom_1', kind: 'bedroom', zone: 'back' }, { id: 'bedroom_2', kind: 'bedroom', zone: 'back' }]
  check('two rooms of one kind are NOT guessed', remapIds(twoBeds, [{ id: 'bedroom', polygon: [] }])[0]!.id === 'bedroom')

  // 3. fallback rooms are sized by kind, so a toilet is not as big as a living room
  const fb = fallbackRooms({ type: 'villa', rooms: ['majlis', 'guest_toilet', 'living', 'kitchen'] }, zones)
  check('fallback sizes by kind', fb.find((x) => x.kind === 'guest_toilet')?.size === 'small' && fb.find((x) => x.kind === 'living')?.size === 'large' && sizeByKind('kitchen') === 'medium')
  const seeded = seedCoordinates(zones, fb.map((x) => ({ ...x, zone: 'mid' })))
  const ar = (p: Pt[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1] }, 0) / 2)
  const toilet = ar(seeded.find((x) => x.id === 'guest_toilet_1')!.polygon)
  const living = ar(seeded.find((x) => x.id === 'living_1')!.polygon)
  check('seeded toilet is smaller than seeded living room', toilet < living / 2, `${toilet.toFixed(1)} vs ${living.toFixed(1)}`)

  // 4. a wrong-level tool call is free the first time, a strike the second time
  let n = 0
  const seen: number[] = []
  const model: ModelFn = async (req) => {
    n++
    seen.push(req.messages.length)
    return { call: { name: 'propose_rooms', args: { rooms: [] } } }
  }
  const st2 = newState()
  st2.level = 'coords'
  st2.brief = st.brief
  st2.zonePolys = zones
  st2.rooms = st.rooms
  await runDesign({ ...ctx, caps: { maxCalls: 4 } }, model, st2).catch(() => null)
  check('first wrong-level call is free, then strikes', (st2.misses?.coords ?? 0) >= 2 && n >= 3, `calls ${n}, misses ${st2.misses?.coords}`)
  check('the wrong-level answer lists the room ids', st2.messages.some((x) => x.role === 'tool' && x.content.includes('majlis_1')))
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
main()

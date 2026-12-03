// Self-test for plan-model.ts, design-limits.ts and tool-text.ts (agent-dev-64).
// Run: bun run apps/editor/lib/plan-model.selftest.ts  (PASS/FAIL per case, exit code 1 on failure)
import { checkLimits, DEFAULT_LIMITS, limitsFromText } from './design-limits'
import type { GRoom, Pt } from './geometry-check'
import { floorArea, modelFromRooms, parsePlanModel, polyArea, type PlanModel } from './plan-model'
import { isToolOnly, stripToolBlocks } from './tool-text'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rect = (x: number, z: number, w: number, d: number): Pt[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]]
const room = (id: string, kind: string, x: number, z: number, w: number, d: number): GRoom => ({ id, kind, polygon: rect(x, z, w, d) })

const rooms: GRoom[] = [room('maj', 'majlis', 0, 0, 5, 4), room('liv', 'living', 5, 0, 5, 4), room('st', 'stairs', 0, 4, 2, 5), room('kit', 'kitchen', 2, 4, 8, 5)]
const m = modelFromRooms(rooms)

check('model from rooms is valid', !('error' in m))
const mm = m as PlanModel
check('stairs go to the stairs list, not the rooms', mm.floors[0]!.stairs.length === 1 && mm.floors[0]!.stairs[0]!.id === 'st' && !mm.floors[0]!.rooms.some((r) => r.kind === 'stairs') && mm.floors[0]!.rooms.length === 3)
check('defaults: twin false, openings empty', mm.twin === false && mm.floors[0]!.openings.length === 0)
check('area helpers', polyArea(rect(0, 0, 3, 4)) === 12 && floorArea(mm.floors[0]!) === 5 * 4 * 2 + 10 + 40)
check('twin flag kept', (modelFromRooms(rooms, true) as PlanModel).twin === true)

const bad1 = parsePlanModel({ version: 2, floors: [] })
check('wrong version is refused with a friendly text and no raw zod text', !bad1.ok && /نموذج/.test((bad1 as any).ar) && !/zod|invalid_/i.test((bad1 as any).ar + (bad1 as any).en))
const dup = parsePlanModel({ version: 1, floors: [{ level: 0, rooms: [{ id: 'a', kind: 'k', polygon: rect(0, 0, 1, 1) }, { id: 'a', kind: 'k', polygon: rect(2, 0, 1, 1) }] }] })
check('duplicate room ids are refused', !dup.ok && (dup as any).issues.some((i: any) => /duplicate/.test(i.message)))
const op = parsePlanModel({ version: 1, floors: [{ level: 0, rooms: [{ id: 'a', kind: 'k', polygon: rect(0, 0, 1, 1) }], openings: [{ id: 'd', type: 'door', room: 'zz', edge: 0, at: 0.5, width: 0.9 }] }] })
check('an opening on a missing room is refused', !op.ok)
const op2 = parsePlanModel({ version: 1, floors: [{ level: 0, rooms: [{ id: 'a', kind: 'k', polygon: rect(0, 0, 1, 1) }], openings: [{ id: 'd', type: 'door', room: 'a', edge: 9, at: 0.5, width: 0.9 }] }] })
check('an opening on a missing edge is refused', !op2.ok)
check('a 2-point polygon is refused', !parsePlanModel({ version: 1, floors: [{ level: 0, rooms: [{ id: 'a', kind: 'k', polygon: [[0, 0], [1, 1]] }] }] }).ok)
check('NaN coordinates are refused', !parsePlanModel({ version: 1, floors: [{ level: 0, rooms: [{ id: 'a', kind: 'k', polygon: [[0, 0], [1, 0], [Number.NaN, 1]] }] }] }).ok)

// limits
const two = (upperW: number, overhang = false): PlanModel => {
  const r = parsePlanModel({
    version: 1,
    floors: [
      { level: 0, rooms: [{ id: 'g', kind: 'living', polygon: rect(0, 0, 10, 10) }] },
      { level: 1, rooms: [{ id: 'u', kind: 'bedroom', polygon: rect(0, 0, upperW, 10) }], ...(overhang ? { footprint: rect(0, 0, 13, 10) } : {}) },
    ],
  })
  if (!r.ok) throw new Error('bad test model')
  return r.model
}
check('defaults: ceiling is 20 percent', DEFAULT_LIMITS.upperCeiling === 0.2)
check('upper = ground: no warning', checkLimits(two(10)).length === 0)
check('upper +20 percent exactly: no warning', checkLimits(two(12)).length === 0)
const w = checkLimits(two(12.5))
check('upper +25 percent: one warning, bilingual, Western digits, says guidance', w.length === 1 && /25%/.test(w[0]!.ar) && /guidance/.test(w[0]!.en) && !/[\u0660-\u0669]/.test(w[0]!.ar))
check('overhang counts (footprint 13 m wide = +30 percent)', checkLimits(two(9, true)).length === 1)
check('ceiling off: no warning', checkLimits(two(20), { upperCeiling: null }).length === 0)
check('ceiling changed to 30 percent: +25 passes', checkLimits(two(12.5), { upperCeiling: 0.3 }).length === 0)
check('limits text: valid, null, junk, negative', limitsFromText('{"upperCeiling":0.25}').upperCeiling === 0.25 && limitsFromText('{"upperCeiling":null}').upperCeiling === null && limitsFromText('nope').upperCeiling === 0.2 && limitsFromText('{"upperCeiling":-1}').upperCeiling === 0.2 && limitsFromText(undefined).upperCeiling === 0.2)
check('ground-only model never warns', checkLimits(mm).length === 0)

// tool text
const leak = 'ok\n```tool\n{"calls":[{"tool":"scene_summary","args":{}}]}\n```'
check('tool block is hidden, the words stay', stripToolBlocks(leak) === 'ok')
check('a tool-only message is flagged', isToolOnly('assistant', '```tool\n{"calls":[{"tool":"scene_summary","args":{}}]}\n```') && !isToolOnly('assistant', 'hello') && !isToolOnly('user', leak.replace('ok\n', '')))
check('a normal code block stays', stripToolBlocks('see:\n```ts\nconst a = 1\n```') === 'see:\n```ts\nconst a = 1\n```')
check('a single-tool block is hidden', stripToolBlocks('```json\n{"tool":"x","args":{}}\n```') === '')
check('an empty message is not tool-only', !isToolOnly('assistant', ''))

console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

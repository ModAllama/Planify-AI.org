// Self-test for the 45 degree default, the irregular-plot skill and the all-tools system prompt (agent-dev-69).
import { checkGeometry, MIN_ANGLE_DEG, minAngleFromEnv, type Pt } from './geometry-check'
import { enterWithBrief, newState, systemFor, type Ctx } from './design-tools'
import { loadSkillText } from './design-skills'

declare const process: { exit: (code: number) => void; env: Record<string, string | undefined> }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
check('default minimum angle is 45', MIN_ANGLE_DEG === 45 && minAngleFromEnv() === 45)
const sharp: Pt[] = [[0, 0], [10, 0], [10, 2]]
const r1 = checkGeometry([{ id: 'a', polygon: sharp }], { minAngleDeg: minAngleFromEnv() })
check('a 11 degree tip is reported', r1.errors.some((e) => e.code === 'sharp_angle' && e.rooms[0] === 'a'))
const slanted: Pt[] = [[0, 0], [10, 0], [8, 6], [0, 6]]
check('a slanted wall is fine (no right angle needed)', !checkGeometry([{ id: 'b', polygon: slanted }], { minAngleDeg: minAngleFromEnv() }).errors.some((e) => e.code === 'sharp_angle'))
process.env.NEXT_PUBLIC_PLANIFY_MIN_ANGLE = '0'
check('env 0 turns it off', minAngleFromEnv() === 0)
process.env.NEXT_PUBLIC_PLANIFY_MIN_ANGLE = '30'
check('env 30 changes it', minAngleFromEnv() === 30)
delete process.env.NEXT_PUBLIC_PLANIFY_MIN_ANGLE

const mk = (buildable: Pt[]): Ctx => ({ site: { buildable, frontEdge: 0 }, ask: async () => 'x', loadSkill: loadSkillText, render: () => {} })
const angled = mk([[0, 0], [20, 0], [16, 25], [0, 22]])
const st = newState()
enterWithBrief(st, angled, { type: 'villa', rooms: ['living'] })
check('an angled plot loads the irregular skill with the villa skill', !!st.skill && /IRREGULAR PLOT SKILL/.test(st.skill.text) && /VILLA SKILL/.test(st.skill.text))
const st2 = newState()
enterWithBrief(st2, mk([[0, 0], [10, 0], [10, 10], [0, 10]]), { type: 'villa', rooms: ['living'] })
check('a rectangle does not', !!st2.skill && !/IRREGULAR/.test(st2.skill.text))
const sys = systemFor(st)
check('system prompt lists every level tool, the skills and the references', ['ask_user_question', 'set_zones', 'propose_rooms', 'propose_coordinates', 'submit_dimensions', 'render_plan', 'list_references', 'load_reference', 'irregular', 'apartment'].every((x) => sys.includes(x)))
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

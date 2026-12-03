// Selftest (agent-dev-80): the upper floor from the code fallback fills the ground outline, with a sane hall and the fixed stair hall.
import { briefFromIntake, roomsToPlan } from './design-loop-core'
import { runDesign, execTool, newState } from './design-tools'
import { loadSkillText } from './design-skills'
import { outlineSite } from './design-outline'
import { fitPlanToLot, validatePlan } from './agent-plan'
import { isSimple, type Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const area = (p: number[][]) => Math.abs(p.reduce((s, a, i) => { const c = p[(i + 1) % p.length] as number[]; return s + (a[0] as number) * (c[1] as number) - (c[0] as number) * (a[1] as number) }, 0) / 2)
const ans = { type: 'villa', floors: '2', bedrooms: '5', bathrooms: '3', majlis: 'yes', maid: 'yes', driver: 'yes' } as never
const dead = async () => { throw new Error('server_error') }
async function main() {
  const plots: [string, Pt[]][] = [
    ['trapezoid slanted front', [[0, 0], [20, 4.2], [20, 17.2], [0, 17.2]]],
    ['rectangle', [[0, 0], [20, 0], [20, 17], [0, 17]]],
    ['L shape', [[0, 0], [22, 0], [22, 12], [12, 12], [12, 25], [0, 25]]],
  ]
  for (const [name, poly] of plots) {
    const g = await runDesign({ site: { buildable: poly, frontEdge: 0 }, sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: briefFromIntake(ans, '', 1), autoRender: true } as never, dead)
    const stairs = g.verified?.find((r) => r.kind === 'stairs')
    if (!g.verified || !stairs) { t(`${name}: ground floor`, false); continue }
    const site = outlineSite(g.verified, 0, poly)
    const gt = g.verified.reduce((s, r) => s + area(r.polygon), 0)
    const u = await runDesign({ site, sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: briefFromIntake(ans, '', 2), fixedStairs: stairs, upper: true, autoRender: true } as never, dead)
    const rooms = u.verified ?? []
    const ut = rooms.reduce((s, r) => s + area(r.polygon), 0)
    // agent-dev-95: the rule is no voids and no gap against the floor below, so the upper floor covers the ground OUTLINE
    const oa = area(site.buildable)
    t(`${name}: upper floor covers the ground outline (${ut.toFixed(0)} of ${oa.toFixed(0)})`, Math.abs(ut - oa) / oa < 0.05, { ut, oa })
    const hall = rooms.find((r) => r.kind === 'hall')
    t(`${name}: the landing hall stays one simple polygon of at most 12 points`, !!hall && isSimple(hall.polygon) && hall.polygon.length <= 12, hall && { n: hall.polygon.length, a: Math.round(area(hall.polygon)) })
    const st = rooms.find((r) => r.kind === 'stairs')
    t(`${name}: the stair hall keeps the ground polygon`, !!st && Math.abs(area(st.polygon) - area(stairs.polygon)) < 0.2, st && area(st.polygon))
    const v = validatePlan(roomsToPlan(rooms, 'upper'))
    const b = site.buildable
    const xs = b.map((p) => p[0]), zs = b.map((p) => p[1])
    const f = fitPlanToLot(roomsToPlan(rooms, 'upper'), { minX: Math.min(...xs) - 1.5, maxX: Math.max(...xs) + 1.5, minZ: Math.min(...zs) - 1.5, maxZ: Math.max(...zs) + 1.5 }, { maxCoverage: 0.98 })
    t(`${name}: the upper plan is valid and fits`, v.ok && f.ok, { v: v.ok ? 'ok' : v.problems[0], f: f.ok ? 'ok' : f.error })
  }

  // agent-dev-89: the default floor split follows the Saudi custom (maid room upstairs, a small bathroom beside it)
  {
    const a2 = { type: 'villa', floors: '2', bedrooms: '3', bathrooms: '2', majlis: 'yes', maid: 'yes', driver: 'yes' } as never
    const g = briefFromIntake(a2, '', 1)
    t('default split: maid room upstairs, driver room downstairs', !g.rooms.includes('maid_room') && (g.upperRooms ?? []).includes('maid_room') && g.rooms.includes('driver_room') && (g.upperRooms ?? []).includes('bathroom'), g.upperRooms)
    const u = briefFromIntake(a2, '', 2)
    t('default split: the upper brief has the maid room and the stairs', u.rooms.includes('maid_room') && u.rooms.includes('stairs'), u.rooms)
    const a1 = { type: 'villa', floors: '1', bedrooms: '2', bathrooms: '2', majlis: 'yes', maid: 'yes', driver: 'no' } as never
    t('default split: a one-floor house keeps the maid room downstairs', briefFromIntake(a1, '', 1).rooms.includes('maid_room'))
  }
  // agent-dev-89: allocate_floors is validated and applied
  {
    const a2 = { type: 'villa', floors: '2', bedrooms: '2', bathrooms: '2', majlis: 'yes', maid: 'yes', driver: 'no' } as never
    const ctx = { site: { buildable: [[0, 0], [10, 0], [10, 10], [0, 10]] as Pt[], frontEdge: 0 }, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {} }
    const st = newState()
    st.brief = briefFromIntake(a2, '', 1)
    st.level = 'zones'
    const refuseReception = await execTool(st, { name: 'allocate_floors', args: { upper: ['majlis', 'bedroom'] } }, ctx as never)
    t('allocate_floors refuses reception rooms upstairs', !refuseReception.ok, refuseReception)
    const refuseMaidDown = await execTool(st, { name: 'allocate_floors', args: { upper: ['bedroom', 'bedroom', 'bathroom'] } }, ctx as never)
    t('allocate_floors insists on the maid room upstairs', !refuseMaidDown.ok, refuseMaidDown)
    const applied = await execTool(st, { name: 'allocate_floors', args: { upper: ['bedroom', 'bedroom', 'bathroom', 'maid_room'] } }, ctx as never)
    t('allocate_floors applies a valid split', applied.ok && !st.brief!.rooms.includes('bedroom') && st.brief!.rooms.includes('majlis') && (st.brief!.upperRooms ?? []).includes('stairs') && (st.brief!.upperRooms ?? []).includes('hall'), { applied, ground: st.brief!.rooms })
  }
  // agent-dev-90: the requested room count survives floor allocation (5 bedrooms, 3 bathrooms, maid, driver over two floors)
  {
    const g0 = await runDesign({ site: { buildable: [[0, 0], [20, 0], [20, 17], [0, 17]], frontEdge: 0 }, sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: briefFromIntake(ans, '', 1), autoRender: true } as never, dead)
    const st0 = g0.verified?.find((r) => r.kind === 'stairs')
    if (g0.verified && st0) {
      const u0 = await runDesign({ site: outlineSite(g0.verified, 0, [[0, 0], [20, 0], [20, 17], [0, 17]] as Pt[]), sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: briefFromIntake(ans, '', 2), fixedStairs: st0, upper: true, autoRender: true } as never, dead)
      const count = (rs: { kind?: string }[], k: string) => rs.filter((r) => r.kind === k).length
      const gv = g0.verified
      const uv = u0.verified ?? []
      const all = [...gv, ...uv]
      t('count: all 5 bedrooms survive across floors', count(all, 'bedroom') === 5, all.map((r) => r.kind))
      t('count: all 3 bathrooms survive across floors', count(all, 'bathroom') === 3, all.map((r) => r.kind))
      t('count: the maid room and the driver room survive', count(all, 'maid_room') === 1 && count(all, 'driver_room') === 1)
      t('count: the maid room is upstairs, the driver room downstairs', count(uv, 'maid_room') === 1 && count(gv, 'driver_room') === 1)
    } else t('count: floors ran', false)
  }
}
main().then(() => { console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0) })

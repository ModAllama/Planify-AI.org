// Selftest (agent-dev-76): provider errors are retried without a strike, then counted; and a slanted plot ends with a valid plan.
import { briefFromIntake, roomsToPlan } from './design-loop-core'
import { fitPlanToLot, validatePlan } from './agent-plan'
import { accessReport } from './design-access'
import { loadSkillText } from './design-skills'
import { fakeModel } from './harness/models'
import { clipToSite, isTransient, runDesign, type Ctx, type ModelFn } from './design-tools'
import type { Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
t('server_error is transient', isTransient('server_error') && isTransient('HTTP 503') && isTransient('rate limit') && !isTransient('invalid_messages'))
const b = briefFromIntake({ type: 'villa', floors: '1', bedrooms: '3', bathrooms: '3', majlis: 'yes' })
const mkCtx = (site: { buildable: Pt[]; frontEdge: number }): Ctx => ({ site, sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: b, autoRender: true, accessCheck: (rs) => accessReport(rs, site) })
t('a room sticking out of the plot is clipped inside it', (() => {
  const site: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const out = clipToSite([{ id: 'a', polygon: [[8, 2], [13, 2], [13, 6], [8, 6]] }, { id: 'b', polygon: [[20, 0], [24, 0], [24, 4], [20, 4]] }], site)
  return out.length === 1 && out[0]!.polygon.every((p) => p[0] <= 10.001)
})())
async function run() {
  const site = { buildable: [[0, 0], [20, 0], [20, 20], [0, 20]] as Pt[], frontEdge: 0 }
  // the first 2 calls at every level fail with server_error, then the good model answers: no fallback should be needed
  const good = fakeModel('good', b.rooms)
  let fail = 0
  let lastLevel = ''
  const flaky: ModelFn = async (req) => {
    if (req.level !== lastLevel) { lastLevel = req.level; fail = 0 }
    if (fail < 2) { fail++; throw new Error('server_error') }
    return good(req)
  }
  const st = await runDesign(mkCtx(site), flaky)
  t('2 server errors per level do not trigger the code fallback', st.degraded.length <= 1 && !!st.verified?.length, st.degraded)
  const dead: ModelFn = async () => { throw new Error('server_error') }
  const st2 = await runDesign(mkCtx(site), dead)
  t('a dead provider still ends with a valid plan from code', !!st2.verified?.length && st2.level === 'done', st2.degraded)
  for (const fe of [0, 1, 2, 3]) {
    const poly: Pt[] = [[0, 0], [20, 4.2], [20, 17.2], [0, 17.2]]
    const s3 = await runDesign(mkCtx({ buildable: poly, frontEdge: fe }), fakeModel('garbage', b.rooms))
    const plan = roomsToPlan(s3.verified ?? [])
    const v = validatePlan(plan)
    const f = fitPlanToLot(plan, { minX: -1.5, maxX: 21.5, minZ: -1.5, maxZ: 18.7 }, { maxCoverage: 0.95 })
    t(`trapezoid, front edge ${fe}: code fallback plan has no overlap and fits`, v.ok && f.ok, { v: v.ok ? 'ok' : v.problems[0], f: f.ok ? 'ok' : f.error })
  }
}
run().then(() => { console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0) })

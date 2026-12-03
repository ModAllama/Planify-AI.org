// Selftest (agent-dev-82): a rotated plot (diamond and other angles) with any street edge always ends with a valid plan that fits.
import { briefFromIntake, roomsToPlan } from './design-loop-core'
import { fitPlanToLot, validatePlan } from './agent-plan'
import { fakeModel } from './harness/models'
import { runDesign, type Ctx } from './design-tools'
import { loadSkillText } from './design-skills'
import { accessReport } from './design-access'
import type { Pt } from './geometry-check'
import { clipSmallOvershoot } from './design-tools'
let fails = 0
let total = 0
const bad: string[] = []
const ans = { type: 'villa', floors: '2', bedrooms: '5', bathrooms: '3', majlis: 'yes', maid: 'yes', driver: 'yes' } as never
const rot = (pts: Pt[], deg: number): Pt[] => {
  const a = (deg * Math.PI) / 180
  return pts.map(([x, z]) => [Math.round((x * Math.cos(a) - z * Math.sin(a)) * 100) / 100, Math.round((x * Math.sin(a) + z * Math.cos(a)) * 100) / 100] as Pt)
}
async function one(label: string, poly: Pt[], fe: number, kind: 'good' | 'garbage') {
  total++
  const t0 = Date.now()
  const b = briefFromIntake(ans, '', 1)
  const site = { buildable: poly, frontEdge: fe }
  const ctx: Ctx = { site, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: b, autoRender: true, accessCheck: (rs) => accessReport(rs, site) }
  const st = await runDesign(ctx, fakeModel(kind, b.rooms))
  const plan = roomsToPlan(st.verified ?? [])
  const v = validatePlan(plan)
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1])
  const f = fitPlanToLot(plan, { minX: Math.min(...xs) - 1.5, maxX: Math.max(...xs) + 1.5, minZ: Math.min(...zs) - 1.5, maxZ: Math.max(...zs) + 1.5 }, { maxCoverage: 0.98 })
  if (process.env.VERBOSE) console.log(`${label} fe${fe} ${kind} ${Date.now() - t0} ms ${st.verified?.length ?? 0} rooms ${v.ok ? 'valid' : 'INVALID'} ${f.ok ? 'fits' : 'NOFIT'}`)
  if (!(st.verified?.length && v.ok && f.ok)) { fails++; bad.push(`${label} fe${fe} ${kind}: ${v.ok ? '' : v.problems[0]?.message} ${f.ok ? '' : f.error}`) }
}
async function main() {
  // a room 0.05 m2 over the line is cut back by code; a room 3 m2 over is left for the model to fix
  const site: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]]
  const small = clipSmallOvershoot([{ id: 'a', polygon: [[8, 2], [10.01, 2], [10.01, 4.5], [8, 4.5]] }, { id: 'b', polygon: [[5, 5], [9, 5], [9, 9], [5, 9]] }, { id: 'c', polygon: [[8, 6], [11.5, 6], [11.5, 8], [8, 8]] }], site)
  const okSmall = small[0]?.polygon.every((p) => p[0] <= 10.0001) && small[2]?.polygon.some((p) => p[0] > 11)
  if (!okSmall) { fails++; bad.push('clipSmallOvershoot') }
  total++
  const sq: Pt[] = [[0, 0], [20, 0], [20, 20], [0, 20]]
  const rect: Pt[] = [[0, 0], [20, 0], [20, 14], [0, 14]]
  // seeded random sweep: size, angle, entrance side and model quality all vary; the same numbers every run
  let seed = 82
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
  for (let i = 0; i < 24; i++) {
    const w = 14 + Math.round(rnd() * 14), d = 12 + Math.round(rnd() * 14), deg = Math.round(rnd() * 89)
    const kind = rnd() < 0.5 ? 'good' : 'garbage'
    await one(`random ${w}x${d} rot ${deg}`, rot([[0, 0], [w, 0], [w, d], [0, d]], deg), Math.floor(rnd() * 4), kind)
  }
  for (const deg of (process.env.DEG ?? '45,30,15,60,75,10,37').split(',').map(Number)) for (const fe of [0, 1, 2, 3]) {
    await one(`diamond ${deg}`, rot(sq, deg), fe, 'garbage')
    await one(`rect ${deg}`, rot(rect, deg), fe, 'good')
  }
}
main().then(() => {
  for (const b of bad.slice(0, 12)) console.log(`FAIL  ${b}`)
  console.log(`${total - fails}/${total} rotated plots end valid`)
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  process.exit(fails ? 1 : 0)
})

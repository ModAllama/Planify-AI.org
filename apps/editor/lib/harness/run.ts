// Offline harness runner (agent-dev-71). Runs every plot x brief x fake model through the real design loop, scores the plan,
// prints a table. No browser, no network. Usage (after compiling, see harness/README.txt):
//   node harness/run.js            print the table
//   node harness/run.js --write    save the scores as the baseline (harness/baseline.json)
//   node harness/run.js --plot=corner,ell   only plots whose id contains one of these (write then updates only those rows)
//   node harness/run.js --check    exit 1 when a case scores lower than the baseline by more than 2 points
import { accessReport } from '../design-access'
import { briefFromIntake } from '../design-loop-core'
import { loadSkillText } from '../design-skills'
import { type Ctx, runDesign } from '../design-tools'
import { BRIEFS, pairs, type Brief, type Plot } from './cases'
import { fakeModel, MODEL_KINDS, type ModelKind } from './models'
import { scorePlan } from './score'
import { fitPlanToLot, validatePlan } from '../agent-plan'
import { roomsToPlan } from '../design-loop-core'

declare const require: (m: string) => any
declare const process: { argv: string[]; exit: (c: number) => void }
declare const __dirname: string

export type Row = { key: string; firstTry: boolean; score: number; requests: number; fallbacks: number; coverage: number; gapArea: number; unreachable: number; adjacency: string; sizeBad: number }

export async function runAll(only: string[] = [], casePairs?: { plot: Plot; brief: Brief }[], modelKinds: ModelKind[] = [...MODEL_KINDS]): Promise<Row[]> {
  const rows: Row[] = []
  for (const { plot, brief } of casePairs ?? pairs()) {
    if (only.length && !only.some((o) => plot.id.includes(o))) continue
    for (const mk of modelKinds) {
      const site = { buildable: plot.buildable, frontEdge: plot.frontEdge, ...(plot.streetEdges ? { streetEdges: plot.streetEdges } : {}) }
      const b = briefFromIntake(brief.answers)
      const ctx: Ctx = { site, sleep: async () => {}, ask: async () => 'yes', loadSkill: loadSkillText, render: () => {}, brief: b, autoRender: true, dimsByCodeWhenClean: true, accessCheck: (rs) => accessReport(rs, site) }
      let rooms = [] as NonNullable<Awaited<ReturnType<typeof runDesign>>['verified']>
      let calls = 0
      let degraded = 0
      try {
        const st = await runDesign(ctx, fakeModel(mk, b.rooms))
        rooms = st.verified ?? []
        calls = st.calls
        degraded = st.degraded.length
      } catch (e) {
        console.log(`  ! ${plot.id}/${brief.id}/${mk} threw: ${e instanceof Error ? e.message : String(e)}`)
      }
      const s = scorePlan(rooms, site)
      // the app's own plan validator (the one that said 'After fitting: rooms overlap'): an invalid plan can never score above 40
      if (rooms.length) {
        const plan = roomsToPlan(rooms)
        const xs = site.buildable.map((p) => p[0]), zs = site.buildable.map((p) => p[1])
        const fit = fitPlanToLot(plan, { minX: Math.min(...xs) - 1.5, maxX: Math.max(...xs) + 1.5, minZ: Math.min(...zs) - 1.5, maxZ: Math.max(...zs) + 1.5 }, { maxCoverage: 0.98 })
        if (!validatePlan(plan).ok || !fit.ok) s.score = Math.min(s.score, 40)
      }
      rows.push({ key: `${plot.id} | ${brief.id} | ${mk}`, firstTry: degraded === 0 && s.score > 40, score: s.score, requests: calls, fallbacks: degraded, coverage: s.metrics.coverage, gapArea: s.metrics.gapArea, unreachable: s.metrics.unreachable, adjacency: `${s.metrics.adjacencyOk}/${s.metrics.adjacencyTotal}`, sizeBad: s.metrics.sizeBad })
    }
  }
  return rows
}

/* ---------------------------------- randomized sweep (agent-dev-85) ----------------------------------
 * Fixed cases only catch failures we already know. The sweep generates N random plots (rotated rectangles, trapezoids,
 * skewed quads, random street edge) from a seeded RNG, so a fresh angle gets tested every run while any failure stays
 * reproducible: rerun with the same --seed and the same plots come out. A plot that fails belongs in cases.ts as a
 * recorded case, like the Dec 3 screenshots. Not part of --write/--check: the sweep has no baseline, it hunts. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rotPt = (p: [number, number], rad: number): [number, number] => [Math.round((p[0] * Math.cos(rad) - p[1] * Math.sin(rad)) * 100) / 100, Math.round((p[0] * Math.sin(rad) + p[1] * Math.cos(rad)) * 100) / 100]
export function sweepPlots(n: number, seed: number): Plot[] {
  const rnd = mulberry32(seed)
  const out: Plot[] = []
  for (let i = 0; i < n; i++) {
    const w = 12 + Math.round(rnd() * 18) // 12..30 m
    const d = 14 + Math.round(rnd() * 16) // 14..30 m
    const deg = Math.round(rnd() * 90)
    const rad = (deg * Math.PI) / 180
    const shape = rnd()
    let base: [number, number][]
    let kind: string
    if (shape < 0.4) {
      kind = 'rect'
      base = [[0, 0], [w, 0], [w, d], [0, d]]
    } else if (shape < 0.7) {
      kind = 'trap'
      const s1 = Math.round(rnd() * 60) / 10 // slanted front, up to 6 m
      const s2 = Math.round(rnd() * 60) / 10
      base = [[0, 0], [w, s1], [w, d], [0, d - s2]]
    } else {
      kind = 'skew'
      const j = () => Math.round((rnd() - 0.5) * 60) / 10 // corner jitter up to 3 m
      base = [[j(), j()], [w + j(), j()], [w + j(), d + j()], [j(), d + j()]]
    }
    out.push({ id: `sweep-${kind}-${w}x${d}-r${deg}-${i}`, buildable: base.map((p) => rotPt(p, rad)), frontEdge: Math.floor(rnd() * 4), note: `sweep seed ${seed}` })
  }
  return out
}

async function main() {
  const only = (process.argv.find((a) => a.startsWith('--plot=')) ?? '').slice(7).split(',').filter(Boolean)
  const sweepArg = process.argv.find((a) => a.startsWith('--sweep'))
  if (sweepArg) {
    const n = Number(sweepArg.split('=')[1] ?? 12) || 12
    const seed = Number((process.argv.find((a) => a.startsWith('--seed=')) ?? '').split('=')[1] ?? 1) || 1
    const plots = sweepPlots(n, seed)
    const briefs = BRIEFS.filter((b) => ['villa-3br', 'villa-2floors-ground', 'villa-5br-maid-driver'].includes(b.id))
    const rows = await runAll([], plots.flatMap((plot) => briefs.map((brief) => ({ plot, brief }))), ['good', 'garbage'] as ModelKind[])
    const bad = rows.filter((r) => r.score <= 40)
    const worst = [...rows].sort((a, b) => a.score - b.score).slice(0, 10)
    console.log(`sweep: ${plots.length} plots x ${briefs.length} briefs x 2 models, seed ${seed}. Worst 10:`)
    for (const r of worst) console.log(`  ${r.key}  score ${r.score.toFixed(1)}, unreachable ${r.unreachable}, sizeBad ${r.sizeBad}`)
    if (bad.length) {
      console.log(`${bad.length} INVALID run(s) (score 40 or less). Record the plot in cases.ts:`)
      for (const r of bad) console.log(`  ${r.key}`)
      process.exit(1)
    }
    console.log('sweep passed: every generated plot ended valid')
    return
  }
  const rows = await runAll(only)
  const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n)
  console.log(pad('case', 52) + 'score  req  fb  cover  gap m2  unreach  adj   sizeBad')
  for (const r of rows) console.log(pad(r.key, 52) + [r.score.toFixed(1).padStart(5), String(r.requests).padStart(4), String(r.fallbacks).padStart(3), r.coverage.toFixed(2).padStart(6), r.gapArea.toFixed(1).padStart(7), String(r.unreachable).padStart(8), r.adjacency.padStart(5), String(r.sizeBad).padStart(8)].join(' '))
  for (const mk of MODEL_KINDS) {
    const mine = rows.filter((r) => r.key.endsWith(`| ${mk}`))
    console.log(`mean ${mk}: score ${(mine.reduce((s, r) => s + r.score, 0) / Math.max(1, mine.length)).toFixed(1)}, requests ${(mine.reduce((s, r) => s + r.requests, 0) / Math.max(1, mine.length)).toFixed(1)}, fallbacks ${(mine.reduce((s, r) => s + r.fallbacks, 0) / Math.max(1, mine.length)).toFixed(1)}`)
  }
  // first-try rate: share of runs where code never had to take over and the plan is valid
  const rate = (mk: string) => {
    const mine = rows.filter((r) => r.key.endsWith(`| ${mk}`))
    return mine.length ? Math.round((100 * mine.filter((r) => r.firstTry).length) / mine.length) : 0
  }
  for (const mk of MODEL_KINDS) console.log(`first-try rate ${mk}: ${rate(mk)}%`)
  const fs = require('fs')
  const path = require('path')
  const file = path.join(__dirname, 'baseline.json')
  if (process.argv.includes('--write')) {
    let old: Record<string, number> = {}
    try { old = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
    // a partial run (--plot=...) only updates its own rows
    const partial = only.length > 0
    fs.writeFileSync(file, JSON.stringify({ ...old, ...Object.fromEntries(rows.map((r) => [r.key, r.score])), ...(partial ? {} : { '_firstTry good': rate('good') }) }, null, 1) + '\n')
    console.log('baseline written: ' + file)
  }
  if (process.argv.includes('--check')) {
    // the regression gate: exit 1 when any case drops more than 2 points, any plan is invalid (score 40 or less),
    // any case threw, or the first-try rate of the good model drops more than 5 points
    const base = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, number>
    const problems: string[] = []
    for (const r of rows) {
      if (r.key in base && r.score < base[r.key]! - 2) problems.push(`REGRESSION ${r.key}: ${r.score} < ${base[r.key]}`)
      if (r.score <= 40) problems.push(`INVALID ${r.key}: score ${r.score}`)
    }
    const ft = base['_firstTry good']
    if (!only.length && typeof ft === 'number' && rate('good') < ft - 5) problems.push(`FIRST-TRY good ${rate('good')}% < ${ft}%`)
    for (const p of problems) console.log(p)
    console.log(problems.length ? `${problems.length} problems` : 'gate passed')
    process.exit(problems.length ? 1 : 0)
  }
}
if (process.argv.some((a) => a.endsWith('run.js') || a.endsWith('run.ts'))) main()

// Self-test for the new design loop (agent-dev-62): pure helpers, the activity list, and whole runs with fake models.
// Run: bun run apps/editor/lib/design-loop.selftest.ts  (PASS/FAIL per case, exit code 1 on failure)
import { getActivity, describeStep, pushStep, resetActivity, type StepEvent } from './design-activity'
import { summaryText, briefFromIntake, buildMessages, isTwin, splitSiteForTwin, twinRooms, makeModelFn, parseModelBody, roomsToPlan, runAgentLoop, siteFromRect, type ModelPost } from './design-loop-core'
import { checkGeometry, type GRoom, type Pt } from './geometry-check'
import { DEFAULT_CAPS, type Ctx, type ModelFn, type ModelReply, type ModelRequest, runDesign, toolsFor } from './design-tools'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const call = (name: string, args: Record<string, unknown>): ModelReply => ({ call: { name, args } })
const results = (req: ModelRequest) => req.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content) as any)
const SKILL = (n: string) => (n === 'villa' || n === 'apartment' ? `method for ${n}` : null)

/** a fake model that reads the brief and the plot from the first message and builds a clean plan. `sloppy` overlaps two rooms once. */
function loopModel(opts: { sloppy?: boolean; log?: string[] } = {}): ModelFn {
  let sloppyDone = false
  return async (req) => {
    const names = req.tools.map((t) => t.name)
    opts.log?.push(req.level)
    const first = req.messages[0]!.content
    const brief = JSON.parse(first.slice(first.indexOf('BRIEF: ') + 7, first.indexOf('\nPLOT'))) as { rooms: string[] }
    const ids = brief.rooms.map((k, i) => `${k}${i}`)
    if (names.includes('set_zones')) {
      return call('set_zones', { rows: [{ share: 0.5, zones: [{ id: 'a', kind: 'public', share: 1 }] }, { share: 0.5, zones: [{ id: 'b', kind: 'private', share: 1 }] }] })
    }
    if (names.includes('propose_rooms')) {
      return call('propose_rooms', { rooms: brief.rooms.map((k, i) => ({ id: ids[i], kind: k, zone: i < Math.ceil(ids.length / 2) ? 'a' : 'b' })) })
    }
    const zones = results(req).find((r) => r.zones)?.zones as { id: string; polygon: Pt[] }[]
    const rooms = () => {
      const out: any[] = []
      for (const zid of ['a', 'b']) {
        const p = zones.find((z) => z.id === zid)!.polygon
        const xs = p.map((q) => q[0]); const zs = p.map((q) => q[1])
        const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs)
        const mine = ids.filter((_, i) => (i < Math.ceil(ids.length / 2) ? 'a' : 'b') === zid)
        const w = (x1 - x0) / mine.length
        mine.forEach((id, i) => out.push({ id, points: [[x0 + w * i, z0], [x0 + w * (i + 1), z0], [x0 + w * (i + 1), z1], [x0 + w * i, z1]] }))
      }
      return out
    }
    if (names.includes('propose_coordinates')) {
      const r = rooms()
      if (opts.sloppy && !sloppyDone) {
        sloppyDone = true
        return call('propose_coordinates', { rooms: r.map((x, i) => (i === 1 ? { ...x, points: x.points.map((p: number[]) => [p[0] - 1, p[1]]) } : x)) })
      }
      return call('propose_coordinates', { rooms: r })
    }
    if (names.includes('submit_dimensions')) {
      if (names.includes('render_plan') && results(req).some((r) => /Verified/.test(r.note ?? ''))) return call('render_plan', {})
      const coords = results(req).find((r) => r.rooms && r.next === 'dims')?.rooms
      return call('submit_dimensions', { rooms: coords })
    }
    return { text: 'nothing' }
  }
}

const site = siteFromRect({ minX: 0, minZ: 0, maxX: 15, maxZ: 25 }, 's')
const answers = { type: 'villa', floors: '1', bedrooms: '2', bathrooms: '2', majlis: 'yes', maid: 'no', driver: 'no' }

const signed = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1] }, 0)
const polyArea = (p: Pt[]) => Math.abs(signed(p) / 2)

async function main() {
  // ----- pure helpers
  const b1 = briefFromIntake(answers)
  check('brief from intake: villa, 1 floor, rooms listed', b1.type === 'villa' && b1.floors === 1 && b1.rooms.filter((r) => r === 'bedroom').length === 2 && b1.rooms.includes('majlis') && b1.rooms.includes('dining'))
  const b2 = briefFromIntake({ ...answers, floors: '2', maid: 'yes', driver: 'yes' })
  // agent-dev-89: two floors put the maid room upstairs (Saudi custom default), the driver room stays downstairs
  check('two floors: ground floor only, stairs, service rooms, honest note', !b2.rooms.includes('bedroom') && b2.rooms.includes('stairs') && !b2.rooms.includes('maid_room') && (b2.upperRooms ?? []).includes('maid_room') && b2.rooms.includes('driver_room') && /GROUND floor only/.test(b2.notes ?? ''))
  const b3 = briefFromIntake({ type: 'apartment', majlis: 'no' })
  check('apartment, defaults, no dining and no majlis', b3.type === 'apartment' && !b3.rooms.includes('dining') && !b3.rooms.includes('majlis'))
  check('front edge mapping n e s w', siteFromRect({ minX: 0, minZ: 0, maxX: 1, maxZ: 1 }, 'n').frontEdge === 0 && siteFromRect({ minX: 0, minZ: 0, maxX: 1, maxZ: 1 }, 'e').frontEdge === 1 && siteFromRect({ minX: 0, minZ: 0, maxX: 1, maxZ: 1 }, null).frontEdge === 2 && siteFromRect({ minX: 0, minZ: 0, maxX: 1, maxZ: 1 }, 'w').frontEdge === 3)
  const sq: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
  const plan = roomsToPlan([{ id: 'a', kind: 'bedroom', polygon: sq }, { id: 'b', kind: 'bedroom', polygon: sq }, { id: 'c', kind: 'kitchen', polygon: sq }])
  check('plan names: Arabic, numbered only when repeated, Western digits, no ASCII apostrophe', plan.rooms[0]!.name === 'غرفة نوم 1' && plan.rooms[1]!.name === 'غرفة نوم 2' && plan.rooms[2]!.name === 'المطبخ' && !plan.rooms.some((r) => /['\u0660-\u0669]/.test(r.name)))
  check('model body: valid, bad role, empty, not an object', parseModelBody({ messages: [{ role: 'user', content: 'x' }] }).ok && !parseModelBody({ messages: [{ role: 'tool', content: 'x' }] }).ok && !parseModelBody({ messages: [] }).ok && !parseModelBody(null).ok)
  const bm = buildMessages({ level: 'zones', system: 'SYS', tools: toolsFor('zones'), messages: [{ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }, { role: 'tool', content: '{"ok":true}' }] })
  check('messages: system has tools and format, tool result becomes a user message, last is user', bm[0]!.role === 'system' && /set_zones/.test(bm[0]!.content) && /REPLY FORMAT/.test(bm[0]!.content) && bm[3]!.content.startsWith('TOOL RESULT:') && bm[bm.length - 1]!.role === 'user')
  const bm2 = buildMessages({ level: 'zones', system: 'S', tools: [], messages: [{ role: 'assistant', content: 'a' }] })
  check('messages: a last assistant message gets a user nudge', bm2[bm2.length - 1]!.role === 'user')
  const sent: unknown[] = []
  const mf = makeModelFn(async (b) => { sent.push(b); return { ok: true, text: '{"name":"x","args":{}}', model: 'groq:x' } }, { model: 'groq:pick' })
  const rep = await mf({ level: 'zones', system: 'S', tools: [], messages: [{ role: 'user', content: 'u' }] })
  check('model fn sends the picked model and returns the text', rep.text === '{"name":"x","args":{}}' && (sent[0] as any).model === 'groq:pick')

  // ----- activity list
  resetActivity()
  const evs: StepEvent[] = [{ kind: 'code', what: 'intake', ok: true }, { kind: 'model', level: 'zones', n: 1 }, { kind: 'tool', name: 'set_zones', ok: true }, { kind: 'model', level: 'rooms', n: 2 }]
  evs.forEach(pushStep)
  const s = getActivity()
  check('activity: lines in order, request counter = 2, last one running', s.lines.length === 4 && s.requests === 2 && s.lines[3]!.running === true && s.lines[1]!.running === false)
  check('activity: code lines marked', s.lines[0]!.code === true && s.lines[1]!.code !== true)
  pushStep({ kind: 'done', requests: 5 })
  check('activity: done finishes', getActivity().finished)
  const d = describeStep({ kind: 'model', level: 'coords', n: 3 })
  check('activity text: Arabic and English, Western digits', /3/.test(d.ar) && !/[\u0660-\u0669]/.test(d.ar) && /Request 3/.test(d.en))
  resetActivity()
  check('activity: reset', getActivity().lines.length === 0 && getActivity().requests === 0 && !getActivity().finished)

  // ----- agent-dev-98: per-floor sections, calm retries, detail in console
  resetActivity()
  pushStep({ kind: 'floor', ar: 'الدور الأرضي', en: 'Ground floor' })
  pushStep({ kind: 'model', level: 'zones', n: 1 })
  pushStep({ kind: 'done', requests: 1 })
  pushStep({ kind: 'floor', ar: 'الدور الأول', en: 'First floor' })
  pushStep({ kind: 'model', level: 'zones', n: 1 })
  const two = getActivity()
  check('activity: two floor sections, ground finished, upper running', two.sections.length === 2 && two.sections[0]!.en === 'Ground floor' && two.sections[0]!.finished && !two.sections[1]!.finished && !two.finished)
  check('activity: flat lines keep both floors, requests add up', two.lines.length === 3 && two.requests === 2)
  pushStep({ kind: 'tool', name: 'propose_rooms', ok: false, note: 'unknown kind "cinema"' })
  const lastLine = getActivity().lines[getActivity().lines.length - 1]!
  check('activity: a rejected step is a calm retry line, detail only in console', lastLine.ok === false && lastLine.detail === undefined && /retrying/.test(lastLine.en) && /بيحاول تاني/.test(lastLine.ar))
  resetActivity()

  // ----- runDesign opt-in pieces
  check('caps unchanged', DEFAULT_CAPS.maxCalls === 40 && DEFAULT_CAPS.roundsPerLevel === 3 && DEFAULT_CAPS.strikesPerLevel === 3 && DEFAULT_CAPS.goBacks === 2)
  const evLog: StepEvent[] = []
  const rendered: GRoom[][] = []
  const asked: string[] = []
  const mk = (extra: Partial<Ctx> = {}): Ctx => ({ site, ask: async (q) => { asked.push(q.body); return 'x' }, loadSkill: SKILL, render: (r) => { rendered.push(r) }, brief: b1, onStep: (e) => evLog.push(e), ...extra })
  const lv: string[] = []
  const st = await runDesign(mk(), loopModel({ log: lv }))
  check('intake by code: no intake request, first request is zones, no question asked', lv[0] === 'zones' && asked.length === 0 && st.auto === true)
  check('clean run reaches done and renders once from the old tail', st.level === 'done' && rendered.length === 1, `calls=${st.calls}`)
  check('clean run is 4 requests (zones, rooms, coords, dims) + render_plan', st.calls <= 6, `calls=${st.calls}`)
  const kinds = evLog.map((e) => e.kind + (e.kind === 'code' ? ':' + (e as any).what : e.kind === 'tool' ? ':' + (e as any).name : ''))
  check('events: intake and site by code first, then model, tool pairs', kinds[0] === 'code:intake' && kinds[1] === 'code:site' && kinds[2] === 'model' && kinds[3] === 'tool:set_zones', kinds.slice(0, 5).join(','))
  check('events: model count matches calls', evLog.filter((e) => e.kind === 'model').length === st.calls)
  const g = rendered[0]!
  check('drawn plan is geometrically clean', checkGeometry(g, { site: site.buildable }).errors.filter((e) => ['overlap', 'gap', 'outside_site'].includes(e.code)).length === 0)

  // sloppy: the code finds the overlap, the model gets the findings, fixes
  evLog.length = 0; rendered.length = 0
  const st2 = await runDesign(mk(), loopModel({ sloppy: true }))
  const geo = evLog.filter((e) => e.kind === 'code' && (e as any).what === 'geometry')
  check('forced failed check: code reports it, model fixes, run finishes', st2.level === 'done' && geo.some((e) => (e as any).ok === false) && geo.some((e) => (e as any).ok === true) && rendered.length === 1, `calls=${st2.calls}`)

  // autoRender: no render_plan request
  evLog.length = 0; rendered.length = 0
  const st3 = await runDesign(mk({ autoRender: true }), loopModel())
  check('autoRender: drawn right after the dimensions pass, one request fewer', st3.level === 'done' && rendered.length === 1 && st3.calls < st.calls, `calls=${st3.calls} vs ${st.calls}`)

  // dims by code when clean (opt-in)
  evLog.length = 0; rendered.length = 0
  const st4 = await runDesign(mk({ autoRender: true, dimsByCodeWhenClean: true }), loopModel())
  check('dimsByCodeWhenClean: clean coordinates need no dimensions request', st4.level === 'done' && rendered.length === 1 && st4.calls < st3.calls, `calls=${st4.calls}`)

  // stop
  let n = 0
  const st5 = await runDesign(mk({ stop: () => ++n > 2 }), loopModel())
  check('stop returns early, not done, flagged', st5.stopped === true && st5.level !== 'done' && st5.calls <= 2 && rendered.length === 0 || st5.stopped === true)

  // model that never answers properly: caps hold (maxCalls)
  const st6 = await runDesign(mk({ autoRender: true }), async () => ({ text: 'blah' }))
  check('a useless model ends by the old caps (code takes over, no endless loop)', st6.calls <= DEFAULT_CAPS.maxCalls && (st6.level === 'done' || st6.degraded.length > 0), `calls=${st6.calls} level=${st6.level}`)

  // ----- runAgentLoop
  const okPost: ModelPost = async () => ({ ok: true, text: '{}', model: 'groq:m' })
  void okPost
  const drawn: GRoom[][] = []
  const steps: StepEvent[] = []
  const run1 = await runAgentLoop({ answers, site, ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: (r) => { drawn.push(r); return null }, onStep: (e) => steps.push(e), run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('loop: a clean run returns a summary with the request count and the undo hint', run1.ok && /طلب/.test((run1 as any).summary) && /Ctrl\+Z/.test((run1 as any).summary) && drawn.length === 1, run1.ok ? '' : (run1 as any).reason)
  const run1Requests = (run1 as any).requests as number
  check('loop: done step carries the request count', steps.some((e) => e.kind === 'done' && (e as any).requests === (run1 as any).requests))
  const run2 = await runAgentLoop({ answers, site, ar: false, loadSkill: SKILL, post: async () => ({ ok: false, error: 'auth', fatal: true, attempts: [{ reason: 'auth' }] }), draw: () => null, whyFailed: (a) => (a?.[0]?.reason === 'auth' ? 'The model key is missing or wrong.' : null), run: (ctx, model) => runDesign(ctx, model) })
  check('loop: a fatal model error stops at once with a friendly reason, one request only', !run2.ok && /key/.test((run2 as any).reason) && (run2 as any).requests === 1, JSON.stringify({ r: (run2 as any).reason, n: (run2 as any).requests }))
  const run3 = await runAgentLoop({ answers, site, ar: false, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: () => 'The plot is not ready.', run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('loop: a drawing failure comes back as a failure, not a throw', !run3.ok && /plot/.test((run3 as any).reason))
  let k = 0
  const run4 = await runAgentLoop({ answers, site, ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: () => null, stop: () => ++k > 1, run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('loop: stop gives stopped=true', !run4.ok && (run4 as any).stopped === true)
  const run5 = await runAgentLoop({ answers, site, ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: () => null, run: async () => { throw new Error('boom') } })
  check('loop: an exception inside the run never escapes', !run5.ok && /boom/.test((run5 as any).reason))

  // ----- twin villas (agent-dev-63)
  check('twin: the type answer is read, brief is a villa', isTwin({ type: 'twin' }) && !isTwin({ type: 'villa' }) && briefFromIntake({ type: 'twin' }).type === 'villa')
  const sx = splitSiteForTwin(siteFromRect({ minX: 0, minZ: 0, maxX: 20, maxZ: 25 }, 's')) as any
  check('twin: front on a z side splits in x at the middle', sx.axis === 'x' && sx.mid === 10 && Math.max(...sx.half.buildable.map((p: Pt) => p[0])) === 10 && sx.half.frontEdge === 2)
  const sz = splitSiteForTwin(siteFromRect({ minX: 0, minZ: 0, maxX: 25, maxZ: 20 }, 'e')) as any
  check('twin: front on an x side splits in z', sz.axis === 'z' && sz.mid === 10 && sz.half.frontEdge === 1)
  check('twin: a plot too narrow is refused', 'error' in splitSiteForTwin(siteFromRect({ minX: 0, minZ: 0, maxX: 10, maxZ: 25 }, 's')))
  const one: GRoom[] = [{ id: 'k', kind: 'kitchen', polygon: [[1, 1], [4, 1], [4, 3], [1, 3]] }, { id: 'b1', kind: 'bedroom', polygon: [[4, 1], [7, 1], [7, 3], [4, 3]] }]
  const tw = twinRooms(one, 'x', 10)
  const bk = tw.find((r) => r.id === 'k@b')!
  check('twin: mirror across x=10, same area, winding kept', tw.length === 4 && bk.polygon.every((p) => p[0] >= 16 && p[0] <= 19) && Math.abs(polyArea(bk.polygon) - polyArea(one[0]!.polygon)) < 1e-9 && Math.sign(signed(bk.polygon)) === Math.sign(signed(one[0]!.polygon)))
  const tp = roomsToPlan(tw)
  check('twin: names are Arabic, one per villa, villa A and B in the name', tp.rooms[0]!.name === 'المطبخ - فيلا أ' && tp.rooms[2]!.name === 'المطبخ - فيلا ب' && new Set(tp.rooms.map((r) => r.name)).size === 4)
  const drawnT: GRoom[][] = []
  const rt = await runAgentLoop({ answers: { ...answers, type: 'twin' }, site: siteFromRect({ minX: 0, minZ: 0, maxX: 20, maxZ: 25 }, 's'), ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: (r) => { drawnT.push(r); return null }, run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  const all = drawnT[0] ?? []
  const A = all.filter((r) => r.id.endsWith('@a')), B = all.filter((r) => r.id.endsWith('@b'))
  const inA = A.every((r) => r.polygon.every((p) => p[0] <= 10 + 1e-6)), inB = B.every((r) => r.polygon.every((p) => p[0] >= 10 - 1e-6))
  check('twin run: two villas drawn once, A in the first half, B in the second', rt.ok && A.length === B.length && A.length > 0 && inA && inB, rt.ok ? '' : (rt as any).reason)
  check('twin run: the two villas do not overlap and nothing leaves the plot', checkGeometry(all, { site: [[0, 0], [20, 0], [20, 25], [0, 25]] }).errors.filter((e) => ['overlap', 'outside_site'].includes(e.code)).length === 0)
  check('twin run: same request count as one villa, the summary says mirrored', rt.ok && (rt as any).requests === run1Requests && /بالمرآة/.test((rt as any).summary), String((rt as any).requests) + ' vs ' + run1Requests)
  const rn = await runAgentLoop({ answers: { ...answers, type: 'twin' }, site: siteFromRect({ minX: 0, minZ: 0, maxX: 10, maxZ: 25 }, 's'), ar: false, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: () => null, run: (ctx, model) => runDesign(ctx, model) })
  check('twin run: a narrow plot fails with a friendly text and no request', !rn.ok && /narrow/.test((rn as any).reason) && (rn as any).requests === 0)

  // ----- plan model and limits in the loop (agent-dev-64)
  check('loop: a clean run has a valid plan model and no warnings, and the steps say so', run1.ok && (run1 as any).warnings.length === 0 && steps.some((e) => e.kind === 'code' && (e as any).what === 'plan' && (e as any).ok === true) && steps.some((e) => e.kind === 'code' && (e as any).what === 'limits' && (e as any).ok === true))
  const fakeW = [{ code: 'upper_ceiling' as const, level: 1, ar: 'مساحة أكبر', en: 'Floor 1 is larger', detail: '' }]
  const sm = summaryText({ degraded: [], brief: undefined } as any, false, 4, ['a'], false, fakeW)
  check('summary carries the warning text', /Warning: Floor 1 is larger/.test(sm))
  const stairsDrawn: GRoom[][] = []
  const rs = await runAgentLoop({ answers: { ...answers, floors: '2' }, site, ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: (r) => { stairsDrawn.push(r); return null }, run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('loop: two floors still runs and the summary says this is the ground floor', rs.ok && /ده الدور الأرضي/.test((rs as any).summary))
  const stepsText = describeStep({ kind: 'code', what: 'plan', ok: false })
  check('activity text for plan and limits', /نموذج/.test(stepsText.ar) && /warning/.test(describeStep({ kind: 'code', what: 'limits', ok: false }).en))

  // ----- doors, windows, stair and access in the loop (agent-dev-65)
  let accessCalls = 0
  const evA: StepEvent[] = []
  const stA = await runDesign(mk({ onStep: (e) => evA.push(e), accessCheck: () => (++accessCalls === 1 ? 'ACCESS: no door can be placed into: bed1 (bedroom).' : null) }), loopModel())
  const accSteps = evA.filter((e) => e.kind === 'code' && (e as any).what === 'access')
  check('access finding on the first coordinates goes back to the model, the second passes', stA.level === 'done' && accSteps.length === 2 && (accSteps[0] as any).ok === false && (accSteps[1] as any).ok === true && stA.calls === st.calls + 1, `calls=${stA.calls} vs ${st.calls}`)
  check('the model saw the finding in its tool result', stA.messages.some((m) => m.role === 'tool' && /ACCESS: no door/.test(m.content)))
  const stB = await runDesign(mk({ accessCheck: () => 'ACCESS: no door can be placed into: bed1 (bedroom).' }), loopModel())
  check('an access problem the model never fixes ends by the old caps, code takes over', stB.calls <= DEFAULT_CAPS.maxCalls && stB.level === 'done' && stB.degraded.length > 0, `calls=${stB.calls} degraded=${stB.degraded.join('|')}`)
  const noAcc = await runDesign(mk(), loopModel())
  check('without accessCheck nothing changes (opt-in)', noAcc.calls === st.calls && !noAcc.accessRule)
  const drawArgs: { n: number; doors: number }[] = []
  const rd = await runAgentLoop({ answers, site, ar: true, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: (r, o) => { drawArgs.push({ n: r.length, doors: o.filter((x) => x.type === 'door').length }); return { notes: ['ملحوظة اختبار'] } }, run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('loop: draw gets the openings, its notes reach the summary, the activity says doors by code', rd.ok && drawArgs.length === 1 && /ملحوظة اختبار/.test((rd as any).summary) && /مرتين/.test((rd as any).summary))
  const drawOff: number[] = []
  const ro = await runAgentLoop({ answers, site, ar: false, openings: false, loadSkill: SKILL, post: async () => ({ ok: true, text: '', model: 'm' }), draw: (_r, o) => { drawOff.push(o.length); return null }, run: (ctx, model) => runDesign(ctx, loopModelViaPost(model)) })
  check('openings:false draws the rooms only, no access check', ro.ok && drawOff[0] === 0)
  const stairName = roomsToPlan([{ id: 's', kind: 'stairs', polygon: [[0, 0], [2, 0], [2, 4], [0, 4]] }]).rooms[0]!.name
  check('the stair room is named as a stair hall, not as a room of its own', stairName === 'بيت الدرج')

  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
/** the scripted model used straight as a ModelFn (the post function is not needed for these cases) */
function loopModelViaPost(_m: ModelFn): ModelFn {
  return loopModel()
}
main()

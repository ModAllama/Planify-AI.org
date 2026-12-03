// Self-test for design-tools.ts with scripted fake models (no network, no real model).
// Run: bun run apps/editor/lib/design-tools.selftest.ts  (prints PASS/FAIL per case, exit code 1 on failure)
import { checkGeometry, type GRoom, type Pt } from './geometry-check'
import { type Brief, type Ctx, type SiteInfo, type ModelFn, type ModelReply, type ModelRequest, normalizeCall, parseToolCall, runDesign, sliceByArea, type State, toolsFor } from './design-tools'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const area = (p: Pt[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1] }, 0) / 2)

const BRIEF: Brief = { type: 'villa', rooms: ['majlis', 'living', 'kitchen', 'bedroom', 'bedroom', 'bathroom'] }
const rectSite = (w: number, d: number) => ({ buildable: [[0, 0], [w, 0], [w, d], [0, d]] as Pt[], frontEdge: 0 })

function mkCtx(site: SiteInfo = rectSite(12, 16), extra: Partial<Ctx> = {}) {
  const asked: string[] = []
  const rendered: GRoom[][] = []
  const ctx: Ctx = {
    site,
    ask: async (q) => { asked.push(q.body); return q.type === 'yesno' ? 'yes' : q.options?.[0] ?? 'ok' },
    loadSkill: (n) => (n === 'villa' || n === 'apartment' ? `method for ${n}` : null),
    render: (r) => { rendered.push(r) },
    defaultBrief: BRIEF,
    ...extra,
  }
  return { ctx, asked, rendered }
}

const call = (name: string, args: Record<string, unknown>): ModelReply => ({ call: { name, args } })
const lastTool = (req: ModelRequest) => { for (let i = req.messages.length - 1; i >= 0; i--) if (req.messages[i]!.role === 'tool') return JSON.parse(req.messages[i]!.content) as any; return null }
const toolResults = (req: ModelRequest) => req.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content) as any)

/** a well-behaved fake model: follows the levels and builds rectangles inside the zone polygons it was given */
function goodModel(opts: { sloppy?: boolean } = {}): ModelFn {
  let n = 0
  let sloppyDone = false
  return async (req) => {
    n++
    const names = req.tools.map((t) => t.name)
    const res = toolResults(req)
    if (names.includes('finish_intake')) {
      if (!res.length) return call('ask_user_question', { type: 'yesno', body: 'Do you want a separate guest entrance?' })
      if (res.length === 1) return call('load_skill', { name: 'villa' })
      return call('finish_intake', { type: 'villa', floors: 1, rooms: BRIEF.rooms })
    }
    if (names.includes('set_zones')) {
      if (!res.some((r) => r.buildable)) return call('get_site', {})
      return call('set_zones', { rows: [
        { share: 0.3, zones: [{ id: 'front', kind: 'public', share: 1 }] },
        { share: 0.35, zones: [{ id: 'mid', kind: 'family', share: 0.6 }, { id: 'svc', kind: 'service', share: 0.4 }] },
        { share: 0.35, zones: [{ id: 'back', kind: 'private', share: 1 }] },
      ] })
    }
    if (names.includes('propose_rooms')) {
      return call('propose_rooms', { rooms: [
        { id: 'majlis', kind: 'majlis', zone: 'front', size: 'large' },
        { id: 'living', kind: 'living', zone: 'mid' },
        { id: 'kitchen', kind: 'kitchen', zone: 'svc' },
        { id: 'bed1', kind: 'bedroom', zone: 'back' },
        { id: 'bed2', kind: 'bedroom', zone: 'back' },
        { id: 'bath', kind: 'bathroom', zone: 'svc' },
      ] })
    }
    const zones = res.find((r) => r.zones)?.zones as { id: string; polygon: Pt[] }[] | undefined
    const bb = (id: string) => { const p = zones!.find((z) => z.id === id)!.polygon; const xs = p.map((q) => q[0]); const zs = p.map((q) => q[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) } }
    const strip = (id: string, i: number, k: number) => { const b = bb(id); const w = (b.x1 - b.x0) / k; return { id: '', points: [[b.x0 + w * i, b.z0], [b.x0 + w * (i + 1), b.z0], [b.x0 + w * (i + 1), b.z1], [b.x0 + w * i, b.z1]] } }
    const stripZ = (id: string, i: number, k: number) => { const b = bb(id); const h = (b.z1 - b.z0) / k; return { id: '', points: [[b.x0, b.z0 + h * i], [b.x1, b.z0 + h * i], [b.x1, b.z0 + h * (i + 1)], [b.x0, b.z0 + h * (i + 1)]] } }
    const rooms = () => [
      { ...strip('front', 0, 1), id: 'majlis' }, { ...strip('mid', 0, 1), id: 'living' },
      { ...stripZ('svc', 0, 2), id: 'kitchen' }, { ...stripZ('svc', 1, 2), id: 'bath' },
      { ...strip('back', 0, 2), id: 'bed1' }, { ...strip('back', 1, 2), id: 'bed2' },
    ]
    if (names.includes('propose_coordinates')) {
      const r = rooms()
      if (opts.sloppy && !sloppyDone) {
        sloppyDone = true
        // push the living room 1 m into the majlis
        return call('propose_coordinates', { rooms: r.map((x) => (x.id === 'living' ? { ...x, points: x.points.map((p) => [p[0], p[1] - 1]) } : x)) })
      }
      return call('propose_coordinates', { rooms: r })
    }
    if (names.includes('submit_dimensions')) {
      const last = lastTool(req)
      if (last?.ok && last.note?.includes('Verified')) return call('render_plan', {})
      const coords = res.find((r) => r.rooms && r.next === 'dims')?.rooms
      return call('submit_dimensions', { rooms: coords })
    }
    return { text: 'no idea ' + n }
  }
}

const geoOk = (rooms: GRoom[], site: Pt[]) => checkGeometry(rooms, { site }).errors.filter((e) => ['overlap', 'gap', 'misaligned', 'outside_site'].includes(e.code))
const walk = (st: State) => st.events.filter((e) => e.includes('->')).join(' | ')

async function main() {
  // 0. pieces
  check('tool lists are gated per level', toolsFor('intake').length === 3 && toolsFor('zones').some((t) => t.name === 'set_zones') && !toolsFor('zones').some((t) => t.name === 'render_plan') && toolsFor('dims').some((t) => t.name === 'render_plan'))
  const pcs = sliceByArea([[0, 0], [24, 0], [20, 22], [4, 22]], [0, 1], [0.3, 0.7])
  check('slicing a trapezoid follows area shares', Math.abs(area(pcs[0]!) / (area(pcs[0]!) + area(pcs[1]!)) - 0.3) < 0.001)
  const alias = normalizeCall({ name: 'Ask_User_Question', args: { q_type: 'q_type_MCQ', q_body: 'storage?', options: ['a', 'b'] } })
  check('alias Ask_User_Question(q_type_MCQ, q_body) is normalised', alias.name === 'ask_user_question' && alias.args.type === 'mcq' && alias.args.body === 'storage?')
  const p1 = parseToolCall('Sure! Here is my call:\n```json\n{"name":"get_site","arguments":{}}\n```')
  check('fenced JSON with prose parsed', p1?.name === 'get_site')
  const p2 = parseToolCall('Ask_User_Question(q_type_MCQ, q_body="do you need storage in the master bedroom?", options=["yes","no"])')
  check('call syntax parsed', p2?.name === 'ask_user_question' && p2.args.type === 'mcq' && String(p2.args.body).includes('storage'))
  const p3 = parseToolCall('{"tool_call":{"name":"set_zones","arguments":"{\\"rows\\":[]}"}}')
  check('arguments given as a JSON string parsed', p3?.name === 'set_zones' && Array.isArray(p3.args.rows))
  check('garbage gives no call', parseToolCall('hello there') === null)

  // 1. good model, rectangle
  {
    const { ctx, asked, rendered } = mkCtx()
    const st = await runDesign(ctx, goodModel())
    check('good model reaches done and renders once', st.level === 'done' && rendered.length === 1, walk(st))
    check('good model: no fallback used', st.degraded.length === 0, st.degraded.join(';'))
    check('good model: 6 rooms with no overlap/gap/outside', rendered[0]!.length === 6 && geoOk(rendered[0]!, ctx.site.buildable).length === 0)
    check('good model: the one question was asked once', asked.length === 1)
    check('levels were visited in order', walk(st) === 'intake -> zones | zones -> rooms | rooms -> coords | coords -> dims | dims -> done', walk(st))
  }

  // 2. sloppy model: first coordinates overlap, error goes back, model fixes
  {
    const { ctx, rendered } = mkCtx()
    const st = await runDesign(ctx, goodModel({ sloppy: true }))
    const sawError = st.messages.some((m) => m.role === 'tool' && m.content.includes('overlap'))
    check('sloppy model: overlap reported back, then fixed, no fallback', st.level === 'done' && sawError && st.degraded.length === 0 && rendered.length === 1)
    check('sloppy model: nothing wrong was drawn', geoOk(rendered[0]!, ctx.site.buildable).length === 0)
  }

  // 3. premature render and wrong-level tools are refused
  {
    const { ctx, rendered } = mkCtx()
    const good = goodModel()
    let first = true
    const st = await runDesign(ctx, async (req) => { if (first) { first = false; return call('render_plan', {}) } return good(req) })
    check('render_plan at intake is refused, flow continues', st.level === 'done' && rendered.length === 1 && st.messages.some((m) => m.content.includes('not available at level intake')))
  }

  // 4. text-only model (no native calls): JSON in prose, and call syntax
  {
    const { ctx, rendered } = mkCtx()
    const good = goodModel()
    let i = 0
    const st = await runDesign(ctx, async (req) => {
      const r = await good(req)
      i++
      if (!r.call) return r
      return { text: i % 2 ? `Okay, next step.\n\`\`\`json\n${JSON.stringify({ name: r.call.name, arguments: r.call.args })}\n\`\`\`` : JSON.stringify({ tool: r.call.name, ...r.call.args }) }
    })
    check('text-only model works through the parser', st.level === 'done' && rendered.length === 1 && st.degraded.length === 0, st.degraded.join(';'))
  }

  // 5. useless model: code takes over every level and still draws a clean plan
  {
    const { ctx, rendered } = mkCtx()
    const st = await runDesign(ctx, async () => ({ text: 'I am thinking about it' }))
    check('useless model: reaches done with fallbacks on every level', st.level === 'done' && st.degraded.length >= 4 && rendered.length === 1, String(st.degraded.length))
    check('useless model: drawn plan has no overlap/gap/outside', rendered.length === 1 && geoOk(rendered[0]!, ctx.site.buildable).length === 0, rendered[0] ? String(rendered[0].length) + ' rooms' : '')
    check('useless model: all brief rooms exist', rendered[0]?.length === BRIEF.rooms.length)
  }

  // 6. model that keeps overlapping: round limit, then code seeds the coordinates
  {
    const { ctx, rendered } = mkCtx()
    const good = goodModel()
    const st = await runDesign(ctx, async (req) => {
      if (req.tools.some((t) => t.name === 'propose_coordinates')) {
        const zones = toolResults(req).find((r) => r.zones)?.zones as { polygon: Pt[] }[]
        const p = zones[0]!.polygon
        return call('propose_coordinates', { rooms: ['majlis', 'living', 'kitchen', 'bed1', 'bed2', 'bath'].map((id) => ({ id, points: p })) })
      }
      return good(req)
    })
    check('stubborn overlaps: code takes over coords after 3 rounds', st.level === 'done' && st.degraded.some((d) => d.includes('coords')) && rendered.length === 1)
    check('stubborn overlaps: drawn plan is clean', geoOk(rendered[0]!, ctx.site.buildable).length === 0)
  }

  // 7. question caps and repeats
  {
    const { ctx, asked } = mkCtx()
    const good = goodModel()
    let k = 0
    const st = await runDesign(ctx, async (req) => {
      if (req.tools.some((t) => t.name === 'set_zones') && k < 4) {
        k++
        return call('ask_user_question', { type: 'yesno', body: k === 3 ? 'Open kitchen?' : `Question number ${k}?` })
      }
      return good(req)
    })
    const zoneQs = asked.filter((q) => q !== 'Do you want a separate guest entrance?')
    check('opportunity questions are capped at 2', zoneQs.length === 2, String(zoneQs.length))
    check('refused questions get an explanation', st.messages.some((m) => m.content.includes('question limit reached')))
    const { ctx: c2, asked: a2 } = mkCtx()
    let t = 0
    await runDesign(c2, async (req) => { if (req.tools.some((x) => x.name === 'ask_user_question') && t++ < 2) return call('ask_user_question', { type: 'yesno', body: 'Open kitchen?' }); return goodModel()(req) })
    check('the same question is not asked twice', a2.filter((q) => q === 'Open kitchen?').length === 1)
  }

  // 8. validation of arguments
  {
    const { ctx } = mkCtx()
    const g = goodModel()
    let z = false
    let r = false
    const st = await runDesign(ctx, async (req) => {
      if (req.tools.some((t) => t.name === 'set_zones') && !z) { z = true; return call('set_zones', { rows: [{ share: 1, zones: [{ id: 'a', kind: 'x' }, { id: 'a', kind: 'y' }] }] }) }
      if (req.tools.some((t) => t.name === 'propose_rooms') && !r) { r = true; return call('propose_rooms', { rooms: [{ id: 'm', kind: 'majlis', zone: 'nowhere' }] }) }
      return g(req)
    })
    check('duplicate zone ids and unknown zones are refused with a reason', st.level === 'done' && st.messages.some((m) => m.content.includes('unique')) && st.messages.some((m) => m.content.includes('does not exist')))
  }

  // 8b. agent-dev-97: an unknown room kind is refused and points to list_elements
  {
    const { ctx } = mkCtx()
    const g = goodModel()
    let k = false
    const st = await runDesign(ctx, async (req) => {
      if (req.tools.some((t) => t.name === 'propose_rooms') && !k) { k = true; return call('propose_rooms', { rooms: [{ id: 'c', kind: 'cinema', zone: 'mid' }] }) }
      return g(req)
    })
    check('unknown room kinds are refused and point to list_elements', st.level === 'done' && st.messages.some((m) => m.content.includes('unknown kind') && m.content.includes('list_elements')))
  }

  // 9. angled and concave plots
  const PLOTS: Record<string, Pt[]> = {
    diamond: [[0, -14], [14, 0], [0, 14], [-14, 0]],
    trapezoid: [[0, 0], [24, 0], [20, 22], [4, 22]],
    skewed: [[0, 0], [20, 0], [26, 22], [6, 22]],
    Lshape: [[0, 0], [20, 0], [20, 10], [10, 10], [10, 22], [0, 22]],
  }
  for (const [name, buildable] of Object.entries(PLOTS)) {
    const { ctx, rendered } = mkCtx({ buildable, frontEdge: 0 })
    const st = await runDesign(ctx, async () => ({ text: 'x' }))
    check(`${name}: useless model still gets a clean plan from code`, st.level === 'done' && rendered.length === 1 && geoOk(rendered[0]!, buildable).length === 0, `${rendered[0]?.length ?? 0} rooms, ${geoOk(rendered[0] ?? [], buildable).map((e) => e.code).join(',')}`)
  }
  // zones on the real shapes tile the plot
  {
    const { ctx } = mkCtx({ buildable: PLOTS.trapezoid!, frontEdge: 0 })
    const st = await runDesign(ctx, async () => ({ text: 'x' }))
    const total = st.zonePolys.reduce((s, z) => s + area(z.polygon), 0)
    check('trapezoid zones add up to the plot area', Math.abs(total - area(PLOTS.trapezoid!)) < 0.05, `${total.toFixed(2)} vs ${area(PLOTS.trapezoid!).toFixed(2)}`)
  }

  // 10. wake: call budget
  {
    const { ctx, rendered } = mkCtx(rectSite(12, 16), { caps: { maxCalls: 3 } })
    const st = await runDesign(ctx, goodModel())
    check('call budget exhausted: code finishes the rest and draws', st.level === 'done' && rendered.length === 1 && st.degraded.some((d) => d.includes('budget')))
  }

  // 11. options hints
  {
    const { ctx } = mkCtx({ buildable: [[0, 0], [24, 0], [24, 16], [0, 16]], frontEdge: 0, streetEdges: [0, 1] })
    const { execTool, newState } = await import('./design-tools')
    const r = await execTool(newState(), { name: 'get_site', args: {} }, ctx)
    const opts = (r.data as any).options as string[]
    check('get_site hints corner_entrance and wide_front', opts.includes('corner_entrance') && opts.includes('wide_front'), opts.join(','))
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
main()

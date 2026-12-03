// The new design loop, glued to the chat (agent-dev-62). Pure code: no React, no scene store, no network of its own
// (the model call and the drawing are injected), so it runs in plain node for the self-test.
//   brief      the intake card's answers become the brief by code (no model request)
//   model      one request = one tool call, sent to /api/agent/model, which keeps the provider key on the server
//   drawing    the verified rooms become a plan with Arabic room names
import { healOverlaps } from './agent-plan'
import type { StepEvent } from './design-activity'
import type { Brief, Ctx, ModelFn, ModelReply, ModelRequest, Msg, SiteInfo, State, ToolSpec } from './design-tools'
import { checkLimits, limitsFromEnv, type LimitWarning, type Limits } from './design-limits'
import type { GRoom, Pt } from './geometry-check'
import { hallOff, layoutOff, layoutReport } from './design-layout'
import { accessReport, planOpenings, type PlacedOpening } from './design-access'
import { modelFromRooms } from './plan-model'

/* ---------------------------------- brief from the intake answers --------------------------------- */

export type IntakeLike = Record<string, string | undefined>

/**
 * The intake card's answers as a Brief. For two or more floors this designs the GROUND floor: reception, kitchen, stairs
 * and service rooms. The bedrooms belong to the upper floor, which this patch does not design yet (the notes say so).
 */
/** NEXT_PUBLIC_PLANIFY_FLOORS=0 goes back to the ground floor only (agent-dev-70) */
export const floorsEnabled = (): boolean => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NEXT_PUBLIC_PLANIFY_FLOORS !== '0'

export function briefFromIntake(a: IntakeLike, extraNotes = '', floor = 1): Brief {
  const get = (id: string, def: string) => a[id] ?? def
  const type = get('type', 'villa') === 'apartment' ? 'apartment' : 'villa' // 'twin' is a villa designed once (see twinRooms)
  const floorsAsked = Math.min(3, Math.max(1, Number.parseInt(get('floors', '1'), 10) || 1))
  const floors = floorsAsked === 3 ? 2 : floorsAsked
  const beds = Math.min(8, Math.max(1, Number.parseInt(get('bedrooms', '3'), 10) || 3))
  const baths = Math.min(8, Math.max(1, Number.parseInt(get('bathrooms', '3'), 10) || 3))
  const yes = (id: string, def: string) => get(id, def) === 'yes'
  // agent-dev-89: the default upper-floor program, shared by both briefs and the allocate_floors step.
  // Saudi custom default (NOT a code rule): bedrooms and the maid room (and a laundry, if one was asked for)
  // go upstairs, with a small bathroom beside the maid room; reception and service rooms stay on the ground floor.
  const upperDefault = [...Array.from({ length: beds }, () => 'bedroom'), ...Array.from({ length: Math.max(1, baths - 1) }, () => 'bathroom'), 'hall']
  if (floors >= 2 && yes('maid', 'no')) upperDefault.push('maid_room')
  if (floors >= 2 && yes('laundry', 'no')) upperDefault.push('laundry')
  if (floor >= 2 && floors >= 2) {
    // an upper floor: bedrooms, the rest of the bathrooms, a landing hall and the stair hall (fixed by code)
    const upper = [...upperDefault, 'stairs']
    const n = ['Design the FIRST FLOOR (upper). The ground floor is already drawn. The stair hall is fixed where the ground floor has it. Keep inside the ground-floor outline.']
    if (upperDefault.includes('maid_room')) n.push('Put a small bathroom next to the maid room (Saudi custom, a default not a code rule).')
    if (extraNotes.trim()) n.push(extraNotes.trim().slice(0, 400))
    return { type, floors, rooms: upper, notes: n.join(' ') }
  }
  const times = (kind: string, n: number) => Array.from({ length: n }, () => kind)
  const rooms: string[] = []
  const notes: string[] = []
  if (yes('majlis', 'yes')) rooms.push('majlis', 'guest_toilet')
  rooms.push('living')
  // a hall joins the front rooms and the family rooms, so no room is only reachable through another (flag NEXT_PUBLIC_PLANIFY_HALL=0 removes it)
  if (type === 'villa' && !hallOff()) rooms.push('hall')
  if (type === 'villa') rooms.push('dining')
  rooms.push('kitchen')
  if (floors >= 2) {
    rooms.push('stairs')
    // a bathroom for the ground floor only; the rest go upstairs with the bedrooms
    rooms.push('bathroom')
    const upstairs = upperDefault.filter((k) => k !== 'hall')
    notes.push(`Design the GROUND floor only. The upper floor (${beds} bedrooms, ${Math.max(0, baths - 1)} more bathrooms${upstairs.includes('maid_room') ? ', the maid room' : ''}) is not designed yet: leave the stairs where they can continue upward.`)
  } else {
    rooms.push(...times('bedroom', beds), ...times('bathroom', baths))
    if (yes('maid', 'no')) rooms.push('maid_room')
    if (yes('laundry', 'no')) rooms.push('laundry')
  }
  if (yes('driver', 'no')) rooms.push('driver_room')
  if (extraNotes.trim()) notes.push(extraNotes.trim().slice(0, 400))
  if (floorsAsked === 3) notes.push('The user asked for 3 floors; only the ground floor is designed now.')
  return { type, floors, rooms, ...(floors >= 2 ? { upperRooms: [...upperDefault, 'stairs'] } : {}), ...(notes.length ? { notes: notes.join(' ') } : {}) }
}

/* ---------------------------------- site and drawing --------------------------------- */

export type Side = 'n' | 's' | 'e' | 'w'
/** A rectangle ring (corners in order) with the entrance side as the front edge. Edge 0 is z = min, 1 is x = max, 2 is z = max, 3 is x = min. */
export function siteFromRect(r: { minX: number; minZ: number; maxX: number; maxZ: number }, front: Side | null): SiteInfo {
  const buildable: Pt[] = [
    [r.minX, r.minZ],
    [r.maxX, r.minZ],
    [r.maxX, r.maxZ],
    [r.minX, r.maxZ],
  ]
  const frontEdge = front === 'n' ? 0 : front === 'e' ? 1 : front === 'w' ? 3 : 2
  return { buildable, frontEdge }
}

/* ---------------------------------- twin villas (agent-dev-63) --------------------------------- */

export const isTwin = (a: IntakeLike): boolean => a.type === 'twin'
/** sanity limit, not a code value: a half plot narrower than this cannot hold a villa */
export const TWIN_MIN_HALF = 6

export type TwinSplit = { half: SiteInfo; axis: 'x' | 'z'; mid: number }
/** Splits a rectangular plot in two along the line that runs from the front to the back. The first half is designed, the second is its mirror. */
export function splitSiteForTwin(site: SiteInfo): TwinSplit | { error: string } {
  const xs = site.buildable.map((p) => p[0])
  const zs = site.buildable.map((p) => p[1])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs)
  // front on a z side (edge 0 or 2): the party wall runs along z, so the plot is split in x. Front on an x side: split in z.
  const axis: 'x' | 'z' = site.frontEdge % 2 === 0 ? 'x' : 'z'
  const len = axis === 'x' ? maxX - minX : maxZ - minZ
  if (len / 2 < TWIN_MIN_HALF) return { error: 'narrow' }
  const mid = axis === 'x' ? (minX + maxX) / 2 : (minZ + maxZ) / 2
  const half = axis === 'x' ? { minX, maxX: mid, minZ, maxZ } : { minX, maxX, minZ, maxZ: mid }
  const h = siteFromRect(half, null)
  return { half: { ...h, frontEdge: site.frontEdge }, axis, mid }
}

/** The designed villa as villa A and its mirror as villa B (ids get @a and @b). The vertex order is reversed so the polygons keep their winding. */
export function twinRooms(rooms: GRoom[], axis: 'x' | 'z', mid: number): GRoom[] {
  const flip = (p: Pt): Pt => (axis === 'x' ? [2 * mid - p[0], p[1]] : [p[0], 2 * mid - p[1]])
  const a = rooms.map((r) => ({ ...r, id: `${r.id}@a` }))
  const b = rooms.map((r) => ({ ...r, id: `${r.id}@b`, polygon: r.polygon.map(flip).reverse() }))
  return [...a, ...b]
}

const KIND_AR: Record<string, string> = {
  majlis: 'المجلس',
  guest_entrance: 'مدخل الضيوف',
  guest_toilet: 'دورة مياه الضيوف',
  dining: 'غرفة الطعام',
  living: 'غرفة المعيشة',
  family_living: 'صالة العائلة',
  kitchen: 'المطبخ',
  prep_kitchen: 'مطبخ تحضير',
  stairs: 'بيت الدرج',
  bedroom: 'غرفة نوم',
  master_bedroom: 'غرفة النوم الرئيسية',
  bathroom: 'حمام',
  dressing: 'غرفة ملابس',
  maid_room: 'غرفة الخادمة',
  driver_room: 'غرفة السائق',
  laundry: 'غرفة الغسيل',
  store: 'مخزن',
  hall: 'ردهة',
  corridor: 'ممر',
  entrance: 'المدخل',
  office: 'مكتب',
  balcony: 'شرفة',
  garage: 'مرآب',
}

export const roomNameAr = (kind: string | undefined, id: string): string => {
  const k = (kind ?? id).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return KIND_AR[k] ?? (kind ?? id).replace(/_/g, ' ')
}

export type PlanOut = { rooms: { name: string; polygon: number[][] }[]; level: 'ground' | 'upper' }
/** The verified rooms as a plan: Arabic names, digits after the name when a kind repeats (Western digits). */
export function roomsToPlan(rooms: GRoom[], level: 'ground' | 'upper' = 'ground'): PlanOut {
  // twin villas: ids end with @a or @b; each villa is numbered on its own and named after it
  const grp = (r: GRoom) => (r.id.endsWith('@a') ? 'a' : r.id.endsWith('@b') ? 'b' : '')
  const total: Record<string, number> = {}
  for (const r of rooms) {
    const k = `${grp(r)}|${roomNameAr(r.kind, r.id.replace(/@[ab]$/, ''))}`
    total[k] = (total[k] ?? 0) + 1
  }
  const seen: Record<string, number> = {}
  return {
    level,
    rooms: rooms.map((r) => {
      const g = grp(r)
      const base = roomNameAr(r.kind, r.id.replace(/@[ab]$/, ''))
      const k = `${g}|${base}`
      seen[k] = (seen[k] ?? 0) + 1
      const num = (total[k] ?? 1) > 1 ? `${base} ${seen[k]}` : base
      return { name: g ? `${num} - ${g === 'a' ? VILLA_A : VILLA_B}` : num, polygon: r.polygon.map((p) => [p[0], p[1]]) }
    }),
  }
}
const VILLA_A = '\u0641\u064a\u0644\u0627 \u0623'
const VILLA_B = '\u0641\u064a\u0644\u0627 \u0628'

/* ---------------------------------- the model request --------------------------------- */

export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string }
export type ModelPostResult = { ok: true; text: string; model: string } | { ok: false; error: string; fatal?: boolean; attempts?: { reason?: string }[] }
export type ModelPost = (body: { model?: string; messages: ChatMsg[] }) => Promise<ModelPostResult>

const toolsText = (tools: ToolSpec[]): string =>
  tools.map((t) => `- ${t.name}: ${t.description} Arguments (JSON schema): ${JSON.stringify(t.parameters)}`).join('\n')

/** The request as plain chat messages: free models handle a tool call written as JSON better than native tool calling. */
export function buildMessages(req: ModelRequest): ChatMsg[] {
  const system = `${req.system}\n\nTOOLS YOU MAY CALL NOW:\n${toolsText(req.tools)}\n\nREPLY FORMAT: one JSON object and nothing else: {"name":"<tool name>","args":{...}}. Never write code fences or comments.`
  const out: ChatMsg[] = [{ role: 'system', content: system }]
  for (const m of req.messages as Msg[]) {
    if (m.role === 'tool') out.push({ role: 'user', content: `TOOL RESULT: ${m.content}` })
    else if (m.role === 'system') out.push({ role: 'user', content: m.content })
    else out.push({ role: m.role, content: m.content })
  }
  if (out[out.length - 1]?.role !== 'user') out.push({ role: 'user', content: 'Reply with the next tool call.' })
  return out
}

/** The ModelFn for runDesign. A hard failure (wrong key, unknown model) is reported once through onFatal and stops the run. */
export function makeModelFn(post: ModelPost, opts: { model?: string; onFatal?: (reason: string, attempts?: { reason?: string }[]) => void; onFail?: (error: string, attempts?: { reason?: string }[]) => void } = {}): ModelFn {
  return async (req: ModelRequest): Promise<ModelReply> => {
    const res = await post({ ...(opts.model ? { model: opts.model } : {}), messages: buildMessages(req) })
    if (res.ok) return { text: res.text }
    opts.onFail?.(res.error, res.attempts)
    if (res.fatal) opts.onFatal?.(res.error, res.attempts)
    throw new Error(res.error)
  }
}

/** Checks the body of POST /api/agent/model. Small and strict: the route never forwards anything else. */
export function parseModelBody(body: unknown): { ok: true; model?: string; messages: ChatMsg[] } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'invalid_request' }
  const b = body as { model?: unknown; messages?: unknown }
  if (!Array.isArray(b.messages) || b.messages.length === 0 || b.messages.length > 120) return { ok: false, error: 'invalid_messages' }
  const messages: ChatMsg[] = []
  let chars = 0
  for (const m of b.messages as unknown[]) {
    const r = m as { role?: unknown; content?: unknown }
    if ((r.role !== 'system' && r.role !== 'user' && r.role !== 'assistant') || typeof r.content !== 'string' || r.content.length === 0) return { ok: false, error: 'invalid_messages' }
    chars += r.content.length
    messages.push({ role: r.role, content: r.content })
  }
  if (chars > 200_000) return { ok: false, error: 'too_long' }
  return { ok: true, ...(typeof b.model === 'string' ? { model: b.model } : {}), messages }
}

/* ---------------------------------- the run --------------------------------- */

export type LoopOutcome =
  | { ok: true; summary: string; rooms: number; requests: number; degraded: string[]; warnings: LimitWarning[]; state: State }
  | { ok: false; reason: string; stopped: boolean; requests: number; state: State | null }

/** null = drawn; a string = the scene refused it; an object = drawn, with notes for the summary */
export type DrawResult = string | null | { notes: string[] }

export type LoopOptions = {
  answers: IntakeLike
  /** agent-dev-89: the upper-floor room list the model chose with allocate_floors on the ground run (overrides the default split) */
  upperRooms?: string[]
  notes?: string
  site: SiteInfo
  ar: boolean
  loadSkill: (name: string) => string | null
  post: ModelPost
  model?: string
  /** draws the rooms; returns an error text when the scene refused them */
  draw: (rooms: GRoom[], openings: PlacedOpening[], where?: { upper: boolean }) => DrawResult | Promise<DrawResult>
  /** agent-dev-70: design an upper floor. site is the ground-floor outline (for a twin, of one villa), stairs the ground-floor stair hall. */
  upper?: { site: SiteInfo; stairs?: GRoom }
  /** off: no doors, windows or access check (the plan is drawn as in patch 64) */
  openings?: boolean
  onStep?: (e: StepEvent) => void
  stop?: () => boolean
  /** friendly reason for a failed model call, from the attempt list (model-error-text.ts) */
  whyFailed?: (attempts: { reason?: string }[] | undefined) => string | null
  run: (ctx: Ctx, model: ModelFn) => Promise<State>
  dimsByCodeWhenClean?: boolean
  /** soft limits; the default reads NEXT_PUBLIC_PLANIFY_LIMITS */
  limits?: Limits
}

/** rooms that got no door, as a note for the summary (named after the drawn names) */
function accessNotes(a: { unreachable: { id: string; kind: string }[]; notes: string[] }, rooms: GRoom[], ar: boolean): string[] {
  if (a.unreachable.length === 0 && a.notes.length === 0) return []
  const names = roomsToPlan(rooms).rooms
  const label = (id: string) => names[rooms.findIndex((r) => r.id === id)]?.name ?? id
  const out: string[] = []
  if (a.unreachable.length) out.push(ar ? `تنبيه: الغرف دي ملهاش باب: ${a.unreachable.map((u) => label(u.id)).join('، ')}. عدّل التصميم أو أضف الباب يدويًا.` : `Warning: no door could be placed into: ${a.unreachable.map((u) => label(u.id)).join(', ')}. Adjust the design or add the door by hand.`)
  if (a.notes.length) out.push(ar ? 'تنبيه: ما فيش غرفة بتلمس جهة الشارع بحائط يكفي لباب الدخول.' : 'Warning: no room touches the street side with a wall long enough for the entrance door.')
  return out
}

export function summaryText(st: State, ar: boolean, requests: number, names: string[], twin = false, warnings: LimitWarning[] = [], notes: string[] = []): string {
  const list = names.join(ar ? '، ' : ', ')
  const lines: string[] = []
  lines.push(ar ? `تم رسم التصميم: ${names.length} غرفة في ${requests} طلب للموديل.` : `The design is drawn: ${names.length} rooms in ${requests} model request${requests === 1 ? '' : 's'}.`)
  if (list) lines.push(list)
  if (twin) lines.push(ar ? 'صُممت فيلا واحدة في نصف الأرض والكود عمل الثانية بالمرآة، فالفيلتان متطابقتان.' : 'One villa was designed in half of the plot and code mirrored it, so the two villas are identical.')
  if (st.degraded.length) {
    lines.push(ar ? `ملحوظة: الكود أكمل ${st.degraded.length} مرحلة بنفسه لأن ردود الموديل ما نفعتش، فراجع التصميم.` : `Note: code finished ${st.degraded.length} stage(s) itself because the model's answers were not usable. Please review the plan.`)
  }
  if (st.brief?.notes && /GROUND floor only/.test(st.brief.notes)) {
    lines.push(floorsEnabled() ? (ar ? 'ده الدور الأرضي. هسألك قبل ما أنتقل للدور الأول (غرف النوم).' : 'This is the ground floor. I will ask you before moving to the first floor (bedrooms).') : ar ? 'ده الدور الأرضي فقط. الدور الأول (غرف النوم) لسه ما اتصممش.' : 'This is the ground floor only. The upper floor (bedrooms) is not designed yet.')
  }
  for (const n of notes) lines.push(n)
  for (const w of warnings) lines.push((ar ? 'تنبيه: ' : 'Warning: ') + (ar ? w.ar : w.en))
  lines.push(ar ? 'للتراجع استخدم تراجع (Ctrl+Z)، وقد تحتاجه مرتين.' : 'To undo, use Undo (Ctrl+Z), maybe twice.')
  return lines.join('\n')
}

/** Runs one design. Never throws: a failure comes back as { ok: false, reason }. */
export async function runAgentLoop(o: LoopOptions): Promise<LoopOutcome> {
  const twin = isTwin(o.answers)
  let fullSite = o.site
  let split: TwinSplit | null = null
  if (twin) {
    const sp = splitSiteForTwin(o.site)
    if ('error' in sp) {
      const text = o.ar ? 'الأرض ضيقة على فيلتين متماثلتين. اختر فيلا واحدة أو أرضًا أعرض.' : 'The plot is too narrow for two mirrored villas. Pick a single villa or a wider plot.'
      o.onStep?.({ kind: 'error', text })
      return { ok: false, reason: text, stopped: false, requests: 0, state: null }
    }
    split = sp
    fullSite = sp.half
  }
  if (o.upper) fullSite = o.upper.site
  const upper = !!o.upper
  let replies = 0
  let fatal: string | null = null
  let lastFail: { error: string; attempts?: { reason?: string }[] } | null = null
  let drawError: string | null = null
  let drawn: GRoom[] | null = null
  let placed: PlacedOpening[] = []
  let access: { unreachable: { id: string; kind: string }[]; notes: string[] } = { unreachable: [], notes: [] }
  let drawNotes: string[] = []
  const withOpenings = o.openings !== false
  const step = (e: StepEvent) => o.onStep?.(e)
  const rawModel = makeModelFn(o.post, {
    ...(o.model ? { model: o.model } : {}),
    onFail: (error, attempts) => {
      lastFail = { error, ...(attempts ? { attempts } : {}) }
    },
    onFatal: (error, attempts) => {
      fatal = (o.whyFailed?.(attempts) ?? error) || error
    },
  })
  const model: ModelFn = async (req) => {
    const r = await rawModel(req)
    replies++
    return r
  }
  // the layout finding is sent to the model once per run (one extra round at most); a plan that still has it after that goes on
  let layoutSent = false
  const accessAndLayout = (rs: GRoom[]): string | null => {
    const a = accessReport(rs, fullSite, { upper })
    if (a || layoutSent || layoutOff()) return a
    const l = layoutReport(rs, fullSite.buildable)
    if (l) layoutSent = true
    return l
  }
  const ctx: Ctx = {
    site: fullSite,
    ask: async () => '',
    loadSkill: o.loadSkill,
    render: async (rooms) => {
      let all = split ? twinRooms(rooms, split.axis, split.mid) : rooms
      const plan = withOpenings ? planOpenings(all, o.site, { upper }) : { openings: [], unreachable: [], entrances: [], notes: [] }
      let res = await o.draw(all, plan.openings, { upper })
      // agent-dev-82: a fit that fails on rounding slivers is healed once, then drawn again, instead of ending the run with an empty plot
      if (typeof res === 'string') {
        const healed = healOverlaps(all)
        const again = await o.draw(healed, plan.openings, { upper })
        if (typeof again !== 'string') {
          res = again
          all = healed
        }
      }
      if (typeof res === 'string') drawError = res
      else {
        drawn = all
        placed = plan.openings
        access = { unreachable: plan.unreachable, notes: plan.notes }
        if (res && 'notes' in res) drawNotes = res.notes
        if (withOpenings) o.onStep?.({ kind: 'code', what: 'openings', ok: true, note: `${plan.openings.filter((x) => x.type === 'door').length} doors, ${plan.openings.filter((x) => x.type === 'window').length} windows` })
      }
    },
    brief: (() => {
      const b = briefFromIntake(o.answers, o.notes ?? '', upper ? 2 : 1)
      // agent-dev-89: the ground run's allocate_floors decision wins over the default split
      if (upper && o.upperRooms?.length) b.rooms = [...o.upperRooms]
      return b
    })(),
    ...(o.upper?.stairs ? { fixedStairs: o.upper.stairs } : {}),
    onStep: step,
    stop: () => !!fatal || !!o.stop?.(),
    autoRender: true,
    ...(o.dimsByCodeWhenClean ? { dimsByCodeWhenClean: true } : {}),
    ...(withOpenings ? { accessCheck: accessAndLayout } : {}),
  }
  return finish(o, ctx, model, twin, () => ({ replies, fatal, lastFail, drawError, drawn, placed, access, drawNotes }))
}

type Probe = () => { replies: number; placed: PlacedOpening[]; access: { unreachable: { id: string; kind: string }[]; notes: string[] }; drawNotes: string[]; fatal: string | null; lastFail: { error: string; attempts?: { reason?: string }[] } | null; drawError: string | null; drawn: GRoom[] | null }

async function finish(o: LoopOptions, ctx: Ctx, model: ModelFn, twin: boolean, probe: Probe): Promise<LoopOutcome> {
  let state: State | null = null
  try {
    state = await o.run(ctx, model)
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e)
    o.onStep?.({ kind: 'error', text })
    return { ok: false, reason: text, stopped: false, requests: state ? (state as State).calls : 0, state }
  }
  const p = probe()
  const requests = state.calls
  if (p.fatal) {
    o.onStep?.({ kind: 'error', text: p.fatal })
    return { ok: false, reason: p.fatal, stopped: false, requests, state }
  }
  if (state.stopped) return { ok: false, reason: o.ar ? 'تم الإيقاف.' : 'Stopped.', stopped: true, requests, state }
  if (p.drawError) {
    o.onStep?.({ kind: 'error', text: p.drawError })
    return { ok: false, reason: p.drawError, stopped: false, requests, state }
  }
  if (!p.drawn) {
    const why = p.lastFail ? (o.whyFailed?.(p.lastFail.attempts) ?? p.lastFail.error) : 'The design did not finish.'
    o.onStep?.({ kind: 'error', text: why })
    return { ok: false, reason: why, stopped: false, requests, state }
  }
  const names = roomsToPlan(p.drawn).rooms.map((r) => r.name)
  // agent-dev-76: not one model reply in the whole run = the drawing came only from the code fallback. Say so, do not present it as a design.
  const noModel = p.replies === 0 && requests > 0
  const noModelText = o.ar
    ? 'لم يرد أي موديل. هذا رسم احتياطي بالكود فقط وليس تصميما من سند. راجع مفاتيح الموديلات وأسماءها في الإعدادات.'
    : 'No model replied. This is a code-only fallback drawing, not a Sanad design. Check the model keys and model names in settings.'
  if (noModel) {
    console.warn('[sanad] no model reply in this run:', JSON.stringify(p.lastFail ?? {}))
    o.onStep?.({ kind: 'error', text: noModelText })
  }
  // The plan model: checked by code before the summary. A problem here never undoes the drawing, it is reported.
  let warnings: LimitWarning[] = []
  const pm = modelFromRooms(p.drawn, twin, p.placed)
  if ('error' in pm) {
    const e = pm.error
    console.warn('[sanad] plan model problem:', !e.ok ? JSON.stringify(e.issues) : '')
    o.onStep?.({ kind: 'code', what: 'plan', ok: false, note: !e.ok ? e.en : '' })
  } else {
    o.onStep?.({ kind: 'code', what: 'plan', ok: true })
    warnings = checkLimits(pm, o.limits ?? limitsFromEnv())
    o.onStep?.({ kind: 'code', what: 'limits', ok: warnings.length === 0, ...(warnings.length ? { note: warnings.map((w) => w.en).join(' ') } : {}) })
  }
  o.onStep?.({ kind: 'done', requests, ...(state.degraded.length ? { note: state.degraded.join('; ') } : {}) })
  if (noModel) state.degraded.push('no model reply')
  return { ok: true, summary: (noModel ? `${noModelText}\n\n` : '') + summaryText(state, o.ar, requests, names, twin, warnings, [...p.drawNotes, ...accessNotes(p.access, p.drawn, o.ar)]), warnings, rooms: names.length, requests, degraded: state.degraded, state }
}

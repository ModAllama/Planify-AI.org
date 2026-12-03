// Planify design agent: tool layer + level-gated state machine (no UI, no network, no model SDK).
// The model works coarse to fine: intake -> zones -> rooms -> coordinates -> dimensions -> render.
// Code owns the order: at each level the model only sees the tools that make sense there.
// The model proposes, code checks (geometry-check.ts) and may snap tiny errors, the model rewrites, we check again.
// Free models are weak at tool calling, so every step has lenient parsing, a strike limit and a code fallback.

import { isRect } from './design-layout'
import { listReferences, loadReference, referencesEnabled } from './design-references'
import type { StepEvent } from './design-activity'
import { area, bbox, checkGeometry, type GeoError, minAngleFromEnv, geometryReport, type GRoom, intersectionArea, type Pt, repairGeometry, signedArea } from './geometry-check'

export type Level = 'intake' | 'zones' | 'rooms' | 'coords' | 'dims' | 'done'
export const LEVELS: Level[] = ['intake', 'zones', 'rooms', 'coords', 'dims', 'done']

export type Brief = { type: 'villa' | 'apartment'; floors?: number; rooms: string[]; notes?: string }
export type SiteInfo = { buildable: Pt[]; frontEdge: number; streetEdges?: number[] }
export type ZoneDef = { id: string; kind: string; share: number }
export type ZoneRow = { share: number; zones: ZoneDef[] }
export type ZonePoly = { id: string; kind: string; row: number; polygon: Pt[] }
export type RoomDef = { id: string; kind: string; zone: string; size?: number | 'small' | 'medium' | 'large' }
export type Question = { type: 'mcq' | 'yesno' | 'text'; body: string; options?: string[] }

export type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> }
export type ToolCall = { name: string; args: Record<string, unknown> }
export type ModelRequest = { level: Level; system: string; messages: Msg[]; tools: ToolSpec[] }
export type ModelReply = { call?: ToolCall; text?: string }
export type ModelFn = (req: ModelRequest) => Promise<ModelReply>

export type Caps = {
  /** questions the model may ask during intake */
  intakeQuestions: number
  /** extra "real option" questions at zones and rooms level (corner entrance, open kitchen...) */
  opportunityQuestions: number
  /** failed submissions per level before code takes over that level */
  roundsPerLevel: number
  /** malformed or not allowed calls per level before code takes over that level */
  strikesPerLevel: number
  /** model calls in one design */
  maxCalls: number
  /** times the model may step back a level */
  goBacks: number
  /** front edge longer than this (m) adds the wide_front hint. A placeholder to tune, not a code value. */
  wideFront: number
}
export const DEFAULT_CAPS: Caps = { intakeQuestions: 6, opportunityQuestions: 2, roundsPerLevel: 3, strikesPerLevel: 3, maxCalls: 40, goBacks: 2, wideFront: 20 }

export type Ctx = {
  site: SiteInfo
  ask: (q: Question) => Promise<string>
  loadSkill: (name: string) => string | null
  render: (rooms: GRoom[]) => void | Promise<void>
  /** used when the model never finishes intake */
  defaultBrief?: Brief
  caps?: Partial<Caps>
  log?: (line: string) => void
  /** agent-dev-62: intake already done by code (the questions card). The run starts at zones with this brief and the skill loaded. */
  brief?: Brief
  /** agent-dev-62: one call per step, for the activity lines in the chat. Never changes the flow. */
  onStep?: (e: StepEvent) => void
  /** agent-dev-62: return true to stop the run now (the Stop button, or a model that can never answer). */
  stop?: () => boolean
  /** agent-dev-62: draw as soon as the exact dimensions pass, no render_plan request. */
  autoRender?: boolean
  /** agent-dev-62: when the approximate coordinates already pass the grid check, finish without the dimensions request. Off by default: quality first. */
  dimsByCodeWhenClean?: boolean
  /** agent-dev-65: the access check (rooms nobody can walk into). Returns a finding text for the model, or null when all is well. Counts like a geometry finding. */
  accessCheck?: (rooms: GRoom[]) => string | null
}

export type State = {
  level: Level
  brief?: Brief
  skill?: { name: string; text: string }
  zones?: ZoneRow[]
  zonePolys: ZonePoly[]
  rooms: RoomDef[]
  coords: GRoom[]
  verified?: GRoom[]
  asked: { q: Question; a: string; level: Level }[]
  rounds: Record<string, number>
  strikes: Record<string, number>
  goBacks: number
  calls: number
  degraded: string[]
  messages: Msg[]
  events: string[]
  /** intake was done by code (agent-dev-62) */
  auto?: boolean
  /** wrong-level tool calls seen per level; the first one is free (agent-dev-68) */
  misses?: Record<string, number>
  /** the access check is on (agent-dev-65) */
  accessRule?: boolean
  /** the run was stopped before it finished (agent-dev-62) */
  stopped?: boolean
}

export const newState = (): State => ({
  level: 'intake', zonePolys: [], rooms: [], coords: [], asked: [], rounds: {}, strikes: {}, goBacks: 0, calls: 0, degraded: [], messages: [], events: [],
})

/* ---------------------------------- geometry helpers --------------------------------- */

const round6 = (n: number) => Math.round(n * 1e6) / 1e6
const r2 = (n: number) => Math.round(n * 100) / 100
const ccwPoly = (p: Pt[]): Pt[] => (signedArea(p) < 0 ? [...p].reverse() : p)

function clipHalf(poly: Pt[], d: Pt, cut: number, keepLE: boolean): Pt[] {
  const f = (p: Pt) => (keepLE ? cut - (p[0] * d[0] + p[1] * d[1]) : p[0] * d[0] + p[1] * d[1] - cut)
  const out: Pt[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const fa = f(a)
    const fb = f(b)
    if (fa >= 0) out.push(a)
    if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) {
      // same edge always interpolated from the same end, so the two sides of a cut share exact points
      const [p, q, fp, fq] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b, fa, fb] : [b, a, fb, fa]
      const t = fp / (fp - fq)
      out.push([round6(p[0] + (q[0] - p[0]) * t), round6(p[1] + (q[1] - p[1]) * t)])
    }
  }
  return out
}

/** cut a polygon into pieces along direction d, piece areas follow the shares (any plot shape) */
export function sliceByArea(poly: Pt[], d: Pt, shares: number[]): Pt[][] {
  const total = area(poly)
  const sum = shares.reduce((s, x) => s + x, 0) || 1
  const dots = poly.map((p) => p[0] * d[0] + p[1] * d[1])
  const lo = Math.min(...dots)
  const hi = Math.max(...dots)
  const cuts: number[] = []
  let cum = 0
  for (let k = 0; k < shares.length - 1; k++) {
    cum += shares[k]! / sum
    let a = lo
    let b = hi
    for (let it = 0; it < 50; it++) {
      const m = (a + b) / 2
      if (area(clipHalf(poly, d, m, true)) < cum * total) a = m
      else b = m
    }
    cuts.push((a + b) / 2)
  }
  const pieces: Pt[][] = []
  for (let k = 0; k < shares.length; k++) {
    let p = poly
    if (k > 0) p = clipHalf(p, d, cuts[k - 1]!, false)
    if (k < shares.length - 1) p = clipHalf(p, d, cuts[k]!, true)
    pieces.push(p.filter((q, i) => i === 0 || q[0] !== p[i - 1]![0] || q[1] !== p[i - 1]![1]))
  }
  return pieces
}

/** frame of the plot: depth runs from the street edge into the plot, width runs left to right as seen from the street */
export function plotFrame(site: SiteInfo) {
  const poly = ccwPoly(site.buildable)
  const edges = site.buildable.length
  const i = ((site.frontEdge % edges) + edges) % edges
  // front edge index refers to the order given by the caller, find it in the counter-clockwise ring
  const a = site.buildable[i]!
  const b = site.buildable[(i + 1) % edges]!
  const flip = signedArea(site.buildable) < 0
  const [p, q] = flip ? [b, a] : [a, b]
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
  const u: Pt = [(q[0] - p[0]) / len, (q[1] - p[1]) / len]
  const n: Pt = [-u[1], u[0]]
  return { poly, u, n, frontLen: len }
}

export function makeZonePolys(site: SiteInfo, rows: ZoneRow[]): ZonePoly[] {
  const f = plotFrame(site)
  const bands = sliceByArea(f.poly, f.n, rows.map((r) => r.share))
  const out: ZonePoly[] = []
  rows.forEach((row, ri) => {
    const band = bands[ri]!
    const cells = band.length >= 3 ? sliceByArea(band, f.u, row.zones.map((z) => z.share)) : row.zones.map(() => [] as Pt[])
    row.zones.forEach((z, zi) => out.push({ id: z.id, kind: z.kind, row: ri, polygon: cells[zi]! }))
  })
  return out
}

/* ---------------------------------- lenient input --------------------------------- */

const snake = (s: string) => s.trim().replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase()
const TOOL_ALIASES: Record<string, string> = { ask_user: 'ask_user_question', askuserquestion: 'ask_user_question', ask_question: 'ask_user_question', question: 'ask_user_question', get_plot: 'get_site', render: 'render_plan', draw_plan: 'render_plan', set_zone: 'set_zones', propose_room: 'propose_rooms', check: 'check_geometry', back: 'go_back' }
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.').replace(/[^0-9.\-]/g, '')) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : undefined
}

export function normalizeCall(raw: ToolCall): ToolCall {
  let name = snake(raw.name)
  name = TOOL_ALIASES[name] ?? name
  const args: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw.args ?? {})) args[snake(k) === 'q_type' ? 'type' : snake(k) === 'q_body' ? 'body' : snake(k)] = v
  if (name === 'ask_user_question' && typeof args.type === 'string') {
    const t = snake(args.type).replace(/^q_type_/, '')
    args.type = /yes|bool/.test(t) ? 'yesno' : /mcq|multi|choice|option/.test(t) ? 'mcq' : /text|free|open/.test(t) ? 'text' : t
  }
  return { name, args }
}

function balancedJson(s: string): string | null {
  const start = s.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inStr = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]!
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return s.slice(start, i + 1)
  }
  return null
}

/** pull one tool call out of free text: JSON (fenced or not) or the form Ask_User_Question(q_type_MCQ, q_body="...") */
export function parseToolCall(text: string | undefined): ToolCall | null {
  if (!text) return null
  const js = balancedJson(text)
  if (js) {
    try {
      const o = JSON.parse(js) as Record<string, any>
      const inner = o.tool_call ?? o.function_call ?? o
      const name = inner.tool ?? inner.function ?? inner.name
      let args = inner.arguments ?? inner.args ?? inner.parameters ?? inner.input
      if (typeof args === 'string') args = JSON.parse(args)
      if (typeof name === 'string') return normalizeCall({ name, args: (args && typeof args === 'object' ? args : rest(inner)) as Record<string, unknown> })
    } catch {
      /* fall through to the call syntax */
    }
  }
  const m = /([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)\s*$/.exec(text.trim())
  if (m) {
    const args: Record<string, unknown> = {}
    const body = m[2]!
    for (const kv of body.matchAll(/([A-Za-z_]\w*)\s*=\s*("([^"]*)"|'([^']*)'|\[[^\]]*\]|[^,)]+)/g)) {
      const raw = kv[2]!
      args[kv[1]!] = kv[3] ?? kv[4] ?? (raw.startsWith('[') ? safeJson(raw) : raw.trim())
    }
    const pos = /q_type_(\w+)/i.exec(body)
    if (pos && args.q_type === undefined && args.type === undefined) args.type = pos[1]
    return normalizeCall({ name: m[1]!, args })
  }
  return null
}
const safeJson = (s: string): unknown => { try { return JSON.parse(s) } catch { return s } }
const rest = (o: Record<string, unknown>) => {
  const { tool, function: fn, ...r } = o
  if (tool === undefined && fn === undefined) delete r.name
  return r
}

/* ---------------------------------- tool table --------------------------------- */

type Res = { ok: boolean; data?: unknown; error?: string; counted?: boolean }
const bad = (error: string): Res => ({ ok: false, error })
const good = (data: unknown): Res => ({ ok: true, data })

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })
export const TOOL_SPECS: Record<string, ToolSpec> = {
  ask_user_question: {
    name: 'ask_user_question',
    description: 'Ask the user one question. Only for a real preference or a fact you cannot infer. type: mcq (give options), yesno, or text. Use the language of the conversation.',
    parameters: obj({ type: { type: 'string', enum: ['mcq', 'yesno', 'text'] }, body: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } }, ['type', 'body']),
  },
  load_skill: { name: 'load_skill', description: 'Load the design method and room descriptions for a building type (villa, apartment) or the method for an irregular plot (irregular).', parameters: obj({ name: { type: 'string', enum: ['villa', 'apartment', 'irregular'] } }, ['name']) },
  list_references: { name: 'list_references', description: 'List the reference plans (real villas drawn by hand). Optional: only to see how rooms are usually arranged.', parameters: obj({}) },
  load_reference: { name: 'load_reference', description: 'Load one reference plan by id (optional floor G or F). Use it for proportion and room order only, never copy it.', parameters: obj({ id: { type: 'string' }, floor: { type: 'string' } }, ['id']) },
  finish_intake: {
    name: 'finish_intake',
    description: 'Intake is done. Give the brief: building type, floors, and the list of rooms wanted (one entry per room, e.g. bedroom twice for two bedrooms).',
    parameters: obj({ type: { type: 'string', enum: ['villa', 'apartment'] }, floors: { type: 'number' }, rooms: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } }, ['type', 'rooms']),
  },
  get_site: { name: 'get_site', description: 'Get the buildable area, the street edge and the options this plot offers.', parameters: obj({}) },
  set_zones: {
    name: 'set_zones',
    description: 'Divide the buildable area into zones. No dimensions. rows run from the street (front) to the back; each row has zones left to right. share is a fraction (a row share is its depth, a zone share is its width in the row).',
    parameters: obj({ rows: { type: 'array', items: obj({ share: { type: 'number' }, zones: { type: 'array', items: obj({ id: { type: 'string' }, kind: { type: 'string' }, share: { type: 'number' } }, ['id', 'kind']) } }, ['zones']) } }, ['rows']),
  },
  propose_rooms: {
    name: 'propose_rooms',
    description: 'Put every room in a zone. No coordinates. size is small, medium, large or an area in m2.',
    parameters: obj({ rooms: { type: 'array', items: obj({ id: { type: 'string' }, kind: { type: 'string' }, zone: { type: 'string' }, size: {} }, ['id', 'kind', 'zone']) } }, ['rooms']),
  },
  propose_coordinates: {
    name: 'propose_coordinates',
    description: 'Approximate corner points in metres for every room, inside its zone. Rooms may be any simple polygon.',
    parameters: obj({ rooms: { type: 'array', items: obj({ id: { type: 'string' }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, ['id', 'points']) } }, ['rooms']),
  },
  check_geometry: { name: 'check_geometry', description: 'Dry run: check overlaps, sizes and gaps for a set of rooms without saving them.', parameters: obj({ rooms: { type: 'array', items: obj({ id: { type: 'string' }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, ['id', 'points']) } }, ['rooms']) },
  submit_dimensions: {
    name: 'submit_dimensions',
    description: 'Final exact corner points in metres (centimetre precision) for every room. Walls shared by two rooms must use the same numbers.',
    parameters: obj({ rooms: { type: 'array', items: obj({ id: { type: 'string' }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, ['id', 'points']) } }, ['rooms']),
  },
  render_plan: { name: 'render_plan', description: 'Draw the verified plan on the grid. Takes no arguments: the last verified dimensions are used.', parameters: obj({}) },
  go_back: { name: 'go_back', description: 'Step back to an earlier level when the current one cannot work (for example a zone is too small for its rooms).', parameters: obj({ level: { type: 'string', enum: ['zones', 'rooms', 'coords'] }, reason: { type: 'string' } }, ['level']) },
}

export const LEVEL_TOOLS: Record<Level, string[]> = {
  intake: ['ask_user_question', 'load_skill', 'finish_intake'],
  zones: ['ask_user_question', 'get_site', 'list_references', 'load_reference', 'set_zones'],
  rooms: ['ask_user_question', 'propose_rooms', 'go_back'],
  coords: ['propose_coordinates', 'check_geometry', 'go_back'],
  dims: ['submit_dimensions', 'check_geometry', 'render_plan', 'go_back'],
  done: [],
}
export const toolsFor = (level: Level): ToolSpec[] => LEVEL_TOOLS[level].filter((n) => referencesEnabled() || !n.endsWith('_references') && n !== 'load_reference').map((n) => TOOL_SPECS[n]!)

const LEVEL_PROMPT: Record<Level, string> = {
  intake: 'LEVEL 1 of 5 INTAKE. Learn what the user needs. Ask short questions with ask_user_question only for what you cannot infer. Then load_skill (villa or apartment) and call finish_intake with the brief.',
  zones: 'LEVEL 2 of 5 ZONES. Divide the buildable area into zones first, rows from the street to the back, no dimensions. Call get_site, then set_zones. Ask the user only if get_site lists a real option.',
  rooms: 'LEVEL 3 of 5 ROOMS. Put every room of the brief inside a zone with propose_rooms. No coordinates yet.',
  coords: 'LEVEL 4 of 5 COORDINATES. Give approximate corner points for each room inside its zone with propose_coordinates. The checker returns overlaps, sizes and gaps; fix them and send again.',
  dims: 'LEVEL 5 of 5 DIMENSIONS. Give exact corner points in metres (cm precision) with submit_dimensions. Shared walls must use identical numbers. When it passes, call render_plan.',
  done: 'Design finished.',
}
/** everything the agent can use, in one short block (agent-dev-69): tools by level, skills, references */
const ALL_TOOLS_LINE = [
  'EVERYTHING YOU CAN USE (the tools offered each turn depend on the level):',
  ...(['intake', 'zones', 'rooms', 'coords', 'dims'] as const).map((l) => `${l}: ${LEVEL_TOOLS[l].join(', ')}`),
  'Skills (load_skill): villa, apartment, irregular (angled or non-rectangular plots). References (list_references, load_reference): real plans drawn by hand; look at them first and follow the closest one for proportion, room order and what touches what, but never copy it. Rooms need not be right-angled unless the checker says so. All sizes and rules in the skills are defaults.',
].join('\n')

export const systemFor = (st: State): string =>
  [
    'You are Sanad, the design agent of Planify. Work coarse to fine, one level at a time. Reply with exactly ONE tool call per turn and no other text.',
    st.auto && st.level === 'zones'
      ? 'LEVEL 2 of 5 ZONES. Divide the buildable area into zones first, rows from the street to the back, no dimensions. The plot is in the first message. Call set_zones. Ask the user only if the plot lists a real option.'
      : LEVEL_PROMPT[st.level],
    ALL_TOOLS_LINE,
    st.skill ? `SKILL (${st.skill.name}):\n${st.skill.text}` : '',
    st.brief ? `BRIEF: ${JSON.stringify(st.brief)}` : '',
    st.rooms.length && (st.level === 'coords' || st.level === 'dims') ? `ROOM IDS (use exactly these ids, one entry each): ${st.rooms.map((r) => `${r.id} (${r.kind}, zone ${r.zone})`).join('; ')}` : '',
    st.accessRule ? 'Code places the doors. Every room must share a wall of at least 1.2 m with a hall, corridor, living, dining or kitchen that leads to the entrance (bathrooms and dressing rooms may open from their bedroom). Stairs are a flight of steps in a stair hall, put it next to the living room or hall.' : '',
    st.auto ? 'Code already did the intake and read the plot, and it checks the geometry on every submit. Read the findings and fix them. Call get_site or check_geometry only for a dry run.' : '',
  ].filter(Boolean).join('\n\n')

/* ---------------------------------- validation of arguments --------------------------------- */

const kindOf = (s: string) => snake(s)
function readPoints(v: unknown): Pt[] | null {
  if (!Array.isArray(v)) return null
  const out: Pt[] = []
  for (const p of v) {
    const a = Array.isArray(p) ? p : p && typeof p === 'object' ? [(p as any).x, (p as any).z ?? (p as any).y] : null
    const x = a ? num(a[0]) : undefined
    const z = a ? num(a[1]) : undefined
    if (x === undefined || z === undefined) return null
    out.push([x, z])
  }
  return out
}
function readRoomsGeometry(args: Record<string, unknown>): { rooms: GRoom[] } | { error: string } {
  const list = Array.isArray(args.rooms) ? (args.rooms as any[]) : null
  if (!list || !list.length) return { error: 'rooms must be a non-empty list of {id, points:[[x,z],...]}.' }
  const rooms: GRoom[] = []
  for (const r of list) {
    const pts = readPoints(r?.points ?? r?.polygon)
    if (!r || typeof r.id !== 'string' || !pts) return { error: `each room needs an id and points as [[x,z],...] in metres (problem near ${JSON.stringify(r?.id ?? r).slice(0, 40)}).` }
    rooms.push({ id: r.id, polygon: pts })
  }
  return { rooms }
}

const kindGroup = (k: string): 'front' | 'back' | 'mid' => {
  const s = kindOf(k)
  if (/guest/.test(s) && /(wc|bath|toilet)/.test(s)) return 'front'
  if (/(majlis|entrance|reception|driver|guest|diwan|lobby)/.test(s)) return 'front'
  if (/(bed|bath|master|dress|wc|toilet|nursery)/.test(s)) return 'back'
  return 'mid'
}
const weightOf = (r: RoomDef) => (typeof r.size === 'number' ? Math.max(1, r.size) : r.size === 'small' ? 1 : r.size === 'large' ? 3 : 2)

/* ---------------------------------- code fallbacks --------------------------------- */

export function fallbackZones(): ZoneRow[] {
  return [
    { share: 0.3, zones: [{ id: 'z_front', kind: 'public', share: 1 }] },
    { share: 0.35, zones: [{ id: 'z_mid', kind: 'family', share: 1 }] },
    { share: 0.35, zones: [{ id: 'z_back', kind: 'private', share: 1 }] },
  ]
}
/** size class by room kind, for rooms the code adds or places itself (agent-dev-68) */
export const sizeByKind = (kind: string): 'small' | 'medium' | 'large' => {
  const s = kindOf(kind)
  if (/(toilet|wc|bath|stair|store|laundry|dress|lobby|entrance|hall|corridor|shaft)/.test(s)) return 'small'
  if (/(living|majlis|master|reception|diwan)/.test(s)) return 'large'
  return 'medium'
}

export function zoneForKind(kind: string, zones: ZonePoly[]): string {
  const front = zones[0]?.id ?? 'z_front'
  const mid = zones[Math.floor(zones.length / 2)]?.id ?? front
  const back = zones[zones.length - 1]?.id ?? front
  const g = kindGroup(kind)
  return g === 'front' ? front : g === 'back' ? back : mid
}

/** a reply whose ids differ from the level 3 ids only by the _1 suffix or by the bare kind name is mapped when each maps to exactly one room */
export function remapIds(wanted: RoomDef[], got: GRoom[]): GRoom[] {
  const ids = new Set(wanted.map((r) => r.id))
  const used = new Set(got.filter((r) => ids.has(r.id)).map((r) => r.id))
  return got.map((g) => {
    if (ids.has(g.id)) return g
    const base = kindOf(g.id).replace(/_\d+$/, '')
    const c = wanted.filter((w) => !used.has(w.id) && (w.id === g.id + '_1' || kindOf(w.kind) === base))
    if (c.length === 1) {
      used.add(c[0]!.id)
      return { ...g, id: c[0]!.id }
    }
    return g
  })
}

export function fallbackRooms(brief: Brief, zones: ZonePoly[]): RoomDef[] {
  const front = zones[0]?.id ?? 'z_front'
  const mid = zones[Math.floor(zones.length / 2)]?.id ?? front
  const back = zones[zones.length - 1]?.id ?? front
  const count: Record<string, number> = {}
  return brief.rooms.map((k) => {
    const kind = kindOf(k)
    count[kind] = (count[kind] ?? 0) + 1
    const g = kindGroup(kind)
    return { id: `${kind}_${count[kind]}`, kind, zone: g === 'front' ? front : g === 'back' ? back : mid, size: sizeByKind(kind) }
  })
}
/** last resort for coordinates: cut each zone into strips by room weight, then snap to a 1 cm grid */
export function seedCoordinates(zones: ZonePoly[], rooms: RoomDef[]): GRoom[] {
  const out: GRoom[] = []
  for (const z of zones) {
    const mine = rooms.filter((r) => r.zone === z.id)
    if (!mine.length || z.polygon.length < 3) continue
    const b = bbox(z.polygon)
    const d: Pt = b.maxX - b.minX >= b.maxZ - b.minZ ? [1, 0] : [0, 1]
    const pieces = mine.length === 1 ? [z.polygon] : sliceByArea(z.polygon, d, mine.map(weightOf))
    mine.forEach((r, i) => out.push({ id: r.id, kind: r.kind, polygon: pieces[i]! }))
  }
  return repairGeometry(out, { grid: 0.01 }).rooms
}

/* ---------------------------------- tool handlers --------------------------------- */

const capsOf = (ctx: Ctx): Caps => ({ ...DEFAULT_CAPS, ...(ctx.caps ?? {}) })
const norm = (s: string) => s.toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim()

export function siteSummary(ctx: Ctx) {
  const f = plotFrame(ctx.site)
  const n = ctx.site.buildable.length
  const edges = ctx.site.buildable.map((a, i) => {
    const b = ctx.site.buildable[(i + 1) % n]!
    return { edge: i, length: r2(Math.hypot(b[0] - a[0], b[1] - a[1])), street: i === ctx.site.frontEdge || !!ctx.site.streetEdges?.includes(i) }
  })
  const options: string[] = []
  if (edges.filter((e) => e.street).length >= 2) options.push('corner_entrance')
  if (f.frontLen > capsOf(ctx).wideFront) options.push('wide_front')
  return { buildable: ctx.site.buildable.map((p) => [r2(p[0]), r2(p[1])]), area: r2(area(ctx.site.buildable)), frontEdge: ctx.site.frontEdge, frontLength: r2(f.frontLen), edges, options, depthAxis: 'from the front edge into the plot', note: 'options are real choices this plot offers; ask the user about one only if it is a matter of taste' }
}

function failRound(st: State, level: Level, cap: Caps) {
  st.rounds[level] = (st.rounds[level] ?? 0) + 1
  return (st.rounds[level] ?? 0) >= cap.roundsPerLevel
}

function geometryJudge(st: State, ctx: Ctx, rooms: GRoom[], grid: boolean) {
  const opts = { site: ctx.site.buildable, minAngleDeg: minAngleFromEnv() }
  const first = checkGeometry(rooms, opts)
  if (first.ok && !grid) return { ok: true as const, rooms, note: '' }
  const rep = repairGeometry(rooms, { ...opts, ...(grid ? { grid: 0.01 } : {}) })
  if (rep.ok) return { ok: true as const, rooms: rep.rooms, note: rep.changes.length ? `Code snapped small differences: ${rep.changes.slice(0, 3).join('; ')}.` : '' }
  const res = checkGeometry(rooms, opts)
  return { ok: false as const, report: geometryReport(res), res, errors: res.errors as GeoError[] }
}

function idsMatch(wanted: RoomDef[], got: GRoom[]): string | null {
  const w = new Set(wanted.map((r) => r.id))
  const g = new Set(got.map((r) => r.id))
  const missing = [...w].filter((x) => !g.has(x))
  const extra = [...g].filter((x) => !w.has(x))
  if (missing.length || extra.length) return `rooms must match the level 3 list exactly. Missing: ${missing.join(', ') || 'none'}. Unknown: ${extra.join(', ') || 'none'}.`
  if (g.size !== got.length) return 'a room id is repeated.'
  return null
}
function zoneProblems(st: State, rooms: GRoom[]): string[] {
  const out: string[] = []
  for (const r of rooms) {
    const def = st.rooms.find((x) => x.id === r.id)
    const z = st.zonePolys.find((x) => x.id === def?.zone)
    if (!def || !z || z.polygon.length < 3) continue
    const ar = area(r.polygon)
    if (ar > 0 && (ar - intersectionArea(r.polygon, z.polygon)) / ar > 0.25) out.push(`${r.id} sits mostly outside its zone ${z.id}`)
  }
  return out
}

export async function execTool(st: State, call: ToolCall, ctx: Ctx): Promise<Res> {
  const cap = capsOf(ctx)
  const a = call.args
  const lv = st.level
  switch (call.name) {
    case 'ask_user_question': {
      const type = a.type
      const body = typeof a.body === 'string' ? a.body.trim() : ''
      if ((type !== 'mcq' && type !== 'yesno' && type !== 'text') || !body) return bad('ask_user_question needs type (mcq, yesno or text) and a non-empty body.')
      const options = Array.isArray(a.options) ? (a.options as unknown[]).map(String).filter(Boolean).slice(0, 6) : undefined
      if (type === 'mcq' && (!options || options.length < 2)) return bad('an mcq question needs at least 2 options.')
      const prior = st.asked.find((x) => norm(x.q.body) === norm(body))
      if (prior) return bad(`already asked. The answer was: ${prior.a}`)
      const intakeCount = st.asked.filter((x) => x.level === 'intake').length
      const oppCount = st.asked.filter((x) => x.level !== 'intake').length
      if (lv === 'intake' && intakeCount >= cap.intakeQuestions) return bad(`question limit reached (${cap.intakeQuestions}). Call load_skill and finish_intake with what you know.`)
      if (lv !== 'intake' && oppCount >= cap.opportunityQuestions) return bad(`question limit reached (${cap.opportunityQuestions}). Decide yourself and continue.`)
      const q: Question = { type, body, ...(type === 'mcq' ? { options } : {}) }
      ctx.onStep?.({ kind: 'ask', body })
      const answer = await ctx.ask(q)
      st.asked.push({ q, a: answer, level: lv })
      return good({ answer })
    }
    case 'load_skill': {
      const name = String(a.name ?? '')
      const text = ctx.loadSkill(name)
      if (!text) return bad(`unknown skill "${name}". Use villa, apartment or irregular.`)
      st.skill = { name, text }
      return good({ name, text })
    }
    case 'finish_intake': {
      const type = a.type === 'apartment' ? 'apartment' : a.type === 'villa' ? 'villa' : null
      const rooms = Array.isArray(a.rooms) ? (a.rooms as unknown[]).map(String).filter(Boolean) : []
      if (!type || !rooms.length) return bad('finish_intake needs type (villa or apartment) and rooms: a list of the rooms wanted.')
      if (!st.skill) return bad('call load_skill first so the method is loaded.')
      st.brief = { type, rooms, ...(num(a.floors) ? { floors: num(a.floors)! } : {}), ...(typeof a.notes === 'string' ? { notes: a.notes } : {}) }
      st.level = 'zones'
      return good({ next: 'zones', brief: st.brief })
    }
    case 'list_references':
      return referencesEnabled() ? good({ references: listReferences() }) : bad('references are off.')
    case 'load_reference': {
      if (!referencesEnabled()) return bad('references are off.')
      const ref = loadReference(String(a.id ?? ''), typeof a.floor === 'string' ? a.floor : undefined)
      return ref ? good(ref) : bad('unknown reference id. Call list_references.')
    }
    case 'get_site':
      return good(siteSummary(ctx))
    case 'set_zones': {
      const rowsIn = Array.isArray(a.rows) ? (a.rows as any[]) : null
      if (!rowsIn || !rowsIn.length) return bad('rows must be a non-empty list from the street to the back, each {share, zones:[{id, kind, share}]}.')
      const ids = new Set<string>()
      const rows: ZoneRow[] = []
      for (const r of rowsIn) {
        const zs = Array.isArray(r?.zones) ? r.zones : null
        if (!zs || !zs.length) return bad('every row needs a non-empty zones list.')
        const zones: ZoneDef[] = []
        for (const z of zs) {
          const id = typeof z?.id === 'string' ? z.id : ''
          if (!id || ids.has(id)) return bad(`zone ids must be unique and non-empty (problem: "${id}").`)
          ids.add(id)
          const s = num(z.share) ?? 1
          if (s <= 0) return bad(`zone ${id} share must be above 0.`)
          zones.push({ id, kind: String(z.kind ?? id), share: s })
        }
        const rs = num(r.share) ?? 1
        if (rs <= 0) return bad('row shares must be above 0.')
        rows.push({ share: rs, zones })
      }
      const polys = makeZonePolys(ctx.site, rows)
      const tiny = polys.filter((p) => p.polygon.length < 3 || area(p.polygon) < 1)
      if (tiny.length) return bad(`zones ${tiny.map((t) => t.id).join(', ')} come out under 1 m2. Use larger shares.`)
      st.zones = rows
      st.zonePolys = polys
      st.level = 'rooms'
      return good({ next: 'rooms', note: 'shares are normalised so each row and each zone fills its parent', zones: polys.map((p) => ({ id: p.id, kind: p.kind, row: p.row, area: r2(area(p.polygon)), polygon: p.polygon.map((q) => [r2(q[0]), r2(q[1])]) })) })
    }
    case 'propose_rooms': {
      const list = Array.isArray(a.rooms) ? (a.rooms as any[]) : null
      if (!list || !list.length) return bad('rooms must be a non-empty list of {id, kind, zone, size?}.')
      const zoneIds = new Set(st.zonePolys.map((z) => z.id))
      const ids = new Set<string>()
      const rooms: RoomDef[] = []
      for (const r of list) {
        const id = typeof r?.id === 'string' ? r.id : ''
        if (!id || ids.has(id)) return bad(`room ids must be unique and non-empty (problem: "${id}").`)
        ids.add(id)
        if (!zoneIds.has(r.zone)) return bad(`room ${id}: zone "${r.zone}" does not exist. Zones: ${[...zoneIds].join(', ')}.`)
        const size = typeof r.size === 'number' || num(r.size) !== undefined && !Number.isNaN(Number(r.size)) ? num(r.size) : ['small', 'medium', 'large'].includes(r.size) ? r.size : undefined
        rooms.push({ id, kind: String(r.kind ?? id), zone: r.zone, ...(size !== undefined ? { size } : {}) })
      }
      const want: Record<string, number> = {}
      for (const k of st.brief?.rooms ?? []) want[kindOf(k)] = (want[kindOf(k)] ?? 0) + 1
      const have: Record<string, number> = {}
      for (const r of rooms) have[kindOf(r.kind)] = (have[kindOf(r.kind)] ?? 0) + 1
      const missing = Object.entries(want).filter(([k, n]) => (have[k] ?? 0) < n).map(([k, n]) => `${k} (${n - (have[k] ?? 0)} more)`)
      const added: string[] = []
      if (missing.length) {
        // the model left rooms of the brief out: code adds them (zone and size by kind) instead of rejecting the list
        const used = new Set(rooms.map((r) => r.id))
        for (const [k, n] of Object.entries(want)) {
          for (let i = (have[k] ?? 0); i < n; i++) {
            let c = 1
            while (used.has(`${k}_${c}`)) c++
            const id = `${k}_${c}`
            used.add(id)
            rooms.push({ id, kind: k, zone: zoneForKind(k, st.zonePolys), size: sizeByKind(k) })
            added.push(id)
          }
        }
        ctx.onStep?.({ kind: 'code', what: 'rooms', ok: true, note: `code added ${added.join(', ')}` })
      }
      const over = st.zonePolys.filter((z) => rooms.filter((r) => r.zone === z.id && typeof r.size === 'number').reduce((s, r) => s + (r.size as number), 0) > area(z.polygon)).map((z) => z.id)
      if (over.length) return bad(`areas asked in zone(s) ${over.join(', ')} are bigger than the zone. Lower them, or call go_back to zones.`)
      st.rooms = rooms
      st.level = 'coords'
      return good({ next: 'coords', rooms: rooms.length, ids: rooms.map((r) => `${r.id} (${r.kind}, zone ${r.zone})`), ...(added.length ? { note: `Code added the rooms you left out: ${added.join(', ')}. Use these ids in the next level.` } : {}) })
    }
    case 'check_geometry': {
      const r = readRoomsGeometry(a)
      if ('error' in r) return bad(r.error)
      const j = geometryJudge(st, ctx, r.rooms, false)
      ctx.onStep?.({ kind: 'code', what: 'geometry', ok: j.ok, note: j.ok ? j.note : j.report })
      return j.ok ? good({ ok: true, note: j.note || 'no overlaps, no gaps, sizes sane' }) : good({ ok: false, report: j.report, stats: j.res.stats })
    }
    case 'propose_coordinates':
    case 'submit_dimensions': {
      const final = call.name === 'submit_dimensions'
      if ((final && lv !== 'dims') || (!final && lv !== 'coords')) return bad('not available at this level.')
      const r = readRoomsGeometry(a)
      if ('error' in r) return bad(r.error)
      r.rooms = remapIds(st.rooms, r.rooms)
      const m = idsMatch(st.rooms, r.rooms)
      if (m) return bad(`${m} Room ids now: ${st.rooms.map((x) => x.id).join(', ')}.`)
      const zp = final ? [] : zoneProblems(st, r.rooms)
      if (zp.length) {
        const stuck = failRound(st, lv, cap)
        return { ok: false, counted: true, error: `${zp.join('; ')}. Keep each room inside its zone (zone polygons are in the set_zones result).${stuck ? ' Round limit reached: code will take over.' : ''}` }
      }
      const j = geometryJudge(st, ctx, r.rooms, final)
      ctx.onStep?.({ kind: 'code', what: 'geometry', ok: j.ok, note: j.ok ? j.note : j.report })
      if (!j.ok) {
        const stuck = failRound(st, lv, cap)
        return { ok: false, counted: true, error: `${j.report}\nRoom numbers: ${JSON.stringify(j.res.stats)}${stuck ? '\nRound limit reached: code will take over.' : ''}` }
      }
      const withKind = j.rooms.map((x) => ({ ...x, kind: st.rooms.find((d) => d.id === x.id)?.kind }))
      if (!final && ctx.accessCheck) {
        const access = ctx.accessCheck(withKind)
        ctx.onStep?.({ kind: 'code', what: 'access', ok: !access, ...(access ? { note: access } : {}) })
        if (access) {
          const stuck = failRound(st, lv, cap)
          return { ok: false, counted: true, error: `${access}${stuck ? '\nRound limit reached: code will take over.' : ''}` }
        }
      }
      if (final) {
        st.verified = withKind
        if (ctx.autoRender) {
          await ctx.render(st.verified)
          ctx.onStep?.({ kind: 'code', what: 'render', ok: true })
          st.level = 'done'
          return good({ ok: true, done: true, rooms: st.verified.length, note: `${j.note} Verified and drawn.`.trim() })
        }
        return good({ ok: true, note: `${j.note} Verified. Call render_plan.`.trim() })
      }
      st.coords = withKind
      if (ctx.dimsByCodeWhenClean) {
        // The numbers already pass on the 1 cm grid: no dimensions request is needed.
        const grid = geometryJudge(st, ctx, withKind, true)
        if (grid.ok) {
          st.verified = grid.rooms.map((x) => ({ ...x, kind: withKind.find((d) => d.id === x.id)?.kind ?? x.kind }))
          ctx.onStep?.({ kind: 'code', what: 'geometry', ok: true, note: 'dimensions snapped to 1 cm by code' })
          if (ctx.autoRender) await ctx.render(st.verified)
          st.level = ctx.autoRender ? 'done' : 'dims'
          return good({ ok: true, next: st.level, note: `${j.note} Snapped to 1 cm by code.`.trim() })
        }
      }
      st.level = 'dims'
      return good({ ok: true, next: 'dims', note: j.note, rooms: withKind.map((x) => ({ id: x.id, points: x.polygon.map((q) => [r2(q[0]), r2(q[1])]) })) })
    }
    case 'render_plan': {
      if (!st.verified) return bad('nothing verified yet. Call submit_dimensions and wait for ok.')
      await ctx.render(st.verified)
      ctx.onStep?.({ kind: 'code', what: 'render', ok: true })
      st.level = 'done'
      return good({ done: true, rooms: st.verified.length })
    }
    case 'go_back': {
      const to = String(a.level)
      const order: Level[] = ['zones', 'rooms', 'coords']
      if (!order.includes(to as Level) || LEVELS.indexOf(to as Level) >= LEVELS.indexOf(lv)) return bad('go_back needs an earlier level: zones, rooms or coords.')
      if (st.goBacks >= cap.goBacks) return bad('no more steps back. Fix this level.')
      st.goBacks++
      st.level = to as Level
      st.rounds[to] = 0
      st.verified = undefined
      return good({ level: to })
    }
    default:
      return bad(`unknown tool "${call.name}".`)
  }
}

/* ---------------------------------- the loop --------------------------------- */

function takeOver(st: State, ctx: Ctx, why: string) {
  const lv = st.level
  const line = `fallback at ${lv}: ${why}`
  st.degraded.push(line)
  st.events.push(line)
  ctx.log?.(line)
  ctx.onStep?.({ kind: 'code', what: 'takeover', note: line })
  if (lv === 'intake') {
    st.brief = st.brief ?? ctx.defaultBrief ?? { type: 'villa', rooms: ['majlis', 'living', 'kitchen', 'bedroom', 'bedroom', 'bathroom', 'bathroom'] }
    st.level = 'zones'
  } else if (lv === 'zones') {
    st.zones = fallbackZones()
    st.zonePolys = makeZonePolys(ctx.site, st.zones)
    st.level = 'rooms'
  } else if (lv === 'rooms') {
    st.rooms = fallbackRooms(st.brief ?? ctx.defaultBrief ?? { type: 'villa', rooms: [] }, st.zonePolys)
    st.level = 'coords'
  } else if (lv === 'coords') {
    st.coords = seedCoordinates(st.zonePolys, st.rooms)
    st.level = 'dims'
  } else if (lv === 'dims') {
    const rooms = st.coords.length ? st.coords : seedCoordinates(st.zonePolys, st.rooms)
    st.verified = repairGeometry(rooms, { site: ctx.site.buildable, grid: 0.01 }).rooms
  }
  st.strikes[st.level] = 0
  if (lv === 'rooms') st.messages.push({ role: 'user', content: `Code placed the rooms. Use exactly these ids at the next level: ${st.rooms.map((r) => `${r.id} (${r.kind}, zone ${r.zone})`).join('; ')}. Now call propose_coordinates.` })
  if (lv === 'zones') st.messages.push({ role: 'user', content: `Code set the zones: ${st.zonePolys.map((z) => z.id).join(', ')}. Now call propose_rooms.` })
}

const clip = (s: string, n = 6000) => (s.length > n ? s.slice(0, n) + ' ...[cut]' : s)

/** intake done by code: the brief and the skill are set, the plot is read, and the first message tells the model so (no request spent on it) */
export function enterWithBrief(st: State, ctx: Ctx, brief: Brief): void {
  const base = ctx.loadSkill(brief.type) ?? ctx.loadSkill('villa')
  const irr = !isRect(ctx.site.buildable) ? ctx.loadSkill('irregular') : null
  const text = base && irr ? `${base}\n\n${irr}` : base
  st.brief = brief
  st.skill = text ? { name: brief.type, text } : undefined
  st.auto = true
  if (ctx.accessCheck) st.accessRule = true
  st.level = 'zones'
  ctx.onStep?.({ kind: 'code', what: 'intake', ok: true, note: `${brief.type}, ${brief.rooms.length} rooms${brief.floors && brief.floors > 1 ? `, ground floor of ${brief.floors}` : ''}` })
  const site = siteSummary(ctx)
  ctx.onStep?.({ kind: 'code', what: 'site', ok: true, note: `${site.area} m2, front edge ${site.frontEdge}${site.options.length ? `, options: ${site.options.join(', ')}` : ''}` })
  st.messages.push({ role: 'user', content: `Intake is done. BRIEF: ${JSON.stringify(brief)}\nPLOT (get_site, already read for you): ${JSON.stringify(site)}\nDivide the plot into zones now with set_zones.` })
}

export async function runDesign(ctx: Ctx, model: ModelFn, start?: State): Promise<State> {
  const st = start ?? newState()
  const cap = capsOf(ctx)
  if (!start && ctx.brief) enterWithBrief(st, ctx, ctx.brief)
  while (st.level !== 'done' && st.calls < cap.maxCalls) {
    if (ctx.stop?.()) {
      st.stopped = true
      st.events.push('stopped')
      ctx.onStep?.({ kind: 'code', what: 'stop' })
      return st
    }
    // rounds or strikes used up: code finishes this level
    if ((st.rounds[st.level] ?? 0) >= cap.roundsPerLevel || (st.strikes[st.level] ?? 0) >= cap.strikesPerLevel) {
      await finishByCode(st, ctx, (st.rounds[st.level] ?? 0) >= cap.roundsPerLevel ? 'round limit' : 'model did not give a usable tool call')
      continue
    }
    st.calls++
    const tools = toolsFor(st.level)
    ctx.onStep?.({ kind: 'model', level: st.level, n: st.calls })
    let reply: ModelReply
    try {
      reply = await model({ level: st.level, system: systemFor(st), messages: st.messages, tools })
    } catch (e) {
      st.strikes[st.level] = (st.strikes[st.level] ?? 0) + 1
      st.events.push(`model error at ${st.level}: ${e instanceof Error ? e.message : String(e)}`)
      ctx.onStep?.({ kind: 'tool', name: 'reply', ok: false, note: e instanceof Error ? e.message : String(e) })
      continue
    }
    const raw = reply.call ? normalizeCall(reply.call) : parseToolCall(reply.text)
    if (!raw) {
      ctx.onStep?.({ kind: 'tool', name: 'reply', ok: false, note: 'no usable tool call in the reply' })
      st.strikes[st.level] = (st.strikes[st.level] ?? 0) + 1
      st.messages.push({ role: 'assistant', content: clip(reply.text ?? '') }, { role: 'user', content: `Reply with exactly one tool call. Available now: ${tools.map((t) => t.name).join(', ')}.` })
      continue
    }
    st.messages.push({ role: 'assistant', content: JSON.stringify(raw) })
    if (!LEVEL_TOOLS[st.level].includes(raw.name)) {
      ctx.onStep?.({ kind: 'tool', name: raw.name, ok: false, note: `not available at level ${st.level}` })
      st.misses = st.misses ?? {}
      st.misses[st.level] = (st.misses[st.level] ?? 0) + 1
      if (st.misses[st.level]! > 1) st.strikes[st.level] = (st.strikes[st.level] ?? 0) + 1
      const ids = st.rooms.length && (st.level === 'coords' || st.level === 'dims') ? ` Room ids: ${st.rooms.map((r) => r.id).join(', ')}.` : ''
      st.messages.push({ role: 'tool', content: JSON.stringify({ ok: false, error: `${raw.name} is not available at level ${st.level}. Available now: ${tools.map((t) => t.name).join(', ')}.${ids}` }) })
      continue
    }
    const before = st.level
    const res = await execTool(st, raw, ctx)
    ctx.onStep?.({ kind: 'tool', name: raw.name, ok: res.ok, ...(res.ok ? {} : { note: res.error }) })
    st.messages.push({ role: 'tool', content: clip(JSON.stringify(res.ok ? { ok: true, ...(res.data as object) } : { ok: false, error: res.error })) })
    if (!res.ok && !res.counted) st.strikes[before] = (st.strikes[before] ?? 0) + 1
    if (st.level !== before) st.events.push(`${before} -> ${st.level}`)
  }
  if (st.level !== 'done') {
    st.degraded.push('call budget used up')
    while ((st.level as Level) !== 'done') await finishByCode(st, ctx, 'call budget')
  }
  return st
}

/** code takes over the current level; at dims it also draws the repaired plan */
async function finishByCode(st: State, ctx: Ctx, why: string) {
  if (!(st.level === 'dims' && st.verified)) takeOver(st, ctx, why)
  if (st.level === 'dims' && st.verified) {
    await ctx.render(st.verified)
    ctx.onStep?.({ kind: 'code', what: 'render', ok: true })
    st.level = 'done'
  }
}

// Planify design agent: tool layer + level-gated state machine (no UI, no network, no model SDK).
// The model works coarse to fine: intake -> zones -> rooms -> coordinates -> dimensions -> render.
// Code owns the order: at each level the model only sees the tools that make sense there.
// The model proposes, code checks (geometry-check.ts) and may snap tiny errors, the model rewrites, we check again.
// Free models are weak at tool calling, so every step has lenient parsing, a strike limit and a code fallback.

import { isRect, NEEDS_WINDOW, SIZE_RANGE } from './design-layout'
import { CONFIG } from './planify-config'
import { moveRoom, resizeRoom } from './design-edit'
import { listReferences, loadReference, referencesEnabled } from './design-references'
import type { StepEvent } from './design-activity'
import polygonClipping from 'polygon-clipping'
import { healOverlaps } from './agent-plan'
import { connectHall } from './design-access'
import { auditFloor, auditOff } from './design-audit'
import { defaultStairShape, ELEMENT_CATALOG, elementCatalogText, stairFitHint, stairShapeFits } from './design-elements'
import { SKILL_INDEX, skillCatalogText } from './design-skills'
import { area, bbox, checkGeometry, pointInPoly, type GeoError, minAngleFromEnv, geometryReport, type GRoom, intersectionArea, type Pt, repairGeometry, signedArea, simplifyRooms, weldRooms } from './geometry-check'

export type Level = 'intake' | 'zones' | 'rooms' | 'coords' | 'dims' | 'done'
export const LEVELS: Level[] = ['intake', 'zones', 'rooms', 'coords', 'dims', 'done']

export type Brief = { type: 'villa' | 'apartment'; floors?: number; rooms: string[]; notes?: string; /** agent-dev-89: the rooms for the upper floor (default split or the model's allocate_floors choice) */ upperRooms?: string[] }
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
  /** agent-dev-76: model API errors (server_error, timeout, rate limit) per level that are retried without a strike */
  apiRetries: number
  /** agent-dev-87: how long to wait before transient retry 1, 2, 3... (last value repeats). Rate limits clear in seconds;
   *  waiting beats falling to code for the rest of the run. Tunable defaults, not rules. */
  backoffMs: number[]
  /** malformed or not allowed calls per level before code takes over that level */
  strikesPerLevel: number
  /** model calls in one design */
  maxCalls: number
  /** times the model may step back a level */
  goBacks: number
  /** front edge longer than this (m) adds the wide_front hint. A placeholder to tune, not a code value. */
  wideFront: number
}
export const DEFAULT_CAPS: Caps = { intakeQuestions: 6, opportunityQuestions: 2, roundsPerLevel: 3, apiRetries: 3, backoffMs: [5000, 15000, 30000], strikesPerLevel: 3, maxCalls: 40, goBacks: 2, wideFront: 20 }

export type Ctx = {
  /** agent-dev-70: this run designs an upper floor; the stair hall is fixed where the ground floor has it */
  fixedStairs?: GRoom
  site: SiteInfo
  /** agent-dev-87: how the loop waits out a rate-limit backoff; tests pass a no-op. Defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>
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
  /** agent-dev-74: the last rooms the model sent at coords or dims, even when they failed; the edit tools change this copy */
  work?: GRoom[]
  /** agent-dev-76: model API errors seen per level (retried without a strike up to the cap) */
  apiFails?: Record<string, number>
  verified?: GRoom[]
  /** agent-dev-90: the stair shape the model chose with set_stair_layout (default: picked by code from the hall shape) */
  stairChoice?: { layout: 'straight' | 'l' | 'u'; turn: 'left' | 'right' }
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

/**
 * Re-cuts the zones to fit the rooms (agent-dev-73). A zone with no rooms is dropped, and every kept zone and row gets a share
 * in proportion to the floor area of the rooms in it, so the zones tile the WHOLE polygon with no hole. Pure code.
 * Rooms whose zone is unknown are left out of the count; the caller has already checked the ids.
 */
export function packZones(site: SiteInfo, rows: ZoneRow[], rooms: RoomDef[]): { rows: ZoneRow[]; zonePolys: ZonePoly[] } {
  const A = CONFIG.pack.areaBySize
  const roomArea = (r: RoomDef) => (typeof r.size === 'number' ? Math.max(1, r.size) : r.size === 'small' ? A.small : r.size === 'large' ? A.large : A.medium)
  const kept: ZoneRow[] = []
  for (const row of rows) {
    const zs = row.zones.map((z) => ({ z, w: rooms.filter((r) => r.zone === z.id).reduce((s, r) => s + roomArea(r), 0) })).filter((x) => x.w > 0)
    if (!zs.length) continue
    const total = zs.reduce((s, x) => s + x.w, 0)
    const min = Math.min(CONFIG.pack.minZoneShare, 1 / zs.length)
    const shares = zs.map((x) => Math.max(min, x.w / total))
    const sum = shares.reduce((s, v) => s + v, 0)
    kept.push({ share: zs.reduce((s, x) => s + x.w, 0), zones: zs.map((x, i) => ({ ...x.z, share: (shares[i] as number) / sum })) })
  }
  if (!kept.length) return { rows, zonePolys: makeZonePolys(site, rows) }
  const rowTotal = kept.reduce((s, r) => s + r.share, 0)
  const rowMin = Math.min(CONFIG.pack.minZoneShare, 1 / kept.length)
  const rs = kept.map((r) => Math.max(rowMin, r.share / rowTotal))
  const rsum = rs.reduce((s, v) => s + v, 0)
  const out = kept.map((r, i) => ({ ...r, share: (rs[i] as number) / rsum }))
  return { rows: out, zonePolys: makeZonePolys(site, out) }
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
  load_skill: { name: 'load_skill', description: 'Load one skill by name. The library below (EVERYTHING YOU CAN USE) lists every skill with one line on what it teaches; each covers one technique of design or distribution. Load the ones you need, when you need them.', parameters: obj({ name: { type: 'string' } }, ['name']) },
  list_elements: { name: 'list_elements', description: 'See every element you can place: each room kind with its usual size, WHERE it goes and WHY, and the stair shapes (straight, L, U). Every rule is labeled: preference = the user stated it himself (he may override), guidance = design practice, verified = an official requirement with edition and clause (none loaded today, so never call a plan code-compliant).', parameters: obj({}) },
  list_references: { name: 'list_references', description: 'List the reference plans (real villas drawn by hand). Optional: only to see how rooms are usually arranged.', parameters: obj({}) },
  load_reference: { name: 'load_reference', description: 'Load one reference plan by id (optional floor G or F). Use it for proportion and room order only, never copy it.', parameters: obj({ id: { type: 'string' }, floor: { type: 'string' } }, ['id']) },
  finish_intake: {
    name: 'finish_intake',
    description: 'Intake is done. Give the brief: building type, floors, and the list of rooms wanted (one entry per room, e.g. bedroom twice for two bedrooms).',
    parameters: obj({ type: { type: 'string', enum: ['villa', 'apartment'] }, floors: { type: 'number' }, rooms: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } }, ['type', 'rooms']),
  },
  get_site: { name: 'get_site', description: 'Get the buildable area, the street edge and the options this plot offers.', parameters: obj({}) },
  allocate_floors: {
    name: 'allocate_floors',
    description: 'Two floors: decide which rooms go to the UPPER floor, before zoning. Send the upper-floor room kinds, one entry per room; everything else stays on the ground floor. The stairs are on both floors already, leave them out. Saudi custom (default, not a code rule): bedrooms and the maid room upstairs, with a small bathroom next to the maid room; majlis, living, kitchen, dining and the driver room stay on the ground floor.',
    parameters: obj({ upper: { type: 'array', items: { type: 'string' } } }, ['upper']),
  },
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
  move_room: {
    name: 'move_room',
    description: 'Move one whole room by dx, dz metres (the last rooms you sent are the base). Use it to fix an overlap or a gap with one small call instead of sending every room again. Then the checker runs as usual.',
    parameters: obj({ id: { type: 'string' }, dx: { type: 'number' }, dz: { type: 'number' } }, ['id']),
  },
  resize_room: {
    name: 'resize_room',
    description: 'Move ONE wall of a room: side n (smallest z), s (largest z), w (smallest x) or e (largest x), by delta metres, positive = outward (the room grows). Neighbour corners on that wall move with it unless with_neighbours is false, so shared walls stay identical. Then the checker runs as usual.',
    parameters: obj({ id: { type: 'string' }, side: { type: 'string', enum: ['n', 's', 'e', 'w'] }, delta: { type: 'number' }, with_neighbours: { type: 'boolean' } }, ['id', 'side', 'delta']),
  },
  set_stair_layout: {
    name: 'set_stair_layout',
    description: 'Choose the stair shape for the stair hall: straight, l or u (turn: left or right, default left). Fit is checked against the hall with defaults (list_elements has them); these are defaults, not code. The code picks a shape from the hall when you do not call this.',
    parameters: obj({ layout: { type: 'string', enum: ['straight', 'l', 'u'] }, turn: { type: 'string', enum: ['left', 'right'] } }, ['layout']),
  },
  render_plan: { name: 'render_plan', description: 'Draw the verified plan on the grid. Takes no arguments: the last verified dimensions are used.', parameters: obj({}) },
  go_back: { name: 'go_back', description: 'Step back to an earlier level when the current one cannot work (for example a zone is too small for its rooms).', parameters: obj({ level: { type: 'string', enum: ['zones', 'rooms', 'coords'] }, reason: { type: 'string' } }, ['level']) },
}

export const LEVEL_TOOLS: Record<Level, string[]> = {
  intake: ['ask_user_question', 'load_skill', 'finish_intake'],
  zones: ['ask_user_question', 'get_site', 'list_elements', 'list_references', 'load_reference', 'allocate_floors', 'set_zones'],
  rooms: ['ask_user_question', 'list_elements', 'propose_rooms', 'go_back'],
  coords: ['list_elements', 'propose_coordinates', 'move_room', 'resize_room', 'set_stair_layout', 'check_geometry', 'go_back'],
  dims: ['list_elements', 'submit_dimensions', 'move_room', 'resize_room', 'set_stair_layout', 'check_geometry', 'render_plan', 'go_back'],
  done: [],
}
export const toolsFor = (level: Level): ToolSpec[] => LEVEL_TOOLS[level].filter((n) => referencesEnabled() || !n.endsWith('_references') && n !== 'load_reference').map((n) => TOOL_SPECS[n]!)

const LEVEL_PROMPT: Record<Level, string> = {
  intake: 'LEVEL 1 of 5 INTAKE. Learn what the user needs. Ask short questions with ask_user_question only for what you cannot infer. Then load_skill (villa or apartment) and call finish_intake with the brief.',
  zones: 'LEVEL 2 of 5 ZONES. Divide the buildable area into zones first, rows from the street to the back, no dimensions. Call get_site, then set_zones. Ask the user only if get_site lists a real option.',
  rooms: 'LEVEL 3 of 5 ROOMS. Put every room of the brief inside a zone with propose_rooms. No coordinates yet.',
  coords: 'LEVEL 4 of 5 COORDINATES. Give approximate corner points for each room inside its zone with propose_coordinates. The checker returns overlaps, sizes and gaps. To fix one, call move_room or resize_room (one small call, the rest stays as you sent it), or send the rooms again.',
  dims: 'LEVEL 5 of 5 DIMENSIONS. Give exact corner points in metres (cm precision) with submit_dimensions. Shared walls must use identical numbers. When it passes, call render_plan.',
  done: 'Design finished.',
}
/** everything the agent can use, in one short block (agent-dev-69): tools by level, skills, references */
const ALL_TOOLS_LINE = [
  'EVERYTHING YOU CAN USE (the tools offered each turn depend on the level):',
  ...(['intake', 'zones', 'rooms', 'coords', 'dims'] as const).map((l) => `${l}: ${LEVEL_TOOLS[l].join(', ')}`),
  'Elements (list_elements): every room kind and the stair shapes, with WHERE each goes and WHY; each rule is labeled preference / guidance / verified (none verified today, so never call a plan code-compliant).',
  `Skills (load_skill by name; each teaches ONE technique of design or distribution): ${skillCatalogText()}. Load any of them whenever you need it. References (list_references, load_reference): real plans drawn by hand; look at them first and follow the closest one for proportion, room order and what touches what, but never copy it. Rooms need not be right-angled unless the checker says so. All sizes and rules in the skills are defaults.`,
].join('\n')

export const systemFor = (st: State): string =>
  [
    'You are Sanad, the design agent of Planify. Work coarse to fine, one level at a time. Reply with exactly ONE tool call per turn and no other text.',
    st.auto && st.level === 'zones'
      ? 'LEVEL 2 of 5 ZONES. Divide the buildable area into zones first, rows from the street to the back, no dimensions. The plot is in the first message. Call set_zones. Ask the user only if the plot lists a real option.'
      : LEVEL_PROMPT[st.level],
    st.level === 'zones' && st.brief?.upperRooms?.length
      ? `TWO FLOORS. This run designs the GROUND floor; the upper floor is designed right after it. Default split (Saudi custom, a default not a code rule): UPPER = ${st.brief.upperRooms.join(', ')}; GROUND = ${st.brief.rooms.join(', ')}. You may change the split with allocate_floors BEFORE set_zones; the maid room and the bedrooms belong upstairs, with a small bathroom beside the maid room.`
      : '',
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
  if (/(majlis|entrance|reception|driver|guest|diwan|lobby|hall|foyer)/.test(s)) return 'front'
  if (/(bed|bath|master|dress|wc|toilet|nursery)/.test(s)) return 'back'
  return 'mid'
}
/** target area (m2) of a room for code placement: its numeric size, else its size class from CONFIG.pack.areaBySize */
const targetM2 = (r: RoomDef) => (typeof r.size === 'number' ? Math.max(1, r.size) : CONFIG.pack.areaBySize[r.size ?? 'medium'] ?? CONFIG.pack.areaBySize.medium)
/** usual upper area (m2) by kind (defaults in design-layout.SIZE_RANGE); kinds not listed have no cap */
const capOf = (r: RoomDef) => SIZE_RANGE[kindOf(r.kind)]?.[1] ?? Number.POSITIVE_INFINITY

/** agent-dev-88: per-room area shares (m2) inside a zone. Proportional to target sizes, but no room grows past its usual cap
 *  while another is under target; leftover after every cap goes to the habitable rooms so no unassigned hole appears
 *  (layoutReport then flags the oversize). */
const zoneShares = (mine: RoomDef[], zoneArea: number): number[] => {
  const targets = mine.map(targetM2)
  const tsum = targets.reduce((a, b) => a + b, 0) || 1
  const shares = targets.map((t) => (t / tsum) * zoneArea)
  const caps = mine.map(capOf)
  for (let iter = 0; iter < 4; iter++) {
    const excess = shares.reduce((a, s, i) => a + Math.max(0, s - caps[i]!), 0)
    if (excess < 0.25) break
    for (let i = 0; i < shares.length; i++) shares[i] = Math.min(shares[i]!, caps[i]!)
    const room = shares.reduce((a, s, i) => a + (s < caps[i]! - 0.01 ? s : 0), 0)
    if (room <= 0.01) break
    const k = (room + excess) / room
    for (let i = 0; i < shares.length; i++) if (shares[i]! < caps[i]! - 0.01) shares[i] = shares[i]! * k
  }
  const total = shares.reduce((a, b) => a + b, 0)
  if (total < zoneArea - 0.25) {
    const relax = mine.map((r, i) => (NEEDS_WINDOW.has(kindOf(r.kind)) ? i : -1)).filter((i) => i >= 0)
    const pool = relax.length ? relax : mine.map((_, i) => i)
    const base = pool.reduce((a, i) => a + shares[i]!, 0) || 1
    for (const i of pool) shares[i] = shares[i]! + ((zoneArea - total) * shares[i]!) / base
  }
  return shares
}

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
  const rooms = brief.rooms.map((k) => {
    const kind = kindOf(k)
    count[kind] = (count[kind] ?? 0) + 1
    const g = kindGroup(kind)
    return { id: `${kind}_${count[kind]}`, kind, zone: g === 'front' ? front : g === 'back' ? back : mid, size: sizeByKind(kind) }
  })
  // off by default: on concave and slanted plots it cost 2.3 harness points (gaps, unreachable rooms). NEXT_PUBLIC_PLANIFY_FOLD=1 turns it on.
  return typeof process !== 'undefined' && process.env.NEXT_PUBLIC_PLANIFY_FOLD === '1' ? foldThinZones(rooms, zones) : rooms
}

/** agent-dev-76: a zone whose rooms need far less than the zone holds (one bathroom alone in a 105 m2 back zone) would give them the whole zone.
 *  Its rooms move to the neighbouring zone, the empty zone is then dropped and the rest re-cut by packZones. */
function foldThinZones(rooms: RoomDef[], zones: ZonePoly[]): RoomDef[] {
  if (zones.length < 2) return rooms
  const A = CONFIG.pack.areaBySize
  const need = (r: RoomDef) => (typeof r.size === 'number' ? r.size : r.size === 'small' ? A.small : r.size === 'large' ? A.large : A.medium)
  const out = rooms.map((r) => ({ ...r }))
  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i]!
    const mine = out.filter((r) => r.zone === z.id)
    if (!mine.length) continue
    const have = Math.abs(z.polygon.reduce((a, p, k) => { const q = z.polygon[(k + 1) % z.polygon.length]!; return a + p[0] * q[1] - q[0] * p[1] }, 0) / 2)
    const want = mine.reduce((a, r) => a + need(r), 0)
    if (have > 0 && want < have * 0.25 && mine.length <= 2) {
      const to = (i > 0 ? zones[i - 1] : zones[i + 1])!.id
      for (const r of mine) r.zone = to
    }
  }
  return out
}
/* agent-dev-84: strips follow the zone, not the world axes. On a turned plot (diamond, trapezoid) cutting along world x/z
 * sliced zones into corner slivers that no hall could reach (11 unreachable rooms on diamond-45). Cut along the zone's own
 * long axis instead: rotate the polygon into the zone frame, strip it there, rotate back. Rotation keeps area, so shares hold. */
const rotP = (p: Pt, c: number, s: number): Pt => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]
const unrotP = (p: Pt, c: number, s: number): Pt => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]
/** unit vector along the zone's longest edge */
function principalDir(poly: Pt[]): Pt {
  let best: Pt = [1, 0]
  let bl = -1
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const l = Math.hypot(dx, dz)
    if (l > bl) { bl = l; best = [dx / l, dz / l] }
  }
  return best
}

/** last resort for coordinates: cut each zone into strips by room weight, then snap to a 1 cm grid */
export function seedCoordinates(zones: ZonePoly[], rooms: RoomDef[], fixed?: GRoom): GRoom[] {
  const out: GRoom[] = []
  // agent-dev-80: on the ground floor the stair hall is a compact block in a corner of its zone, never a thin strip across it
  const stairDef = rooms.find((r) => kindOf(r.kind) === 'stairs')
  let own: GRoom | undefined = fixed
  if (!fixed && stairDef && compactStairsOn()) {
    const z = zones.find((q) => q.id === stairDef.zone)
    if (z && z.polygon.length >= 3) own = compactStairs(z.polygon, zones, stairDef)
  }
  const isFixed = (r: RoomDef) => !!own && kindOf(r.kind) === 'stairs'
  for (const z of zones) {
    const mine = rooms.filter((r) => r.zone === z.id && !isFixed(r))
    if (!mine.length || z.polygon.length < 3) continue
    const axis = principalDir(z.polygon)
    const rp = z.polygon.map((p) => rotP(p, axis[0], axis[1]))
    const b = bbox(rp)
    const d: Pt = b.maxX - b.minX >= b.maxZ - b.minZ ? [1, 0] : [0, 1]
    const pieces = sliceByArea(rp, d, zoneShares(mine, Math.abs(area(rp))))
    mine.forEach((r, i) => out.push({ id: r.id, kind: r.kind, polygon: pieces[i]!.map((p) => unrotP(p, axis[0], axis[1])) }))
  }
  const placed = own ? repairGeometry(withFixedStairs(out, own, rooms.find(isFixed)), { grid: 0.01 }).rooms : repairGeometry(out, { grid: 0.01 }).rooms
  return ensureAllRooms(placed, rooms).rooms
}

/** agent-dev-88: every requested room must exist on the floor. A room lost to stair cutting or site clipping is
 *  re-seeded by splitting the room furthest above its target size (same zone first, never the stairs); when nothing
 *  has spare area the note says so instead of dropping the room silently. */
export function ensureAllRooms(rooms: GRoom[], defs: RoomDef[]): { rooms: GRoom[]; notes: string[] } {
  const notes: string[] = []
  const out = rooms.map((r) => ({ ...r }))
  for (const def of defs) {
    if (out.some((r) => r.id === def.id)) continue
    const target = targetM2(def)
    const pick = (zoneOnly: boolean): number => {
      let best = -1
      let bestSpare = Math.max(4, target)
      out.forEach((r, i) => {
        const d = defs.find((x) => x.id === r.id)
        if (!d || kindOf(d.kind) === 'stairs') return
        if (zoneOnly && d.zone !== def.zone) return
        const s = Math.abs(area(r.polygon)) - targetM2(d)
        if (s > bestSpare) { best = i; bestSpare = s }
      })
      return best
    }
    const inZone = pick(true)
    const donor = inZone >= 0 ? inZone : pick(false)
    if (donor < 0) { notes.push(`room ${def.id} (${def.kind}) is missing and no room has spare area to re-place it`); continue }
    const d = out[donor]!
    const axis = principalDir(d.polygon)
    const rp = d.polygon.map((p) => rotP(p, axis[0], axis[1]))
    const da = Math.abs(area(rp))
    const take = Math.min(target, da / 2)
    const b = bbox(rp)
    const dir: Pt = b.maxX - b.minX >= b.maxZ - b.minZ ? [1, 0] : [0, 1]
    const parts = sliceByArea(rp, dir, [da - take, take])
    if (parts.length < 2 || parts.some((p) => p.length < 3)) { notes.push(`room ${def.id} (${def.kind}) is missing and could not be split out of ${d.id}`); continue }
    d.polygon = parts[0]!.map((p) => unrotP(p, axis[0], axis[1]))
    out.push({ id: def.id, kind: def.kind, polygon: parts[parts.length - 1]!.map((p) => unrotP(p, axis[0], axis[1])) })
    notes.push(`re-placed missing room ${def.id} (${def.kind}) by splitting ${d.id}`)
  }
  return { rooms: out, notes }
}

const compactStairsOn = (): boolean => !(typeof process !== 'undefined' && process.env.NEXT_PUBLIC_PLANIFY_STAIRS === '0')

/** a 3.0 m wide block of about 12 m2 in the corner of the zone that is nearest the middle of all zones, cut to the zone */
function compactStairs(zone: Pt[], zones: ZonePoly[], def: RoomDef): GRoom | undefined {
  const b = bbox(zone)
  const allPts = zones.flatMap((q) => q.polygon)
  const cx = allPts.reduce((a, p) => a + p[0], 0) / (allPts.length || 1)
  const cz = allPts.reduce((a, p) => a + p[1], 0) / (allPts.length || 1)
  const w = 3
  const h = 4
  const alongX = b.maxX - b.minX >= b.maxZ - b.minZ
  const [dx, dz] = alongX ? [w, h] : [h, w]
  const corners: Pt[] = [[b.minX, b.minZ], [b.maxX - dx, b.minZ], [b.maxX - dx, b.maxZ - dz], [b.minX, b.maxZ - dz]]
  const ranked = corners.map((c) => ({ c, d: Math.hypot(c[0] + dx / 2 - cx, c[1] + dz / 2 - cz) })).sort((p, q) => p.d - q.d)
  for (const { c } of ranked) {
    const rect: [number, number][] = [[c[0], c[1]], [c[0] + dx, c[1]], [c[0] + dx, c[1] + dz], [c[0], c[1] + dz]]
    try {
      const res = polygonClipping.intersection([[rect]], [[zone.map((p) => [p[0], p[1]] as [number, number])]])
      let best: Pt[] | null = null
      let bestA = 0
      for (const poly of res) {
        const r = (poly[0] ?? []).slice(0, -1) as Pt[]
        const a = r.length >= 3 ? Math.abs(area(r)) : 0
        if (a > bestA) { bestA = a; best = r }
      }
      // only a (nearly) whole block counts: a sliver of the zone is not a stair hall
      if (best && bestA >= 0.85 * w * h) return { id: def.id, kind: def.kind, polygon: best.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as Pt), stairLayout: defaultStairShape(dx, dz) }
    } catch {
      // try the next corner
    }
  }
  return undefined
}

/** agent-dev-80: the upper-floor stair hall keeps the ground-floor polygon exactly. Other rooms give up the part it covers. */
function withFixedStairs(rooms: GRoom[], fixed: GRoom, def?: RoomDef): GRoom[] {
  const ring = fixed.polygon.map((p) => [p[0], p[1]] as [number, number])
  const out: GRoom[] = []
  for (const r of rooms) {
    if (intersectionArea(r.polygon, fixed.polygon) < 0.01) { out.push(r); continue }
    try {
      const res = polygonClipping.difference([[r.polygon.map((p) => [p[0], p[1]] as [number, number])]], [[ring]])
      let best: Pt[] | null = null
      let bestA = 0
      for (const poly of res) {
        const rr = (poly[0] ?? []).slice(0, -1) as Pt[]
        const ar = rr.length >= 3 ? Math.abs(area(rr)) : 0
        if (ar > bestA) { bestA = ar; best = rr }
      }
      if (best && bestA >= 1) out.push({ ...r, polygon: best })
    } catch {
      out.push(r)
    }
  }
  out.push({ id: def?.id ?? fixed.id, kind: def?.kind ?? fixed.kind ?? 'stairs', polygon: fixed.polygon })
  return out
}

/** agent-dev-80: upper-floor fallback. The stair hall and the landing hall go to the zone that holds the fixed stairs; every other room goes
 *  to the zone with the most free area, so no zone is left with one or two rooms and a huge share. */
function spreadUpperRooms(rooms: RoomDef[], zones: ZonePoly[], fixed: GRoom): RoomDef[] {
  if (zones.length < 2) return rooms
  const c: Pt = [fixed.polygon.reduce((a, p) => a + p[0], 0) / fixed.polygon.length, fixed.polygon.reduce((a, p) => a + p[1], 0) / fixed.polygon.length]
  const zs = zones.find((z) => pointInPoly(c, z.polygon)) ?? zones[Math.floor(zones.length / 2)]!
  const A = CONFIG.pack.areaBySize
  const need = (r: RoomDef) => (typeof r.size === 'number' ? r.size : r.size === 'small' ? A.small : r.size === 'large' ? A.large : A.medium)
  const load = new Map(zones.map((z) => [z.id, 0]))
  const areaOf = new Map(zones.map((z) => [z.id, Math.max(1, Math.abs(area(z.polygon)))]))
  const out = rooms.map((r) => ({ ...r }))
  const pin = out.filter((r) => /^(stairs|hall)/.test(kindOf(r.kind)))
  for (const r of pin) { r.zone = zs.id; load.set(zs.id, (load.get(zs.id) ?? 0) + need(r)) }
  for (const r of out.filter((x) => !pin.includes(x)).sort((a, b) => need(b) - need(a))) {
    const z = [...zones].sort((a, b) => (load.get(a.id)! / areaOf.get(a.id)!) - (load.get(b.id)! / areaOf.get(b.id)!))[0]!
    r.zone = z.id
    load.set(z.id, (load.get(z.id) ?? 0) + need(r))
  }
  return out
}

/** the packed-room list for an upper floor needs no extra step: see takeOver */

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

/** agent-dev-82: a room that pokes out of the plot by under 0.5 m2 is cut back by code, never sent to the model as an error */
export function clipSmallOvershoot(rooms: GRoom[], site: Pt[], maxArea = 0.5): GRoom[] {
  if (site.length < 3) return rooms
  return rooms.map((r) => {
    try {
      const out = Math.abs(area(r.polygon)) - intersectionArea(r.polygon, site)
      if (out <= 1e-6 || out >= maxArea) return r
      return clipToSite([r], site)[0] ?? r
    } catch {
      return r
    }
  })
}

function geometryJudge(st: State, ctx: Ctx, rooms0: GRoom[], grid: boolean) {
  const rooms = clipSmallOvershoot(rooms0, ctx.site.buildable)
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



/** agent-dev-95: the geometry audit runs on every verified floor, model path and fallback path alike */
/** agent-dev-97: the room kinds propose_rooms accepts without asking: the element catalog plus the stair hall.
 *  A kind the user himself asked for in the brief is always allowed (it arrives through intake). */
const KNOWN_KINDS = new Set([...ELEMENT_CATALOG.map((e) => e.kind), 'stairs'])

function auditVerified(st: State, ctx: Ctx): void {
  if (auditOff() || !st.verified) return
  const res = auditFloor(st.verified, ctx.site.buildable, { site: ctx.site, upper: !!ctx.fixedStairs })
  st.verified = res.rooms
  const left = res.issues.filter((i) => !i.fixed)
  if (res.issues.length) ctx.log?.(`audit: ${res.issues.map((i) => `${i.job} ${i.room} ${i.detail}${i.fixed ? ' (fixed)' : ' (LEFT)'}`).join(' | ')}`)
  ctx.onStep?.({ kind: 'code', what: 'geometry', ok: left.length === 0, note: res.issues.length ? `audit: ${res.issues.length - left.length} fixed${left.length ? `, ${left.length} left` : ''}` : 'audit: clean' })
}

/** agent-dev-90: the stair hall carries the chosen shape (the model's set_stair_layout wins; otherwise code picks by hall shape).
 *  agent-dev-97: a hall that fits no shape at all is said out loud with the exact grow, never silently drawn wrong. */
function applyStairChoice(st: State, ctx?: Ctx): void {
  if (!st.verified) return
  const hall = st.verified.find((r) => kindOf(r.kind ?? '') === 'stairs')
  if (!hall) return
  if (st.stairChoice) { hall.stairLayout = st.stairChoice.layout; hall.stairTurn = st.stairChoice.turn }
  const xs = hall.polygon.map((q) => q[0])
  const zs = hall.polygon.map((q) => q[1])
  const w = Math.max(...xs) - Math.min(...xs)
  const d = Math.max(...zs) - Math.min(...zs)
  if (!hall.stairLayout) hall.stairLayout = defaultStairShape(w, d)
  if (ctx && !stairShapeFits(hall.stairLayout, w, d)) ctx.onStep?.({ kind: 'code', what: 'openings', ok: false, note: stairFitHint(w, d) })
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
    case 'list_elements':
      return good({ elements: elementCatalogText() })
    case 'allocate_floors': {
      if (lv !== 'zones') return bad('not available at this level.')
      const up0 = st.brief?.upperRooms
      if (!st.brief || !up0?.length) return bad('this house has one floor; there is nothing to distribute.')
      const want = Array.isArray(a.upper) ? (a.upper as unknown[]).map((x) => kindOf(String(x))).filter(Boolean) : []
      if (!want.length) return bad('allocate_floors needs upper: the room kinds for the upper floor, one entry per room (e.g. ["bedroom","bedroom","bathroom","maid_room"]).')
      if (want.includes('stairs')) return bad('the stairs are on both floors already; leave them out of the list.')
      const full = [...st.brief.rooms, ...up0.map(kindOf).filter((k) => k !== 'stairs')]
      const GROUND_ONLY = ['majlis', 'living', 'family_living', 'kitchen', 'dining', 'guest_toilet', 'driver_room', 'guest_entrance']
      const badUp = want.filter((k) => GROUND_ONLY.includes(k))
      if (badUp.length) return bad(`${badUp.join(', ')} stay on the ground floor (reception and service). The upper floor is for bedrooms, bathrooms, the maid room and quiet rooms.`)
      if (full.includes('maid_room') && !want.includes('maid_room')) return bad('Saudi custom (a default, not a code rule): the maid room goes on the upper floor, with a small bathroom next to it. Put maid_room in the upper list.')
      if (want.includes('maid_room') && !want.includes('bathroom')) return bad('the maid room needs a small bathroom beside it upstairs: keep at least one bathroom in the upper list.')
      // a landing hall upstairs whenever the default split had one
      const upper = [...want]
      if (!upper.includes('hall') && up0.map(kindOf).includes('hall')) upper.push('hall')
      const rest = [...full]
      for (const k of upper) rest.splice(rest.indexOf(k), 1)
      upper.push('stairs')
      st.brief = { ...st.brief, rooms: rest, upperRooms: upper }
      ctx.onStep?.({ kind: 'code', what: 'floors', ok: true, note: `upper: ${upper.join(', ')}` })
      return good({ ground: rest, upper, note: 'The ground floor is designed now with the ground rooms; the upper floor is designed right after it with the upper rooms.' })
    }
    case 'load_skill': {
      const name = String(a.name ?? '')
      const text = ctx.loadSkill(name)
      if (!text) return bad(`unknown skill "${name}". Skills: ${SKILL_INDEX.map((x) => x.name).join(', ')}.`)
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
      const briefKinds = new Set((st.brief?.rooms ?? []).map((k) => kindOf(k)))
      for (const r of list) {
        const id = typeof r?.id === 'string' ? r.id : ''
        if (!id || ids.has(id)) return bad(`room ids must be unique and non-empty (problem: "${id}").`)
        ids.add(id)
        if (!zoneIds.has(r.zone)) return bad(`room ${id}: zone "${r.zone}" does not exist. Zones: ${[...zoneIds].join(', ')}.`)
        const k = kindOf(String(r.kind ?? id))
        if (!KNOWN_KINDS.has(k) && !briefKinds.has(k)) return bad(`room ${id}: unknown kind "${String(r.kind ?? id)}". Call list_elements to see every element kind with its Arabic name, then use its exact kind. If the user asked for this room by name, it is already in the brief; check the spelling.`)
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
      // Re-cut the zones to the rooms so nothing is left as a hole; the model gets the new zone polygons.
      let recut: { id: string; area: number; polygon: number[][] }[] | undefined
      if (CONFIG.pack.packZones && st.zones?.length && st.zonePolys.some((z) => !rooms.some((r) => r.zone === z.id))) {
        // only when a zone has no rooms (that is what leaves a hole); a plan that uses every zone keeps its zones as the model saw them
        const pk = packZones(ctx.site, st.zones, rooms)
        if (pk.zonePolys.every((p) => p.polygon.length >= 3 && area(p.polygon) >= 1)) {
          st.zones = pk.rows
          st.zonePolys = pk.zonePolys
          recut = pk.zonePolys.map((p) => ({ id: p.id, area: r2(area(p.polygon)), polygon: p.polygon.map((q) => [r2(q[0]), r2(q[1])]) }))
          ctx.onStep?.({ kind: 'code', what: 'rooms', ok: true, note: 'code re-cut the zones to fit the rooms, no gaps' })
        }
      }
      return good({ next: 'coords', rooms: rooms.length, ...(recut ? { zones: recut, zonesNote: 'Zones were re-cut by code to fit your rooms and now fill the whole plot. Draw each room inside its zone polygon here, not the earlier one.' } : {}), ids: rooms.map((r) => `${r.id} (${r.kind}, zone ${r.zone})`), ...(added.length ? { note: `Code added the rooms you left out: ${added.join(', ')}. Use these ids in the next level.` } : {}) })
    }
    case 'check_geometry': {
      const r = readRoomsGeometry(a)
      if ('error' in r) return bad(r.error)
      const j = geometryJudge(st, ctx, r.rooms, false)
      ctx.onStep?.({ kind: 'code', what: 'geometry', ok: j.ok, note: j.ok ? j.note : j.report })
      return j.ok ? good({ ok: true, note: j.note || 'no overlaps, no gaps, sizes sane' }) : good({ ok: false, report: j.report, stats: j.res.stats })
    }
    case 'move_room':
    case 'resize_room': {
      if (lv !== 'coords' && lv !== 'dims') return bad('not available at this level.')
      const base = st.work ?? st.coords
      if (!base.length) return bad(`${call.name} needs rooms first: send them with ${lv === 'dims' ? 'submit_dimensions' : 'propose_coordinates'}.`)
      const ed = call.name === 'move_room' ? moveRoom(base, a) : resizeRoom(base, a)
      if ('error' in ed) return bad(ed.error)
      ctx.onStep?.({ kind: 'code', what: 'geometry', ok: true, note: ed.note })
      return execTool(st, { name: lv === 'dims' ? 'submit_dimensions' : 'propose_coordinates', args: { rooms: ed.rooms.map((x) => ({ id: x.id, points: x.polygon })) } }, ctx)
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
      st.work = r.rooms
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
      if (ctx.fixedStairs) {
        const s = withKind.find((x) => kindOf(x.kind ?? '') === 'stairs')
        if (s) {
          const a = bbox(s.polygon)
          const f = bbox(ctx.fixedStairs.polygon)
          if (Math.max(Math.abs(a.minX - f.minX), Math.abs(a.maxX - f.maxX), Math.abs(a.minZ - f.minZ), Math.abs(a.maxZ - f.maxZ)) > 0.3) {
            const stuck = failRound(st, lv, cap)
            return { ok: false, counted: true, error: `The stair hall must stay where the ground floor has it: x from ${r2(f.minX)} to ${r2(f.maxX)}, z from ${r2(f.minZ)} to ${r2(f.maxZ)}. Put ${s.id} there and build the other rooms around it.${stuck ? '\nRound limit reached: code will take over.' : ''}` }
          }
        }
      }
      if (!final && ctx.accessCheck) {
        const access = ctx.accessCheck(withKind)
        ctx.onStep?.({ kind: 'code', what: 'access', ok: !access, ...(access ? { note: access } : {}) })
        if (access) {
          const stuck = failRound(st, lv, cap)
          return { ok: false, counted: true, error: `${access}${stuck ? '\nRound limit reached: code will take over.' : ''}` }
        }
      }
      if (final) {
        st.verified = healOverlaps(weldRooms(clipToSite(withKind, ctx.site.buildable)))
    auditVerified(st, ctx)
    applyStairChoice(st, ctx)
        // agent-dev-88: clipping to the plot may have dropped a room; put it back before anything renders.
        // A re-placed room is re-welded and re-healed so its fresh edges cannot leave slivers against the neighbours.
        const ensured = ensureAllRooms(st.verified, st.rooms)
        if (ensured.notes.length) {
          ctx.onStep?.({ kind: 'code', what: 'rooms', ok: true, note: ensured.notes.join('; ') })
          st.verified = healOverlaps(simplifyRooms(weldRooms(ensured.rooms)))
        } else st.verified = ensured.rooms
    auditVerified(st, ctx)
    applyStairChoice(st, ctx)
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
          st.verified = healOverlaps(weldRooms(clipToSite(grid.rooms.map((x) => ({ ...x, kind: withKind.find((d) => d.id === x.id)?.kind ?? x.kind })), ctx.site.buildable)))
    auditVerified(st, ctx)
    applyStairChoice(st, ctx)
          ctx.onStep?.({ kind: 'code', what: 'geometry', ok: true, note: 'dimensions snapped to 1 cm by code' })
          if (ctx.autoRender) await ctx.render(st.verified)
          st.level = ctx.autoRender ? 'done' : 'dims'
          return good({ ok: true, next: st.level, note: `${j.note} Snapped to 1 cm by code.`.trim() })
        }
      }
      st.level = 'dims'
      return good({ ok: true, next: 'dims', note: j.note, rooms: withKind.map((x) => ({ id: x.id, points: x.polygon.map((q) => [r2(q[0]), r2(q[1])]) })) })
    }
    case 'set_stair_layout': {
      if (lv !== 'coords' && lv !== 'dims') return bad('not available at this level.')
      const layout = a.layout === 'l' || a.layout === 'u' ? (a.layout as 'l' | 'u') : 'straight'
      const turn = a.turn === 'right' ? 'right' : 'left'
      const hall = (st.verified ?? st.coords ?? []).find((r) => kindOf(r.kind ?? '') === 'stairs') ?? st.coords.find((r) => kindOf(r.kind ?? '') === 'stairs')
      if (!hall && !st.rooms.some((r) => kindOf(r.kind) === 'stairs')) return bad('this plan has no stair hall yet. Place the stairs first.')
      if (hall) {
        const xs = hall.polygon.map((q) => q[0])
        const zs = hall.polygon.map((q) => q[1])
        const w = Math.max(...xs) - Math.min(...xs)
        const d = Math.max(...zs) - Math.min(...zs)
        if (!stairShapeFits(layout, w, d)) {
          const fits = (['straight', 'l', 'u'] as const).filter((s) => s !== layout && stairShapeFits(s, w, d))
          return bad(`a ${layout === 'l' ? 'L' : layout === 'u' ? 'U' : 'straight'} stair does not fit this hall (${w.toFixed(1)} x ${d.toFixed(1)} m) with the usual defaults. ${fits.length ? `It fits: ${fits.join(', ')}.` : stairFitHint(w, d)}`)
        }
      }
      st.stairChoice = { layout, turn }
      ctx.onStep?.({ kind: 'code', what: 'openings', ok: true, note: `${layout}${layout === 'straight' ? '' : ` ${turn}`}` })
      return good({ layout, turn, note: 'The stair shape is a design choice, not a code rule; the user can change it. It is drawn when the plan renders.' })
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
    if (ctx.fixedStairs) st.rooms = spreadUpperRooms(st.rooms, st.zonePolys, ctx.fixedStairs)
    // agent-dev-88: re-balance zone shares by the rooms' target sizes when a zone is empty or when a zone is far
    // bigger than everything in it can ever need (a lone bathroom claiming a third of the plot and becoming 98 m2).
    // Rectangular plots only: re-cutting the frame of an angled plot can make its geometry worse than the ballooning.
    const bloated = isRect(ctx.site.buildable) && st.zonePolys.some((z) => {
      const mine = st.rooms.filter((r) => r.zone === z.id)
      if (!mine.length) return false
      const need = mine.reduce((s, r) => s + Math.min(targetM2(r), capOf(r)), 0)
      return Math.abs(area(z.polygon)) > Math.max(20, need * 2.5)
    })
    if (CONFIG.pack.packZones && st.zones?.length && (st.zonePolys.some((z) => !st.rooms.some((r) => r.zone === z.id)) || bloated)) {
      const pk = packZones(ctx.site, st.zones, st.rooms)
      if (pk.zonePolys.every((p) => p.polygon.length >= 3 && area(p.polygon) >= 1)) {
        st.zones = pk.rows
        st.zonePolys = pk.zonePolys
      }
    }
    st.level = 'coords'
  } else if (lv === 'coords') {
    st.coords = seedCoordinates(st.zonePolys, st.rooms, ctx.fixedStairs)
    st.level = 'dims'
  } else if (lv === 'dims') {
    const rooms = st.coords.length ? st.coords : seedCoordinates(st.zonePolys, st.rooms, ctx.fixedStairs)
    const healed = healOverlaps(simplifyRooms(weldRooms(clipToSite(repairGeometry(rooms, { site: ctx.site.buildable, grid: 0.01 }).rooms, ctx.site.buildable))))
    // agent-dev-88: nothing from the brief may vanish on the way to a render
    const ensured = ensureAllRooms(healed, st.rooms)
    if (ensured.notes.length) ctx.onStep?.({ kind: 'code', what: 'rooms', ok: true, note: ensured.notes.join('; ') })
    // agent-dev-86: ground floor only, no-op when the plan already connects: grow the hall into a neighbour when a slanted zone boundary left rooms without a door wall
    st.verified = ctx.fixedStairs ? ensured.rooms : clipToSite(connectHall(ensured.rooms, ctx.site), ctx.site.buildable)
    auditVerified(st, ctx)
    applyStairChoice(st, ctx)
    // agent-dev-88: flag rooms far above their usual size (defaults in design-layout.SIZE_RANGE) instead of hiding where the extra area went
    const over = st.verified.filter((r) => { const c = SIZE_RANGE[kindOf(r.kind ?? '')]?.[1]; return c && Math.abs(area(r.polygon)) > c * 1.5 }).map((r) => `${r.id} ${Math.round(Math.abs(area(r.polygon)))} m2`)
    if (over.length) ctx.onStep?.({ kind: 'code', what: 'limits', ok: false, note: `bigger than usual: ${over.join(', ')} (extra plot area went to them)` })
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
  if (ctx.fixedStairs) {
    const f = bbox(ctx.fixedStairs.polygon)
    st.messages.push({ role: 'user', content: `This run designs the UPPER floor. The plot above is the ground-floor outline. The stair hall is FIXED, keep it exactly: x from ${r2(f.minX)} to ${r2(f.maxX)}, z from ${r2(f.minZ)} to ${r2(f.maxZ)}. Every room is reached from the stair hall or from a hall next to it (no street door upstairs).` })
  }
}

/** a provider-side failure worth retrying (not our prompt's fault) */
export const isTransient = (m: string): boolean => /server_error|timeout|timed out|rate.?limit|429|\b5\d\d\b|overload|unavailable|network|fetch failed|ECONN|ETIMEDOUT|temporar/i.test(m)

/** agent-dev-76: the final guarantee that no room leaves the buildable plot. A room that sticks out is cut to its part inside
 *  (the biggest piece); a room with less than 1 m2 inside is dropped (the caller's checks then report it missing). */
export function clipToSite(rooms: GRoom[], site: Pt[]): GRoom[] {
  if (site.length < 3) return rooms
  const out: GRoom[] = []
  for (const r of rooms) {
    const a = Math.abs(area(r.polygon))
    let inside = 0
    try {
      inside = intersectionArea(r.polygon, site)
    } catch {
      out.push(r)
      continue
    }
    if (a - inside < 0.01) { out.push(r); continue }
    try {
      const res = polygonClipping.intersection([[r.polygon.map((p) => [p[0], p[1]] as [number, number])]], [[site.map((p) => [p[0], p[1]] as [number, number])]])
      let best: Pt[] | null = null
      let bestA = 0
      for (const poly of res) {
        const ring = (poly[0] ?? []).slice(0, -1) as Pt[]
        const ar = ring.length >= 3 ? Math.abs(area(ring)) : 0
        if (ar > bestA) { bestA = ar; best = ring }
      }
      if (best && bestA >= 1) out.push({ ...r, polygon: best.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as Pt) })
    } catch {
      out.push(r)
    }
  }
  return out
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
      const msg = e instanceof Error ? e.message : String(e)
      // A server error, timeout or rate limit is the provider's problem, not a bad answer: retry the same step without a strike (bounded), then count it.
      st.apiFails = st.apiFails ?? {}
      st.apiFails[st.level] = (st.apiFails[st.level] ?? 0) + 1
      const transient = isTransient(msg)
      if (!transient || st.apiFails[st.level]! > cap.apiRetries) st.strikes[st.level] = (st.strikes[st.level] ?? 0) + 1
      st.events.push(`model error at ${st.level}: ${msg}`)
      ctx.onStep?.({ kind: 'tool', name: 'reply', ok: false, note: e instanceof Error ? e.message : String(e) })
      // agent-dev-87: wait out the backoff before the retry; his Dec 3 run fell to code for the rest after one 503/429 round
      if (transient && st.apiFails[st.level]! <= cap.apiRetries) {
        const wait = cap.backoffMs[Math.min(st.apiFails[st.level]! - 1, cap.backoffMs.length - 1)] ?? 0
        if (wait > 0) {
          ctx.onStep?.({ kind: 'code', what: 'wait', ok: true, note: `models busy (rate limit or server error), retrying in ${Math.round(wait / 1000)}s` })
          await (ctx.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(wait)
        }
      }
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

import { z } from 'zod'
import { MAX_ROOM_AREA, MIN_ROOM_AREA, type Plan, validatePlan } from './agent-plan'
import { type AuditResult, auditPlan, auditText } from './design-audit'
import { countFacts, featureFacts } from './design-brief'
import { defaultProgram, type Front, solveVariants } from './design-solver'
import { checkDesign, type Kind, MIN_SHARED, sharedWall } from './design-rules'

// The design agent's state and tools (step 7B4, agent loop). Pure module: no server imports.
//
// The MODEL decides the design (brief, rooms and areas, who touches whom, where each room goes,
// what to fix). This file only holds the state and the TOOLS the model calls: they check what the
// model asked for, do the arithmetic (relative placement, grid snapping), and report back. A tool
// never invents a design decision. Nothing here touches the editor scene.
//
// Numbers below (margin, grid, area ranges) are working assumptions, not from a building code.

export const MAX_STEPS = 40
export const MAX_STEPS_TWO_FLOORS = 75
export const RESUME_BONUS = 20
export const maxSteps = (state: { floors?: number; bonus?: number }) => (state.floors === 2 ? MAX_STEPS_TWO_FLOORS : MAX_STEPS) + (state.bonus ?? 0)
export const MARGIN = 1.5 // m kept free inside the lot
export const MAX_COVERAGE = 0.55 // total room area / lot area (walls and hall space need the rest)
const GRID = 0.05
const EPS = 0.01
const MIN_SIDE = 1.2
const MAX_SIDE = 16

export const KINDS = [
  'hall',
  'bath',
  'bed',
  'kitchen',
  'majlis',
  'entrance',
  'dining',
  'living',
  'laundry',
  'store',
  'stair',
  'other',
] as const

// Typical area ranges in m2. Only used to warn; the agent may go outside them with a reason.
export const TYPICAL_AREA: Record<Kind, [number, number]> = {
  hall: [8, 30],
  bath: [4, 9],
  bed: [12, 28],
  kitchen: [10, 20],
  majlis: [18, 36],
  entrance: [5, 12],
  dining: [12, 24],
  living: [18, 36],
  laundry: [4, 8],
  store: [4, 8],
  stair: [6, 14],
  other: [4, 60],
}

export type Stage = 'brief' | 'program' | 'adjacency' | 'placement' | 'review' | 'done'
export type ProgramRoom = { name: string; kind: Kind; target: number }
export type Pair = { a: string; b: string; rule: 'adjacent' | 'apart' }
export type Placed = { x: number; z: number; w: number; d: number }
export type Brief = { bedrooms: number; bathrooms: number; features: string[]; notes: string; floors?: number }
export type FloorDone = { program: ProgramRoom[]; placed: Record<string, Placed>; plan: Plan; score: number }
export type LogEntry = { n: number; stage: Stage; action: string; why: string; ok: boolean; result: string; sig?: string }

export type RunState = {
  runId: string
  message: string
  ar: boolean
  lot: { width: number; depth: number }
  lotSource: 'message' | 'site' | 'assumed'
  front?: Front // the street side of the plot: the public rooms and entrance go there
  hybrid?: boolean // the layout was drawn by the geometry solver right after the programme
  brief: Brief | null
  program: ProgramRoom[] | null
  pairs: Pair[] | null
  placed: Record<string, Placed>
  dirty: boolean // true when the plan changed since the last check_plan
  checks: number
  repairRounds: number
  lastCheck: { score: number; issues: string[] } | null
  log: LogEntry[]
  single?: boolean // after one malformed batch reply the agent goes back to one action per reply
  mode?: 'oneshot' | 'rooms' // oneshot (default): the whole floor is drawn in one call; rooms: room by room fallback
  oneShotFails?: number // one-shot layouts refused because the audit found too many hard errors
  auditRounds?: number // times the audit asked for repairs
  asks?: number // how many times ask_user was used
  qa?: { q: string[]; a: string }[] // the user's answers to the agent's questions
  bonus?: number // extra steps granted by each resume
  rotate?: number // how many times the model order was shifted after a repeated rejection or no answer
  floors?: 1 | 2 // set by set_brief
  floor?: 0 | 1 // 0 = ground (default), 1 = upper
  ground?: FloorDone // the finished ground floor while the upper floor is designed
  upperPlan?: Plan | null
  knowledge?: { title: string; text: string }[] // read-only notes the agent loaded (load_skill, search_reference_layouts)
  calls?: number // model requests used by this run
  stuck: number // consecutive rejected or failed steps
  status: 'running' | 'done' | 'asked' | 'failed'
  questions: string[]
  plan: Plan | null
  failure: string | null
}

export function newRun(opts: {
  runId: string
  message: string
  ar: boolean
  lot: { width: number; depth: number }
  lotSource: RunState['lotSource']
  front?: Front
}): RunState {
  return {
    ...opts,
    brief: null,
    program: null,
    pairs: null,
    placed: {},
    dirty: false,
    checks: 0,
    repairRounds: 0,
    lastCheck: null,
    log: [],
    stuck: 0,
    status: 'running',
    questions: [],
    plan: null,
    failure: null,
  }
}

export function limits(state: RunState): { maxW: number; maxD: number } {
  return { maxW: Math.floor((state.lot.width - 2 * MARGIN) * 20) / 20, maxD: Math.floor((state.lot.depth - 2 * MARGIN) * 20) / 20 }
}

export type Box = { x0: number; z0: number; x1: number; z1: number }

/** Where rooms may go on the current floor: the lot box, or on the upper floor the ground floor's outline. */
export function boxOf(state: RunState): Box {
  const { maxW, maxD } = limits(state)
  if (state.floor === 1 && state.ground) {
    const rects = Object.values(state.ground.placed)
    if (rects.length > 0) {
      return {
        x0: Math.min(...rects.map((r) => r.x)),
        z0: Math.min(...rects.map((r) => r.z)),
        x1: Math.max(...rects.map((r) => r.x + r.w)),
        z1: Math.max(...rects.map((r) => r.z + r.d)),
      }
    }
  }
  return { x0: 0, z0: 0, x1: maxW, z1: maxD }
}

/** The stair room of the ground floor (name and box), when the house has two floors. */
export function groundStair(state: RunState): { room: ProgramRoom; at: Placed } | null {
  if (!state.ground) return null
  const room = state.ground.program.find((r) => r.kind === 'stair')
  const at = room ? state.ground.placed[room.name] : undefined
  return room && at ? { room, at } : null
}

export function unplaced(state: RunState): string[] {
  return (state.program ?? []).map((r) => r.name).filter((n) => !state.placed[n])
}

export function stageOf(state: RunState): Stage {
  if (state.status === 'done') return 'done'
  if (!state.brief) return 'brief'
  if (!state.program) return 'program'
  if (!state.pairs) return 'adjacency'
  return unplaced(state).length > 0 ? 'placement' : 'review'
}

export const KNOWLEDGE_TOOLS = ['load_skill', 'search_reference_layouts'] as const
export const MAX_KNOWLEDGE_CALLS = 6
export const MAX_ASKS = 3
/** Notes the agent must have read before it writes the program. */
export const REQUIRED_NOTES = ['saudi_building_code', 'spatial_planning', 'reference layouts'] as const
export const SKILL_ENUM = ['saudi_building_code', 'spatial_planning'] as const

export const ALLOWED: Record<Stage, string[]> = {
  brief: ['load_skill', 'search_reference_layouts', 'set_brief', 'ask_user'],
  program: ['load_skill', 'search_reference_layouts', 'set_program'],
  adjacency: ['load_skill', 'search_reference_layouts', 'set_adjacency'],
  placement: ['search_reference_layouts', 'place_room', 'move_room', 'resize_room', 'remove_room'],
  review: ['check_plan', 'geometry_audit', 'place_room', 'move_room', 'resize_room', 'remove_room', 'finish'],
  done: [],
}

const ROOM_TOOLS = ['place_room', 'move_room', 'resize_room', 'remove_room']
export const ONE_SHOT_MAX_FAILS = 2
/** A one-shot layout with more hard errors than this is refused. */
export const oneShotLimit = (rooms: number) => Math.max(3, Math.floor(rooms / 3))

/** Tools available now. In placement the model first draws the WHOLE floor with propose_layout; room by room is the fallback. */
export function allowedFor(state: RunState): string[] {
  const stage = stageOf(state)
  if (stage === 'placement') {
    if (state.mode !== 'rooms' && Object.keys(state.placed).length === 0) return ['search_reference_layouts', 'propose_layout']
    return ['search_reference_layouts', ...ROOM_TOOLS, 'geometry_audit']
  }
  return ALLOWED[stage]
}

// ---- action schemas (also the tool schema shown to the model) ----

const name = z.string().trim().min(1).max(60)
const rel = z.object({
  to: name,
  side: z.enum(['east', 'west', 'north', 'south']),
  align: z.enum(['start', 'center', 'end']).optional(),
})
const pos = {
  x: z.number().finite().optional(),
  z: z.number().finite().optional(),
  rel: rel.optional(),
}

export const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ask_user'), args: z.object({ questions: z.array(z.string().trim().min(1).max(200)).min(1).max(3) }) }),
  z.object({
    action: z.literal('set_brief'),
    args: z.object({
      bedrooms: z.number().int().min(1).max(8),
      bathrooms: z.number().int().min(1).max(10),
      features: z.array(z.string().max(40)).max(10).optional(),
      notes: z.string().max(300).optional(),
      floors: z.number().int().min(1).max(6).optional(),
    }),
  }),
  z.object({
    action: z.literal('set_program'),
    args: z.object({
      rooms: z
        .array(z.object({ name, type: z.enum(KINDS), area: z.number().min(3).max(80) }))
        .min(3)
        .max(20),
    }),
  }),
  z.object({
    action: z.literal('set_adjacency'),
    args: z.object({
      pairs: z.array(z.object({ a: name, b: name, rule: z.enum(['adjacent', 'apart']) })).max(40),
    }),
  }),
  z.object({
    action: z.literal('place_room'),
    args: z.object({ name, w: z.number().positive(), d: z.number().positive(), ...pos }),
  }),
  z.object({ action: z.literal('move_room'), args: z.object({ name, ...pos }) }),
  z.object({ action: z.literal('resize_room'), args: z.object({ name, w: z.number().positive(), d: z.number().positive() }) }),
  z.object({ action: z.literal('remove_room'), args: z.object({ name }) }),
  z.object({ action: z.literal('load_skill'), args: z.object({ name: z.string().regex(/^[a-z0-9_-]{1,40}$/) }) }),
  z.object({
    action: z.literal('search_reference_layouts'),
    args: z.object({ bedrooms: z.number().int().min(1).max(10).optional(), features: z.array(z.string().max(30)).max(6).optional() }).passthrough(),
  }),
  z.object({
    action: z.literal('propose_layout'),
    args: z.object({
      rooms: z.array(z.object({ name, x: z.number().finite(), z: z.number().finite(), w: z.number().positive(), d: z.number().positive() })).min(1).max(30),
    }),
  }),
  z.object({ action: z.literal('geometry_audit'), args: z.object({}).passthrough().optional() }),
  z.object({ action: z.literal('check_plan'), args: z.object({}).passthrough().optional() }),
  z.object({ action: z.literal('finish'), args: z.object({}).passthrough().optional() }),
])
export type Action = z.infer<typeof actionSchema>

/** One line per tool, for the prompt. */
export const TOOL_HELP: Record<string, string> = {
  ask_user: '{"questions":["..."]}  ask the user at most 3 short questions (at most 3 times in a run). Use it when something essential is missing or you are stuck. The run pauses until the user answers',
  set_brief: '{"bedrooms":3,"bathrooms":3,"floors":1,"features":["majlis"],"notes":"short"}  floors is 1 or 2 (the number of storeys the user asked for; default 1). bedrooms and bathrooms are the totals for the whole house',
  set_program: '{"rooms":[{"name":"Majlis","type":"majlis","area":26}, ...]}  type is one of ' + KINDS.join('|') + '; area in m2',
  set_adjacency: '{"pairs":[{"a":"Kitchen","b":"Dining","rule":"adjacent"},{"a":"Majlis","b":"Bedroom 1","rule":"apart"}]}',
  place_room:
    '{"name":"Hall","w":14,"d":1.5,"x":0,"z":5}  or relative: {"name":"Kitchen","w":3.5,"d":4,"rel":{"to":"Dining","side":"east","align":"start"}}  side: east|west|north|south of the other room, align: start|center|end along that wall',
  move_room: '{"name":"Kitchen","x":3,"z":0}  or {"name":"Kitchen","rel":{...}}',
  resize_room: '{"name":"Kitchen","w":3.5,"d":4}',
  remove_room: '{"name":"Kitchen"}  takes it off the plan so it can be placed again',
  load_skill: '{"name":"spatial_planning"}  reads a knowledge note (read-only). The names are listed in NOTES AVAILABLE. Max 6 knowledge calls per run',
  search_reference_layouts: '{"bedrooms":4,"features":["majlis"]}  returns the closest example layouts for this lot (read-only). Copy ideas, not numbers blindly',
  propose_layout:
    '{"rooms":[{"name":"Hall","x":0,"z":5,"w":14,"d":1.5},{"name":"Majlis","x":0,"z":0,"w":6,"d":5}, ...]}  draws EVERY room of the program at once (x east, z south, metres, top-left corner, inside the allowed box). The code measures it and lists the errors to repair',
  geometry_audit: '{}  measures the plan: overlaps, bounds, areas, neighbours, access. Lists specific errors with numbers and a fix each',
  check_plan: '{}  runs all checks and lists what to fix',
  finish: '{}  only after check_plan; hands the plan to the user for preview',
}

// ---- helpers ----

const snap = (v: number) => Number((Math.round(v / GRID) * GRID).toFixed(2))
const fmt = (v: number) => String(Number(v.toFixed(2)))
const box = (p: Placed) => `x=${fmt(p.x)} z=${fmt(p.z)} w=${fmt(p.w)} d=${fmt(p.d)}`
const rectPoly = (p: Placed) => [
  [p.x, p.z],
  [p.x + p.w, p.z],
  [p.x + p.w, p.z + p.d],
  [p.x, p.z + p.d],
]
const overlaps = (a: Placed, b: Placed) =>
  a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.z < b.z + b.d - EPS && b.z < a.z + a.d - EPS

const normName = (v: string) =>
  v
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064a')
    .replace(/[^a-z0-9\u0621-\u064a]+/g, ' ')
    .trim()
    .replace(/^(the |\u0627\u0644)/, '')
    .replace(/ /g, '')

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j] as number
      row[j] = Math.min(tmp + 1, (row[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return row[b.length] as number
}

/** Exact match first, then a forgiving match (case, Arabic spelling variants, prefixes, small typos). */
function findRoom(state: RunState, wanted: string): ProgramRoom | undefined {
  const rooms = state.program ?? []
  const key = wanted.trim().toLowerCase()
  const exact = rooms.find((r) => r.name.toLowerCase() === key)
  if (exact) return exact
  const n = normName(wanted)
  if (!n) return undefined
  const same = rooms.filter((r) => normName(r.name) === n)
  if (same.length === 1) return same[0]
  const part = rooms.filter((r) => {
    const m = normName(r.name)
    return n.length >= 3 && m.length >= 3 && (m.includes(n) || n.includes(m))
  })
  if (part.length === 1) return part[0]
  const maxDist = n.length <= 4 ? 1 : 2
  const scored = rooms.map((r) => ({ r, d: editDistance(n, normName(r.name)) })).filter((x) => x.d <= maxDist).sort((a, b) => a.d - b.d)
  if (scored.length > 0 && (scored.length === 1 || (scored[0] as { d: number }).d < (scored[1] as { d: number }).d)) return (scored[0] as { r: ProgramRoom }).r
  return undefined
}

export function toPlan(state: RunState): Plan {
  const rooms = (state.program ?? [])
    .filter((r) => state.placed[r.name])
    .map((r) => ({ name: r.name, polygon: rectPoly(state.placed[r.name] as Placed) }))
  return { rooms }
}

function kindsOf(state: RunState): Record<string, Kind> {
  return Object.fromEntries((state.program ?? []).map((r) => [r.name, r.kind]))
}

function neighbours(state: RunState, who: string): string[] {
  const me = state.placed[who]
  if (!me) return []
  return Object.entries(state.placed)
    .filter(([other, p]) => other !== who && sharedWall(rectPoly(me), rectPoly(p)) >= MIN_SHARED)
    .map(([other]) => other)
}

/** Resolves where a room goes: absolute x/z, or relative to another placed room. */
function resolvePosition(
  state: RunState,
  size: { w: number; d: number },
  args: { x?: number; z?: number; rel?: z.infer<typeof rel> },
  current?: Placed,
): { ok: true; x: number; z: number } | { ok: false; error: string } {
  if (args.rel) {
    const target = state.placed[findRoom(state, args.rel.to)?.name ?? '']
    if (!target) return { ok: false, error: `"${args.rel.to}" is not placed yet, so nothing can be placed next to it` }
    const align = args.rel.align ?? 'start'
    let x = 0
    let zz = 0
    if (args.rel.side === 'east' || args.rel.side === 'west') {
      x = args.rel.side === 'east' ? target.x + target.w : target.x - size.w
      zz = align === 'start' ? target.z : align === 'center' ? target.z + (target.d - size.d) / 2 : target.z + target.d - size.d
    } else {
      zz = args.rel.side === 'south' ? target.z + target.d : target.z - size.d
      x = align === 'start' ? target.x : align === 'center' ? target.x + (target.w - size.w) / 2 : target.x + target.w - size.w
    }
    return { ok: true, x: snap(x), z: snap(zz) }
  }
  const x = args.x ?? current?.x
  const zz = args.z ?? current?.z
  if (x === undefined || zz === undefined) return { ok: false, error: 'give x and z, or rel {to, side, align}' }
  return { ok: true, x: snap(x), z: snap(zz) }
}

/** Continue a stopped or failed run from its saved state: nothing is reset, the log stays, 20 more steps. */
export function resumeRun(state: RunState): RunState {
  if (state.status === 'done' || state.status === 'asked') return state
  return { ...state, status: 'running', failure: null, stuck: 0, bonus: (state.bonus ?? 0) + RESUME_BONUS }
}

/** The user answered the agent's questions: the run goes on from its saved state, the answer joins the prompt. */
export function answerRun(state: RunState, answer: string): RunState {
  return {
    ...state,
    status: 'running',
    failure: null,
    stuck: 0,
    questions: [],
    bonus: (state.bonus ?? 0) + 10,
    qa: [...(state.qa ?? []), { q: state.questions, a: answer.trim().slice(0, 600) }],
  }
}

const SPOT_STEP = 0.25

/**
 * The nearest place where a w x d room fits: inside the allowed box, overlapping nothing. Ties go to
 * the spot that touches the rooms it wants as neighbours. This only reports a fact; the agent decides.
 */
export function suggestSpot(state: RunState, who: ProgramRoom, size: { w: number; d: number }, near: { x: number; z: number }): { x: number; z: number } | null {
  const b = boxOf(state)
  const others = Object.entries(state.placed).filter(([n]) => n !== who.name)
  const wantAdj: string[] = []
  const wantApart: string[] = []
  for (const p of state.pairs ?? []) {
    if (p.a !== who.name && p.b !== who.name) continue
    const other = p.a === who.name ? p.b : p.a
    if (state.placed[other]) (p.rule === 'adjacent' ? wantAdj : wantApart).push(other)
  }
  let best: { x: number; z: number; cost: number } | null = null
  for (let x = b.x0; x + size.w <= b.x1 + EPS; x += SPOT_STEP) {
    for (let zz = b.z0; zz + size.d <= b.z1 + EPS; zz += SPOT_STEP) {
      const rect = { x, z: zz, w: size.w, d: size.d }
      if (others.some(([, p]) => overlaps(rect, p))) continue
      let cost = Math.hypot(x - near.x, zz - near.z)
      for (const name of wantAdj) {
        const p = state.placed[name]
        if (p && sharedWall(rectPoly(rect), rectPoly(p)) < MIN_SHARED) cost += 3
      }
      for (const name of wantApart) {
        const p = state.placed[name]
        if (p && sharedWall(rectPoly(rect), rectPoly(p)) >= MIN_SHARED) cost += 3
      }
      if (!best || cost < best.cost) best = { x: snap(x), z: snap(zz), cost }
    }
  }
  return best ? { x: best.x, z: best.z } : null
}

function spotHint(state: RunState, who: ProgramRoom, rect: Placed): string {
  const spot = suggestSpot(state, who, rect, rect)
  return spot
    ? ` Nearest free spot for ${fmt(rect.w)} x ${fmt(rect.d)}: x=${fmt(spot.x)} z=${fmt(spot.z)} (use it, or pick another spot or size).`
    : ` There is no free spot for ${fmt(rect.w)} x ${fmt(rect.d)} in the allowed box: shrink it or move other rooms.`
}

type Outcome = { state: RunState; ok: boolean; result: string }

const reject = (state: RunState, result: string): Outcome => ({ state, ok: false, result })

function put(state: RunState, who: ProgramRoom, wanted: Placed, verb: string): Outcome {
  const b = boxOf(state)
  const fixes: string[] = []
  let rect: Placed = { ...wanted }
  // Best effort: fix the request instead of refusing it. The result text says what was changed.
  const boxW = b.x1 - b.x0
  const boxD = b.z1 - b.z0
  const clampSide = (v: number, max: number) => Math.min(Math.max(Number.isFinite(v) ? v : MIN_SIDE, MIN_SIDE), Math.min(MAX_SIDE, max))
  const w0 = rect.w
  const d0 = rect.d
  rect.w = snap(clampSide(rect.w, boxW))
  rect.d = snap(clampSide(rect.d, boxD))
  const minArea = MIN_ROOM_AREA + 0.1
  if (rect.w * rect.d < minArea) {
    const k = Math.sqrt(minArea / (rect.w * rect.d))
    rect.w = snap(Math.min(Math.max(rect.w * k, MIN_SIDE), boxW) + 0.05)
    rect.d = snap(Math.min(Math.max(rect.d * k, MIN_SIDE), boxD) + 0.05)
  }
  if (rect.w * rect.d > MAX_ROOM_AREA - 1) {
    const k = Math.sqrt((MAX_ROOM_AREA - 1) / (rect.w * rect.d))
    rect.w = snap(rect.w * k - 0.05)
    rect.d = snap(rect.d * k - 0.05)
  }
  if (rect.w * rect.d < MIN_ROOM_AREA || rect.w * rect.d > MAX_ROOM_AREA) {
    return reject(state, `${who.name}: no valid size fits the allowed box.`)
  }
  if (Math.abs(rect.w - w0) > 0.01 || Math.abs(rect.d - d0) > 0.01) fixes.push(`size changed to ${fmt(rect.w)} x ${fmt(rect.d)}`)
  const x0 = rect.x
  const z0 = rect.z
  rect.x = snap(Math.min(Math.max(rect.x, b.x0), b.x1 - rect.w))
  rect.z = snap(Math.min(Math.max(rect.z, b.z0), b.z1 - rect.d))
  if (rect.x + rect.w > b.x1 + EPS) rect.x = snap(b.x1 - rect.w - GRID)
  if (rect.z + rect.d > b.z1 + EPS) rect.z = snap(b.z1 - rect.d - GRID)
  if (Math.abs(rect.x - x0) > 0.01 || Math.abs(rect.z - z0) > 0.01) fixes.push('moved inside the allowed box')
  const clash = () => Object.entries(state.placed).some(([other, p]) => other !== who.name && overlaps(rect, p))
  if (clash()) {
    let spot = suggestSpot(state, who, rect, rect)
    for (let tries = 0; !spot && tries < 4; tries++) {
      const nw = snap(rect.w * 0.85)
      const nd = snap(rect.d * 0.85)
      if (nw < MIN_SIDE || nd < MIN_SIDE || nw * nd < MIN_ROOM_AREA) break
      rect = { ...rect, w: nw, d: nd }
      spot = suggestSpot(state, who, rect, rect)
    }
    if (!spot) return reject(state, `${who.name}: no free spot in the allowed box.`)
    rect = { ...rect, x: spot.x, z: spot.z }
    fixes.push(`moved to the nearest free spot x=${fmt(spot.x)} z=${fmt(spot.z)}`)
  }
  const next: RunState = { ...state, placed: { ...state.placed, [who.name]: rect }, dirty: true }
  const area = rect.w * rect.d
  const notes: string[] = []
  if (Math.abs(area - who.target) / who.target > 0.3) {
    notes.push(`area ${fmt(area)} m2 vs target ${fmt(who.target)}`)
  }
  const touching = neighbours(next, who.name)
  const wants = (next.pairs ?? [])
    .filter((p) => p.a === who.name || p.b === who.name)
    .map((p) => {
      const other = p.a === who.name ? p.b : p.a
      if (!next.placed[other]) return null
      const touch = touching.includes(other)
      return p.rule === 'adjacent' ? `${other} adjacent ${touch ? 'OK' : 'NOT touching'}` : `${other} apart ${touch ? 'TOUCHING' : 'OK'}`
    })
    .filter((s): s is string => s !== null)
  const left = unplaced(next)
  const result =
    `${verb} ${who.name} at ${box(rect)}.` +
    (fixes.length ? ` Auto-fixed: ${fixes.join('; ')}.` : '') +
    (notes.length ? ` Note: ${notes.join('; ')}.` : '') +
    ` Touches: ${touching.length ? touching.join(', ') : 'nothing yet'}.` +
    (wants.length ? ` Wanted: ${wants.join('; ')}.` : '') +
    ` Still to place: ${left.length ? left.join(', ') : 'none'}.`
  return { state: next, ok: true, result }
}

export function auditOf(state: RunState): AuditResult {
  const g = state.floor === 1 ? groundStair(state) : null
  return auditPlan({
    program: (state.program ?? []).map((r) => ({ name: r.name, kind: r.kind, target: r.target })),
    placed: state.placed,
    pairs: state.pairs,
    box: boxOf(state),
    lotArea: state.lot.width * state.lot.depth,
    maxCoverage: MAX_COVERAGE,
    stair: g ? { name: g.room.name, at: g.at } : null,
  })
}

function issuesOf(state: RunState): { score: number; issues: string[] } {
  const plan = toPlan(state)
  const base = checkDesign(plan, kindsOf(state))
  const issues = base.violations.map((v) => v.message)
  let penalty = 0
  for (const pair of state.pairs ?? []) {
    const a = state.placed[findRoom(state, pair.a)?.name ?? '']
    const b = state.placed[findRoom(state, pair.b)?.name ?? '']
    if (!a || !b) continue
    const touch = sharedWall(rectPoly(a), rectPoly(b)) >= MIN_SHARED
    if (pair.rule === 'adjacent' && !touch) {
      issues.push(`Wanted ${pair.a} next to ${pair.b}, they do not share a wall`)
      penalty += 5
    }
    if (pair.rule === 'apart' && touch) {
      issues.push(`Wanted ${pair.a} apart from ${pair.b}, they share a wall`)
      penalty += 5
    }
  }
  for (const room of state.program ?? []) {
    const p = state.placed[room.name]
    if (!p) continue
    const area = p.w * p.d
    if (Math.abs(area - room.target) / room.target > 0.3) {
      issues.push(`${room.name} is ${fmt(area)} m2 but the target is ${fmt(room.target)} m2`)
      penalty += 2
    }
  }
  const rects = Object.values(state.placed)
  if (rects.length > 1) {
    const x0 = Math.min(...rects.map((r) => r.x))
    const x1 = Math.max(...rects.map((r) => r.x + r.w))
    const z0 = Math.min(...rects.map((r) => r.z))
    const z1 = Math.max(...rects.map((r) => r.z + r.d))
    const used = rects.reduce((s, r) => s + r.w * r.d, 0)
    const hole = 1 - used / ((x1 - x0) * (z1 - z0))
    if (hole > 0.25) {
      issues.push(`${Math.round(hole * 100)}% of the house block is empty space between rooms (${fmt(x1 - x0)} x ${fmt(z1 - z0)} m block)`)
      penalty += 5
    }
  }
  return { score: Math.max(0, base.score - Math.min(30, penalty)), issues }
}

/** Runs one tool. Returns the new state (unchanged when rejected) and a short result for the model. */
function executeRaw(state: RunState, action: Action): Outcome {
  const stage = stageOf(state)
  const allowed = allowedFor(state)
  if (!allowed.includes(action.action)) {
    return reject(state, `"${action.action}" is not available now (stage ${stage}). Use one of: ${allowed.join(', ')}`)
  }
  switch (action.action) {
    case 'load_skill':
    case 'search_reference_layouts':
      return reject(state, 'Knowledge tools run on the server (runStep), not in executeAction.')
    case 'ask_user':
      if ((state.asks ?? 0) >= MAX_ASKS) {
        return reject(state, `You already asked ${MAX_ASKS} times. Decide with sensible assumptions and say them in notes.`)
      }
      return {
        state: { ...state, status: 'asked', questions: action.args.questions, asks: (state.asks ?? 0) + 1 },
        ok: true,
        result: 'Questions sent to the user.',
      }
    case 'set_brief': {
      if ((action.args.floors ?? 1) > 2) {
        return reject(state, 'Only 1 or 2 floors are supported. Use floors 2 and say in notes that the user asked for more.')
      }
      const brief: Brief = {
        floors: action.args.floors ?? 1,
        bedrooms: action.args.bedrooms,
        bathrooms: action.args.bathrooms,
        features: action.args.features ?? [],
        notes: action.args.notes ?? '',
      }
      return { state: { ...state, brief, floors: brief.floors === 2 ? 2 : 1, floor: 0 }, ok: true, result: `Brief saved: ${brief.floors === 2 ? '2 floors, ' : ''}${brief.bedrooms} bedrooms, ${brief.bathrooms} bathrooms${brief.features.length ? `, ${brief.features.join(', ')}` : ''}.` }
    }
    case 'set_program': {
      const seen = new Set<string>()
      for (const r of action.args.rooms) {
        const key = r.name.toLowerCase()
        if (seen.has(key)) return reject(state, `Room name "${r.name}" is used twice. Names must be unique.`)
        seen.add(key)
      }
      const tiny = action.args.rooms.filter((r) => r.area < MIN_ROOM_AREA || r.area > MAX_ROOM_AREA)
      if (tiny.length > 0) {
        return reject(state, `Every room must be ${MIN_ROOM_AREA}..${MAX_ROOM_AREA} m2 (hard rule). Fix: ${tiny.map((r) => `${r.name} ${r.area}`).join(', ')}.`)
      }
      const total = action.args.rooms.reduce((s, r) => s + r.area, 0)
      const lotArea = state.lot.width * state.lot.depth
      const stairs = action.args.rooms.filter((r) => r.type === 'stair')
      const upper = state.floor === 1 && !!state.ground
      if (state.floors === 2) {
        if (stairs.length !== 1) return reject(state, 'A two-floor house needs exactly one room of type "stair" on each floor (the stair well). Add it.')
        const g = groundStair(state)
        if (upper && g && stairs[0]!.name.trim().toLowerCase() !== g.room.name.toLowerCase()) {
          return reject(state, `The stair on the upper floor must be named "${g.room.name}" like the ground floor stair.`)
        }
      } else if (stairs.length > 0) {
        return reject(state, 'This is a one-floor house: remove the stair room.')
      }
      const fb = boxOf(state)
      const boxArea = (fb.x1 - fb.x0) * (fb.z1 - fb.z0)
      const budget = Math.min(MAX_COVERAGE * lotArea, upper ? boxArea * 0.97 : Infinity)
      if (total > budget) {
        return reject(
          state,
          `Total area ${fmt(total)} m2 is over the budget of ${fmt(budget)} m2 (${upper ? 'the ground floor outline, rooms must fit inside it' : `${Math.round(MAX_COVERAGE * 100)}% of the ${state.lot.width} x ${state.lot.depth} m lot`}). Reduce areas or drop rooms.`,
        )
      }
      const notes: string[] = []
      for (const r of action.args.rooms) {
        const [lo, hi] = TYPICAL_AREA[r.type]
        if (r.area < lo || r.area > hi) notes.push(`${r.name} ${r.area} m2 is outside the usual ${lo}-${hi} m2`)
      }
      const rooms = action.args.rooms.map((r) => ({ name: r.name.trim(), kind: r.type, target: r.area }))
      if (rooms.length >= 6 && !rooms.some((r) => r.kind === 'hall')) {
        notes.push('no hall or corridor in the program; with 6+ rooms the circulation check will fail')
      }
      return {
        state: { ...state, program: rooms, pairs: null, placed: {}, dirty: false },
        ok: true,
        result: `Program saved: ${rooms.length} rooms, ${fmt(total)} of ${fmt(budget)} m2 budget used.${notes.length ? ` Notes: ${notes.join('; ')}.` : ''}`,
      }
    }
    case 'set_adjacency': {
      const pairs = action.args.pairs.flatMap((p) => {
        const a = findRoom(state, p.a)
        const b = findRoom(state, p.b)
        return a && b ? [{ a: a.name, b: b.name, rule: p.rule }] : []
      })
      return { state: { ...state, pairs }, ok: true, result: `${pairs.length} neighbour rules saved.` }
    }
    case 'place_room': {
      const who = findRoom(state, action.args.name)
      if (!who) return reject(state, `Unknown room "${action.args.name}". Names: ${(state.program ?? []).map((r) => r.name).join(', ')}`)
      if (who.kind === 'stair' && state.floor === 1) {
        const g = groundStair(state)
        if (!g) return reject(state, 'The ground floor stair is missing.')
        const out = put(state, who, { ...g.at }, 'Placed (fixed to the ground floor stair position)')
        return out
      }
      const size = { w: snap(action.args.w), d: snap(action.args.d) }
      const at = resolvePosition(state, size, action.args)
      if (!at.ok) return reject(state, at.error)
      return put(state, who, { ...size, x: at.x, z: at.z }, state.placed[who.name] ? 'Re-placed' : 'Placed')
    }
    case 'move_room': {
      const who = findRoom(state, action.args.name)
      const cur = who ? state.placed[who.name] : undefined
      if (!who || !cur) return reject(state, `"${action.args.name}" is not placed. Use place_room.`)
      if (who.kind === 'stair' && state.floor === 1) return reject(state, 'The stair is fixed on the upper floor: it must stay above the ground floor stair.')
      const at = resolvePosition(state, cur, action.args, cur)
      if (!at.ok) return reject(state, at.error)
      return put(state, who, { ...cur, x: at.x, z: at.z }, 'Moved')
    }
    case 'resize_room': {
      const who = findRoom(state, action.args.name)
      const cur = who ? state.placed[who.name] : undefined
      if (!who || !cur) return reject(state, `"${action.args.name}" is not placed. Use place_room.`)
      if (who.kind === 'stair' && state.floor === 1) return reject(state, 'The stair is fixed on the upper floor: it must stay above the ground floor stair.')
      return put(state, who, { ...cur, w: snap(action.args.w), d: snap(action.args.d) }, 'Resized')
    }
    case 'remove_room': {
      const who = findRoom(state, action.args.name)
      if (!who || !state.placed[who.name]) return reject(state, `"${action.args.name}" is not on the plan.`)
      if (who.kind === 'stair' && state.floor === 1) return reject(state, 'The stair is fixed on the upper floor and cannot be removed.')
      const { [who.name]: _gone, ...rest } = state.placed
      return { state: { ...state, placed: rest, dirty: true }, ok: true, result: `Removed ${who.name}. Place it again.` }
    }
    case 'propose_layout': {
      const placed: Record<string, Placed> = {}
      const unknown: string[] = []
      for (const r of action.args.rooms) {
        const real = findRoom(state, r.name)?.name
        if (!real) unknown.push(r.name)
        else placed[real] = { x: snap(r.x), z: snap(r.z), w: snap(r.w), d: snap(r.d) }
      }
      const trial: RunState = { ...state, placed }
      const audit = auditOf(trial)
      const limit = oneShotLimit((state.program ?? []).length)
      const note = unknown.length ? ` Unknown room names ignored: ${unknown.join(', ')}.` : ''
      // Too many hard errors: the picture is wrong, so nothing is kept. After two refusals go room by room.
      if (audit.hard > limit && (state.oneShotFails ?? 0) < ONE_SHOT_MAX_FAILS) {
        const fails = (state.oneShotFails ?? 0) + 1
        const rooms = fails >= ONE_SHOT_MAX_FAILS
        return {
          state: { ...state, oneShotFails: fails, ...(rooms ? { mode: 'rooms' as const } : {}) },
          ok: false,
          result: `Layout refused: ${audit.hard} hard errors (limit ${limit}), nothing was kept.${note}\n${auditText(audit, 8)}\n${rooms ? 'Switching to room by room: use place_room for each room, hall first.' : 'Draw the whole floor again with propose_layout, fixing these first (keep rooms inside the box, no overlaps).'}`,
        }
      }
      const left = (state.program ?? []).filter((r) => !placed[r.name]).map((r) => r.name)
      return {
        state: { ...trial, dirty: true, lastCheck: null },
        ok: true,
        result: `Layout drawn: ${Object.keys(placed).length} rooms.${note}${left.length ? ` Still to place: ${left.join(', ')}.` : ''}\n${auditText(audit)}\nRepair only these errors with move_room, resize_room, place_room or remove_room, then geometry_audit. Do not redesign the floor.`,
      }
    }
    case 'geometry_audit': {
      const audit = auditOf(state)
      const rounds = (state.auditRounds ?? 0) + (audit.issues.length > 0 ? 1 : 0)
      return { state: { ...state, auditRounds: rounds }, ok: true, result: auditText(audit) }
    }
    case 'check_plan': {
      const left = unplaced(state)
      const res = issuesOf(state)
      const rounds = res.issues.length > 0 ? state.repairRounds + 1 : state.repairRounds
      const next: RunState = { ...state, checks: state.checks + 1, repairRounds: rounds, dirty: false, lastCheck: res }
      const result =
        `Score ${res.score}/100.` +
        (left.length ? ` Not placed: ${left.join(', ')}.` : '') +
        (res.issues.length ? ` Fix: ${res.issues.join('; ')}.` : ' No problems found.') +
        (res.issues.length && rounds >= 2 ? ' Repair limit reached: you may finish now.' : '')
      return { state: next, ok: true, result }
    }
    case 'finish': {
      const left = unplaced(state)
      if (left.length > 0) return reject(state, `Cannot finish: not placed yet: ${left.join(', ')}`)
      // The plan changed since the last check (or was never checked): check it now, no extra model call.
      if (state.dirty || !state.lastCheck) state = executeAction(state, { action: 'check_plan' }).state
      if (!state.lastCheck) return reject(state, 'Cannot finish: run check_plan first.')
      const audit = auditOf(state)
      if (audit.hard > 0 && state.repairRounds < 2 && (state.auditRounds ?? 0) < 2) {
        return reject(state, `Cannot finish: the geometry audit found ${audit.hard} hard error(s).\n${auditText(audit, 6)}`)
      }
      // Hard rules first: the same validator that judges the final plan. A bad plan never finishes.
      const hard = validatePlan(toPlan(state))
      if (!hard.ok) {
        const list = hard.problems.slice(0, 6).map((q) => `${q.room ?? 'plan'}: ${q.message}`).join('; ')
        return reject(state, `Cannot finish: the plan breaks hard rules: ${list}. Fix them with resize_room, move_room or remove_room (a room under ${MIN_ROOM_AREA} m2 must be made bigger), then check_plan again.`)
      }
      if (audit.soft > 0 && (state.auditRounds ?? 0) < 2) {
        return { state: { ...state, auditRounds: (state.auditRounds ?? 0) + 1 }, ok: false, result: `Not finished: ${audit.soft} design issue(s) from the audit. Repair them (one repair round used), then finish again.\n${auditText(audit, 6)}` }
      }
      if (state.lastCheck.score < 80 && state.repairRounds < 2) {
        return reject(state, `Score is ${state.lastCheck.score}. Repair the listed problems (you have ${2 - state.repairRounds} repair round(s) left), then check_plan again.`)
      }
      if (state.floors === 2 && state.floor !== 1) {
        const plan = toPlan(state)
        const rects = Object.values(state.placed)
        const frame = [
          Math.min(...rects.map((r) => r.x)),
          Math.min(...rects.map((r) => r.z)),
          Math.max(...rects.map((r) => r.x + r.w)),
          Math.max(...rects.map((r) => r.z + r.d)),
          Number(rects.reduce((sum, r) => sum + r.w * r.d, 0).toFixed(2)),
        ]
        const ground: FloorDone = { program: state.program ?? [], placed: state.placed, plan: { ...plan, level: 'ground', frame }, score: state.lastCheck.score }
        const g = ground.program.find((r) => r.kind === 'stair')
        return {
          state: { ...state, ground, floor: 1, program: null, pairs: null, placed: {}, dirty: false, checks: 0, repairRounds: 0, lastCheck: null, oneShotFails: 0, auditRounds: 0 },
          ok: true,
          result: `Ground floor finished (score ${state.lastCheck.score}/100). Now design the UPPER floor: same stair "${g?.name ?? 'Stair'}" in the same place, rooms inside the ground floor outline. Start with set_program.`,
        }
      }
      const final = toPlan(state)
      const frame = state.ground?.plan.frame
      return {
        state: {
          ...state,
          status: 'done',
          plan: state.ground ? state.ground.plan : final,
          upperPlan: state.ground ? { ...final, level: 'upper', ...(frame ? { frame } : {}) } : null,
        },
        ok: true,
        result: `Finished with score ${state.lastCheck.score}/100${state.lastCheck.issues.length ? ` and ${state.lastCheck.issues.length} open issue(s)` : ''}.`,
      }
    }
  }
}

/** Stores a read-only knowledge note (shown in later prompts). Same title replaces the old note. */
/**
 * Repair moves on a complete layout are kept only when the audit does not get worse. A model move that
 * lowers the score or adds problems is rejected and the layout stays as it was (the code-built layout
 * beat the model's repairs in testing). Flag PLANIFY_AGENT_GATE=0 turns this off.
 */
const GATED = new Set(['move_room', 'resize_room', 'remove_room'])
export function executeAction(state: RunState, action: Action): Outcome {
  const out = executeRaw(state, action)
  if (!out.ok || !GATED.has(action.action) || process.env.PLANIFY_AGENT_GATE === '0') return out
  if (!state.program || unplaced(state).length > 0 || action.action === 'remove_room') return out
  try {
    const before = issuesOf(state)
    const after = issuesOf(out.state)
    if (after.score < before.score || after.issues.length > before.issues.length) {
      return reject(state, `Not applied: that change makes the plan worse (score ${before.score} to ${after.score}). The layout stays as it was. Try a different fix or call finish.`)
    }
  } catch {}
  return out
}

export function addKnowledge(state: RunState, title: string, text: string): RunState {
  const rest = (state.knowledge ?? []).filter((k) => k.title !== title)
  return { ...state, knowledge: [...rest, { title, text }] }
}

export function knowledgeCalls(state: RunState): number {
  return state.log.filter((e) => e.ok && (KNOWLEDGE_TOOLS as readonly string[]).includes(e.action)).length
}


export const BEST_EFFORT = 'best-effort'
/** The plan was drawn by the code solver because the model did not deliver a layout. */
export const CODE_BUILT = 'code-built'

/**
 * Best-effort ending. When a run would fail, place what is missing in free spots, drop only what breaks the
 * hard plan rules, and finish with the audit score as information. Returns the state unchanged when nothing can be drawn.
 */
export function salvage(input: RunState): RunState {
  if (input.status === 'done') return input
  let state: RunState = { ...input, placed: { ...input.placed } }
  const upperFloor = state.floors === 2 && state.floor === 1
  let built = false
  // No programme yet (the model never answered): the code writes a normal programme from the stated facts.
  if ((!state.program || state.program.length === 0) && !upperFloor && (state.floor ?? 0) === 0) {
    const texts = [state.message, ...(state.qa ?? []).map((x) => x.a)]
    const counts = countFacts(texts)
    const feats = featureFacts(texts)
    const program = defaultProgram({ message: state.message, answers: (state.qa ?? []).map((x) => x.a), box: boxOf(state), ar: state.ar })
    const beds = program.filter((r) => r.kind === 'bed').length
    const baths = program.filter((r) => r.kind === 'bath').length
    state = { ...state, program, pairs: [], brief: state.brief ?? { bedrooms: counts.bedrooms ?? beds, bathrooms: counts.bathrooms ?? baths, features: feats.wanted, notes: '', floors: 1 }, floors: 1 }
    built = true
  }
  if (!state.program || state.program.length === 0) return input
  // Nothing placed yet: the geometry solver places the whole programme (no overlaps, inside the box).
  if (Object.keys(state.placed).length === 0 && !upperFloor) {
    const solved = bestSolved(state)
    if (solved) {
      state = { ...state, placed: solved }
      built = true
    }
  }
  for (const room of state.program ?? []) {
    if (state.placed[room.name]) continue
    for (const f of [1, 0.75, 0.55]) {
      const side = Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.sqrt(Math.max(room.target * f, MIN_ROOM_AREA + 0.5))))
      const size = { w: snap(side), d: snap(side) }
      const spot = suggestSpot(state, room, size, { x: 0, z: 0 })
      if (spot) {
        state = { ...state, placed: { ...state.placed, [room.name]: { ...size, ...spot } } }
        break
      }
    }
  }
  for (let round = 0; round < 8; round++) {
    const res = validatePlan(toPlan(state))
    if (res.ok) break
    const drop = new Set<string>()
    for (const q of res.problems) {
      const name = (q.room ?? '').split(' / ').pop() ?? ''
      if (name && state.placed[name]) drop.add(name)
    }
    if (drop.size === 0) break
    const rest = { ...state.placed }
    for (const n of drop) delete rest[n]
    state = { ...state, placed: rest }
  }
  if (Object.keys(state.placed).length === 0) return input
  const lastCheck = issuesOf(state)
  const plan = toPlan(state)
  const upper = state.floors === 2 && state.floor === 1 && !!state.ground
  const frame = state.ground?.plan.frame
  return {
    ...state,
    status: 'done',
    failure: built ? CODE_BUILT : BEST_EFFORT,
    lastCheck,
    plan: upper ? (state.ground as FloorDone).plan : plan,
    upperPlan: upper ? { ...plan, level: 'upper', ...(frame ? { frame } : {}) } : null,
  }
}

/** The best of the solver's candidate layouts by the audit (fewest hard errors, then the highest score; the first wins a tie). Null when none fits. */
export function bestSolved(state: RunState): Record<string, Placed> | null {
  if (!state.program) return null
  const list = solveVariants(boxOf(state), state.program, state.front)
  let best: Record<string, Placed> | null = null
  let bestKey: [number, number, number] | null = null
  for (const placed of list) {
    const trial = { ...state, placed }
    const audit = auditOf(trial)
    const key: [number, number, number] = [audit.hard, -issuesOf(trial).score, audit.soft]
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
      best = placed
      bestKey = key
    }
  }
  return best
}

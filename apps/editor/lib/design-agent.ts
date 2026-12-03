import fs from 'node:fs'
import path from 'node:path'
import { auditText } from './design-audit'
import { formatLayout, listSkills, loadKnowledge, searchLayouts } from './design-knowledge'
import { countFacts, factsLine, statedBedrooms } from './design-brief'
import { autoFinish, autoSteps } from './design-fast'
import type { ChatMessage } from './llm'
import {
  addKnowledge,
  allowedFor,
  auditOf,
  type Action,
  actionSchema,
  executeAction,
  knowledgeCalls,
  type LogEntry,
  MAX_ASKS,
  MAX_KNOWLEDGE_CALLS,
  REQUIRED_NOTES,
  boxOf,
  groundStair,
  maxSteps,
  type RunState,
  stageOf,
  TOOL_HELP,
  unplaced,
} from './design-state'

// One step of the design agent (step 7B4, agent loop). The loop itself runs in the panel: it calls
// the route once per step, so every model call is short and the state travels between calls.
// Server only (reads the skill file).

const FALLBACK_SKILL = `## Always
- One tool call per reply. Reply with ONE JSON object only: {"why":"max 15 words","action":"<tool>","args":{...}}.
- Units are metres. x runs east, z runs south. Rooms are rectangles inside the allowed box.
- Use exact room names. If a tool rejects your action, fix that one thing.
- Your sources (Saudi code note, spatial planning note, example layouts) are already loaded in NOTES: use them, no need to call load_skill. Ask the user (ask_user) when something essential is missing or you are stuck.
## Stage brief
Call set_brief with the FACTS SO FAR (assume 3 bedrooms and 3 bathrooms only for what is still unknown; floors 1 or 2). Use ask_user only when an essential fact is missing, and never repeat a question the user already answered.
## Stage program
Call set_program with every room (include a hall type room), areas in m2, inside the budget.
## Stage adjacency
Call set_adjacency: kitchen next to dining, entrance next to majlis, bedrooms next to bathrooms, majlis apart from bedrooms.
## Stage oneshot
Think first: hall spine, public rooms on one side, bedrooms and baths on the other. Then call propose_layout ONCE with every room (x, z, w, d). Use the DESIGN SHEET sizes.
## Stage placement rooms
Place the hall first as a strip, public rooms along one side, private rooms along the other. Prefer rel placement.
## Stage review
Read the AUDIT NOW list. Fix only those errors with move_room, resize_room, place_room, remove_room, then geometry_audit. When the audit has no hard errors, finish.
## Two floors ground
Ground floor: public rooms and one room of type stair. Put the bedrooms upstairs.
## Two floors upper
Upper floor: bedrooms, bathrooms and the same stair in the same place, inside the ground floor outline.`

let cached: { text: string; source: 'file' | 'built-in' } | null = null

/** The skill text. Read from skills/house-design/SKILL.md (edit that file to change the method). */
export function loadSkill(): { text: string; source: 'file' | 'built-in' } {
  if (cached) return cached
  const candidates = [
    path.join(process.cwd(), 'skills', 'house-design', 'SKILL.md'),
    path.join(process.cwd(), 'apps', 'editor', 'skills', 'house-design', 'SKILL.md'),
  ]
  for (const file of candidates) {
    try {
      cached = { text: fs.readFileSync(file, 'utf8'), source: 'file' }
      return cached
    } catch {}
  }
  cached = { text: FALLBACK_SKILL, source: 'built-in' }
  return cached
}

/** The text under "## <heading>" up to the next "## ". */
export function skillSection(skill: string, heading: string): string {
  const lines = skill.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase())
  if (start < 0) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => l.startsWith('## '))
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim()
}

const fmt = (v: number) => String(Number(v.toFixed(2)))
const r05 = (v: number) => fmt(Math.round(v / 0.05) * 0.05)

/**
 * The numbers the model needs before it draws the whole floor: the box, the area budget, and for each
 * room a few sizes that match its target. Code only measures here; where rooms go is the model's decision.
 */
export function designSheet(state: RunState): string {
  const b = boxOf(state)
  const prog = state.program ?? []
  const boxArea = (b.x1 - b.x0) * (b.z1 - b.z0)
  const total = prog.reduce((s2, r) => s2 + r.target, 0)
  const lines = [
    `DESIGN SHEET (numbers computed by the code; the layout is yours):`,
    `Box: x ${fmt(b.x0)}..${fmt(b.x1)}, z ${fmt(b.z0)}..${fmt(b.z1)} (${fmt(b.x1 - b.x0)} x ${fmt(b.z1 - b.z0)} m = ${fmt(boxArea)} m2). Program total ${fmt(total)} m2 = ${Math.round((total / boxArea) * 100)}% of the box.`,
    'Rooms: name | type | target m2 | sizes w x d that match the target (1:1, 1:1.5, 1:2)',
  ]
  for (const r of prog) {
    const sq = Math.sqrt(r.target)
    const a = Math.sqrt(r.target * 1.5)
    const c = Math.sqrt(r.target * 2)
    lines.push(`- ${r.name} | ${r.kind} | ${fmt(r.target)} | ${r05(sq)}x${r05(sq)}, ${r05(a)}x${r05(r.target / a)}, ${r05(c)}x${r05(r.target / c)}`)
  }
  if (state.pairs?.length) lines.push(`Neighbour rules: ${state.pairs.map((p) => `${p.a} ${p.rule} ${p.b}`).join('; ')}`)
  if (state.floor === 1) {
    const g = groundStair(state)
    if (g) lines.push(`The stair "${g.room.name}" must be exactly x=${fmt(g.at.x)} z=${fmt(g.at.z)} w=${fmt(g.at.w)} d=${fmt(g.at.d)}.`)
  }
  lines.push('Drawing rules: rooms are rectangles x,z = top-left corner. Rooms that must touch share an edge with identical coordinates (x+w of one = x of the next). Everything inside the box, no overlaps, every room touches the hall or a public room, total area of your rects about the program total.')
  return lines.join('\n')
}

export function compactState(state: RunState): string {
  const bx = boxOf(state)
  const lines: string[] = []
  lines.push(`USER REQUEST: ${state.message.replace(/\s+/g, ' ').slice(0, 600)}`)
  lines.push(`LOT: ${state.lot.width} x ${state.lot.depth} m (${state.lotSource}). Allowed box for rooms: x ${fmt(bx.x0)}..${fmt(bx.x1)}, z ${fmt(bx.z0)}..${fmt(bx.z1)}.`)
  if (state.qa?.length) {
    lines.push('THE USER ANSWERED YOUR QUESTIONS (treat as facts):')
    for (const x of state.qa) lines.push(`- Asked: ${x.q.join(' / ')} -> Answer: ${x.a}`)
  }
  if (!state.brief) {
    const facts = factsLine(state.message, state.qa ?? [])
    if (facts) lines.push(`FACTS SO FAR (read by the code from the request and the answers; use them in set_brief, never ask for them again): ${facts}.`)
  }
  if (!state.brief) lines.push(`Questions to the user used: ${state.asks ?? 0} of ${MAX_ASKS}.`)
  if (state.floors === 2) {
    lines.push(state.floor === 1 ? 'FLOOR: designing the UPPER floor (2 of 2). The ground floor is finished.' : 'FLOOR: designing the GROUND floor (1 of 2). The upper floor comes next.')
    if (state.floor === 1 && state.ground) {
      const g = groundStair(state)
      lines.push(`GROUND FLOOR (done, score ${state.ground.score}): ${state.ground.program.map((r) => `${r.name} (${r.kind})`).join(', ')}${g ? `. Stair "${g.room.name}" at x=${fmt(g.at.x)} z=${fmt(g.at.z)} w=${fmt(g.at.w)} d=${fmt(g.at.d)}` : ''}`)
    }
  }
  if (state.brief) {
    lines.push(`BRIEF: ${state.brief.floors === 2 ? '2 floors, ' : ''}${state.brief.bedrooms} bedrooms, ${state.brief.bathrooms} bathrooms${state.brief.features.length ? `, ${state.brief.features.join(', ')}` : ''}${state.brief.notes ? `. Notes: ${state.brief.notes}` : ''}`)
  }
  if (state.program) {
    lines.push('PROGRAM (name | type | target m2 | placed box):')
    for (const r of state.program) {
      const p = state.placed[r.name]
      lines.push(`- ${r.name} | ${r.kind} | ${fmt(r.target)} | ${p ? `x=${fmt(p.x)} z=${fmt(p.z)} w=${fmt(p.w)} d=${fmt(p.d)}` : 'NOT PLACED'}`)
    }
  }
  if (state.pairs) {
    lines.push(`NEIGHBOUR RULES: ${state.pairs.length ? state.pairs.map((p) => `${p.a} ${p.rule} ${p.b}`).join('; ') : 'none'}`)
  }
  if (state.lastCheck && !state.dirty) {
    lines.push(`LAST CHECK: score ${state.lastCheck.score}/100. ${state.lastCheck.issues.length ? `Open: ${state.lastCheck.issues.join('; ')}` : 'No problems.'}`)
  } else if (state.lastCheck) {
    lines.push('LAST CHECK is out of date: the plan changed since. Run check_plan again.')
  }
  const stNow = stageOf(state)
  if (stNow === 'placement' && state.mode !== 'rooms' && Object.keys(state.placed).length === 0) {
    lines.push(designSheet(state))
  } else if ((stNow === 'review' || stNow === 'placement') && Object.keys(state.placed).length > 0) {
    lines.push(`AUDIT NOW (live): ${auditText(auditOf(state), 6)}`)
  }
  if (state.oneShotFails) lines.push(`Your one-shot layout was refused ${state.oneShotFails} time(s).${state.mode === 'rooms' ? ' Now place room by room.' : ''}`)
  if (state.knowledge?.length) {
    // Short prompts (free models have small token limits): full notes while planning, only the example layout while placing, titles after.
    const st = stageOf(state)
    const shown = st === 'review' ? [] : st === 'placement' ? state.knowledge.filter((k) => k.title === 'reference layouts') : state.knowledge
    if (shown.length) {
      lines.push('NOTES (already loaded for you, read-only knowledge):')
      for (const k of shown) lines.push(`## ${k.title}\n${st === 'placement' ? clip(k.text, 900) : k.text}`)
    }
    if (shown.length < state.knowledge.length) lines.push(`Notes you already read: ${state.knowledge.map((k) => k.title).join(', ')}.`)
  }
  const left = unplaced(state)
  if (state.program) lines.push(`Repair rounds used: ${state.repairRounds} of 2.`)
  if (state.program && left.length) lines.push(`Still to place: ${left.join(', ')}`)
  const rep = repeatedRejects(state)
  if (rep >= 2) {
    lines.push(`WARNING: your last ${rep} calls were the same rejected call. Do NOT send it again. Use the nearest free spot from the rejection, or change the size, or place a different room first.`)
  }
  if (rep >= 3 || state.stuck >= 4) {
    lines.push('You are stuck. Make the simplest change: shrink the room, move it to a free spot, or remove it. The program will finish the drawing with what fits.')
  }
  const recent = state.log.slice(-3)
  if (recent.length) {
    lines.push('RECENT STEPS:')
    for (const e of recent) lines.push(`#${e.n} ${e.action} ${e.ok ? 'OK' : 'REJECTED'}: ${clip(e.result, 220)}`)
  }
  return lines.join('\n')
}

/** Several tool calls per reply are offered in placement and review, until one batch reply was malformed. */
export const batchOk = (state: RunState): boolean => !state.single && (stageOf(state) === 'review' || (stageOf(state) === 'placement' && !allowedFor(state).includes('propose_layout')))

/** What a good villa programme looks like. The geometry solver draws it, so only the rooms and areas matter. */
const PROGRAM_GUIDE =
  'PROGRAMME GUIDE (you choose rooms and areas, the code places them): ' +
  'zones are public (entrance, majlis, living, dining, kitchen), circulation (one hall that touches every room, one stair on a two-floor house) and private (bedrooms each paired with a bathroom). ' +
  'Put the majlis next to the entrance and away from bedrooms, the kitchen next to the dining room, bathrooms and the kitchen on shared walls so pipes stack. ' +
  'Give the master bedroom the largest area with its own bathroom. Keep every area inside the usual range for its type and the total inside the budget. Add a hall of 8 to 14 m2 when there are 6 or more rooms.'
const FRONT_WORD: Record<string, string> = { n: 'north', s: 'south', e: 'east', w: 'west' }

export function buildMessages(state: RunState, skill: string): ChatMessage[] {
  const stage = stageOf(state)
  const allowedNow = allowedFor(state)
  const tools = allowedNow.map((a) => `- ${a}: args ${TOOL_HELP[a]}`).join('\n')
  const system = [
    'You are the design agent inside Planify, a floor plan editor, designing a one-floor villa step by step. Follow the method below.',
    skillSection(skill, 'Always'),
    `CURRENT STAGE: ${stage}`,
    skillSection(skill, stage === 'placement' && allowedNow.includes('propose_layout') ? 'Stage oneshot' : stage === 'placement' ? 'Stage placement rooms' : `Stage ${stage}`),
    stage === 'program' ? PROGRAM_GUIDE + (state.front ? ` The street and entrance are on the ${FRONT_WORD[state.front]} side.` : '') : '',
    state.floors === 2 ? skillSection(skill, state.floor === 1 ? 'Two floors upper' : 'Two floors ground') : '',
    'TOOLS YOU MAY CALL NOW:',
    tools,
    allowedNow.includes('load_skill') ? `NOTES AVAILABLE (load_skill name): ${listSkills().join(', ')}` : '',
    batchOk(state)
      ? `Reply with exactly one JSON object and nothing else. To save calls, send up to ${MAX_BATCH} tool calls in order: {"why":"max 15 words","actions":[{"action":"<tool>","args":{...}},{"action":"<tool>","args":{...}}]}. Execution stops at the first rejected call, so put calls that depend on earlier ones after them. A single call {"why":"...","action":"<tool>","args":{...}} is also fine.`
      : 'Reply with exactly one JSON object and nothing else: {"why":"max 15 words","action":"<tool name>","args":{...}}',
    state.ar ? 'Write room names and notes in Arabic.' : 'Write room names and notes in the language of the user request.',
  ]
    .filter((s) => s !== '')
    .join('\n\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: `${compactState(state)}\n\nStep ${state.log.length + 1} of at most ${maxSteps(state)}. Choose the next tool call.` },
  ]
}

export type ParsedAction = { ok: true; action: Action; why: string } | { ok: false; error: string }

function loose(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {}
  try {
    return JSON.parse(text.replace(/[\u201C\u201D]/g, '"').replace(/,\s*([}\]])/g, '$1'))
  } catch {
    return undefined
  }
}

/** Reads the model's reply as one tool call. Accepts args nested or flat. */
export function parseAction(reply: string): ParsedAction {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end <= start) return { ok: false, error: 'no JSON object in the reply' }
  const raw = loose(reply.slice(start, end + 1))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'reply is not a JSON object' }
  const obj = raw as Record<string, unknown>
  if (typeof obj.action !== 'string') return { ok: false, error: 'missing "action"' }
  const { action, why, args, ...flat } = obj
  const body = args && typeof args === 'object' ? args : flat
  const parsed = actionSchema.safeParse({ action, args: body })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `${action}: ${issue?.path.join('.') || 'args'} ${issue?.message ?? 'invalid'}` }
  }
  return { ok: true, action: parsed.data, why: typeof why === 'string' ? why.slice(0, 120) : '' }
}

/**
 * Rules about HOW the agent works, not about the design: it must ask when key facts are missing and
 * read its sources before it writes the program. Returns a rejection text, or null when fine.
 */
export function preflight(state: RunState, action: Action): string | null {
  if (action.action === 'set_brief' && (state.asks ?? 0) === 0) {
    const missing: string[] = []
    if (state.lotSource === 'assumed') missing.push('the lot size (width x depth in metres)')
    if (!statedBedrooms(state.message)) missing.push('how many bedrooms and bathrooms')
    if (missing.length > 0) {
      return `Before set_brief you must ask the user: the request does not say ${missing.join(' or ')}. Call ask_user once with up to 3 short questions (also ask about anything else essential, for example floors or a separate guest wing). After the answer, call set_brief.`
    }
  }
  if (action.action === 'ask_user' && stageOf(state) === 'brief' && (state.qa?.length ?? 0) > 0) {
    const f = countFacts([state.message, ...(state.qa ?? []).map((x) => x.a)])
    if (f.bedrooms !== null || f.bathrooms !== null) {
      return 'The user already answered your questions (see FACTS SO FAR). Do not ask again for what is answered. Call set_brief now with those facts; assume sensible values for anything still unknown and say the assumptions in notes. Ask again only if an essential fact is still missing, and only about that.'
    }
  }
  if (action.action === 'set_program' && state.floor !== 1) {
    const have = new Set((state.knowledge ?? []).map((k) => k.title))
    const need = REQUIRED_NOTES.filter((n) => !have.has(n))
    if (need.length > 0) {
      const calls = need.map((n) => (n === 'reference layouts' ? 'search_reference_layouts' : `load_skill {"name":"${n}"}`))
      return `Before set_program you must read your sources. Still to do: ${calls.join(', ')}. Then write the program using them.`
    }
  }
  return null
}

/** How many of the latest log entries are the same rejected call (same tool, same args). */
export function repeatedRejects(state: RunState): number {
  const last = state.log[state.log.length - 1]
  if (!last || last.ok || !last.sig) return 0
  let n = 0
  for (let i = state.log.length - 1; i >= 0; i--) {
    const e = state.log[i]!
    if (e.ok || e.sig !== last.sig) break
    n++
  }
  return n
}

const sigOf = (a: Action): string => `${a.action}:${JSON.stringify((a as { args?: unknown }).args ?? {})}`

/** rotate: shift the model order by this many places, so a repeated failure is tried on another model first. */
export type StepOptions = { rotate?: number; stage?: string }

export type StepLlm = (
  messages: ChatMessage[],
  accept: (reply: string) => { ok: true } | { ok: false; detail: string },
  options?: StepOptions,
) => Promise<{ ok: true; reply: string; model: string } | { ok: false; error: string }>

export const NO_MODEL_LIMIT = 3
export const MAX_BATCH = 5
const clip = (s: string, n = 320) => (s.length > n ? `${s.slice(0, n)}...` : s)

/** The notes the agent needs for the program, put into its state without any model call. */
export function ensureSources(state: RunState): RunState {
  let s = state
  const have = new Set((s.knowledge ?? []).map((k) => k.title))
  for (const name of ['saudi_building_code', 'spatial_planning']) {
    if (!have.has(name)) s = addKnowledge(s, name, clip(loadKnowledge(name).text, 1800))
  }
  if (!have.has('reference layouts')) {
    const found = searchLayouts({
      bedrooms: s.brief?.bedrooms,
      lotWidth: s.lot.width,
      lotDepth: s.lot.depth,
      features: s.brief?.features,
    })
    s = addKnowledge(s, 'reference layouts', found.length ? found.map((l) => clip(formatLayout(l), 1400)).join('\n---\n') : 'No reference layouts are stored yet. Design it yourself with the method.')
  }
  return s
}

/** How long the providers say the quota takes to reset, in minutes (0 when the error does not say). */
export function resetMinutes(error: string): number {
  const m = error.match(/reset[^0-9]{0,12}(\d+(?:\.\d+)?)\s*(h|hr|hours?|m|min|minutes?|s|sec)\b/i)
  if (!m) return 0
  const v = Number(m[1])
  const u = m[2]!.toLowerCase()
  return u.startsWith('h') ? v * 60 : u.startsWith('s') ? v / 60 : v
}

export type ParsedReply = { ok: true; items: { action: Action; why: string }[]; batch: boolean } | { ok: false; error: string; batch: boolean }

/** Reads a reply as one tool call, or as {"actions":[...]} (max 5) for several in order. */
export function parseReply(reply: string): ParsedReply {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  const raw = start >= 0 && end > start ? loose(reply.slice(start, end + 1)) : undefined
  const list = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).actions : undefined
  if (!Array.isArray(list)) {
    const one = parseAction(reply)
    return one.ok ? { ok: true, items: [{ action: one.action, why: one.why }], batch: false } : { ok: false, error: one.error, batch: false }
  }
  if (list.length === 0 || list.length > MAX_BATCH) return { ok: false, error: `"actions" needs 1..${MAX_BATCH} items`, batch: true }
  const items: { action: Action; why: string }[] = []
  const outer = typeof (raw as Record<string, unknown>).why === 'string' ? ((raw as Record<string, unknown>).why as string).slice(0, 120) : ''
  for (const [i, el] of list.entries()) {
    const one = parseAction(JSON.stringify(el))
    if (!one.ok) return { ok: false, error: `actions[${i}]: ${one.error}`, batch: true }
    items.push({ action: one.action, why: one.why || outer })
  }
  return { ok: true, items, batch: true }
}

type Applied = { state: RunState; entry: LogEntry }

/** Runs ONE chosen tool on the state: the knowledge tools here, everything else through the preflight and executeAction. */
function applyOne(state: RunState, a: Action, why: string): Applied {
  const n = state.log.length + 1
  const stage = stageOf(state)
  if (a.action === 'load_skill' || a.action === 'search_reference_layouts') {
    let ok = true
    let result = ''
    let next = state
    if (!allowedFor(state).includes(a.action)) {
      ok = false
      result = `"${a.action}" is not available now (stage ${stage}). Use one of: ${allowedFor(state).join(', ')}`
    } else if (knowledgeCalls(state) >= MAX_KNOWLEDGE_CALLS) {
      ok = false
      result = `Knowledge call limit (${MAX_KNOWLEDGE_CALLS}) reached. Continue with the design tools.`
    } else if (a.action === 'load_skill') {
      const names = listSkills()
      if (!names.includes(a.args.name)) {
        ok = false
        result = `No note named "${a.args.name}". Available: ${names.join(', ')}`
      } else {
        next = addKnowledge(state, a.args.name, clip(loadKnowledge(a.args.name).text, 1800))
        result = `Loaded ${a.args.name}. It is now in your notes.`
      }
    } else {
      const found = searchLayouts({
        bedrooms: a.args.bedrooms ?? state.brief?.bedrooms,
        lotWidth: state.lot.width,
        lotDepth: state.lot.depth,
        features: a.args.features ?? state.brief?.features,
      })
      if (found.length === 0) {
        next = addKnowledge(state, 'reference layouts', 'No reference layouts are stored yet. Design it yourself with the method.')
        result = 'No reference layouts found. Design it yourself with the method.'
      } else {
        next = addKnowledge(state, 'reference layouts', found.map((l) => clip(formatLayout(l), 1400)).join('\n---\n'))
        result = `Found ${found.length} example layout(s): ${found.map((l) => l.id).join(', ')}. They are in your notes. They are examples, not approved designs: adapt them to this lot.`
      }
    }
    const entry: LogEntry = { n, stage, action: a.action, why, ok, result: clip(result) }
    const stuck = ok ? 0 : state.stuck + 1
    return {
      state: { ...next, stuck, log: [...state.log, entry], ...(stuck >= 5 ? { status: 'failed' as const, failure: 'Too many rejected steps in a row' } : {}) },
      entry,
    }
  }
  const blocked = preflight(state, a)
  const outcome = blocked ? { state, ok: false, result: blocked } : executeAction(state, a)
  const entry: LogEntry = { n, stage, action: a.action, why, ok: outcome.ok, result: clip(outcome.result, 420), sig: sigOf(a) }
  const stuck = outcome.ok ? 0 : state.stuck + 1
  const failed = stuck >= 7 && (state.asks ?? 0) >= MAX_ASKS
  // Stuck for good: ask the user what to change instead of giving up (the answer resumes the same run).
  const askNow = stuck >= 7 && !failed
  const stuckQuestion = state.ar
    ? `\u0639\u0644\u0642\u062a \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u062e\u0637\u0648\u0629: ${clip(outcome.result, 160)} \u0645\u0627\u0630\u0627 \u0623\u063a\u064a\u0651\u0631 (\u0623\u0635\u063a\u0651\u0631 \u063a\u0631\u0641\u0629\u060c \u0623\u062d\u0630\u0641 \u063a\u0631\u0641\u0629\u060c \u0623\u0645\u0627\u0643\u0646 \u0645\u062e\u062a\u0644\u0641\u0629)\u061f`
    : `I am stuck on this step: ${clip(outcome.result, 160)} What should I change (shrink a room, drop a room, different places)?`
  // The same rejected call twice in a row: shift the model order so another model answers next.
  const repeated = !outcome.ok && repeatedRejects({ ...state, log: [...state.log, entry] }) >= 2
  return {
    state: {
      ...outcome.state,
      stuck,
      ...(repeated ? { rotate: (state.rotate ?? 0) + 1 } : {}),
      log: [...state.log, entry],
      ...(askNow ? { status: 'asked' as const, questions: [stuckQuestion], asks: (state.asks ?? 0) + 1, stuck: 0 } : {}),
      ...(failed ? { status: 'failed' as const, failure: 'Too many rejected steps in a row. Your progress is saved: press Continue.' } : {}),
    },
    entry,
  }
}

/** Runs one model call and the tool(s) it chose (one, or up to 5 in order in placement and review). Never throws. */
export async function runStep(input: RunState, llm: StepLlm): Promise<{ state: RunState; entry: LogEntry | null; model: string | null }> {
  let called = false
  const r = await runStepCore(input, (...a) => {
    called = true
    return llm(...a)
  })
  // Count the model requests of the run (for the before/after measurement).
  return called ? { ...r, state: { ...r.state, calls: (r.state.calls ?? 0) + 1 } } : r
}

const fastOn = () => process.env.PLANIFY_AGENT_FAST !== '0'

async function runStepCore(raw: RunState, llm: StepLlm): Promise<{ state: RunState; entry: LogEntry | null; model: string | null }> {
  if (raw.status !== 'running') return { state: raw, entry: null, model: null }
  const input = fastOn() ? autoSteps(raw) : raw
  // Sources are preloaded once the brief is set: no model calls spent on reading notes.
  const state = stageOf(input) === 'brief' ? input : ensureSources(input)
  const n = state.log.length + 1
  const stage = stageOf(state)
  if (n > maxSteps(state)) {
    return { state: { ...state, status: 'failed', failure: `Step limit (${maxSteps(state)}) reached` }, entry: null, model: null }
  }
  const skill = loadSkill().text
  const res = await llm(buildMessages(state, skill), (reply) => {
    const p = parseReply(reply)
    return p.ok ? { ok: true } : { ok: false, detail: p.error }
  }, { rotate: state.rotate ?? 0, stage })
  const add = (entry: LogEntry, patch: Partial<RunState>): RunState => ({
    ...state,
    ...patch,
    log: [...state.log, entry],
  })
  if (!res.ok) {
    const wait = resetMinutes(res.error)
    const entry: LogEntry = { n, stage, action: '-', why: '', ok: false, result: `No model answered: ${clip(res.error, 300)}` }
    const stuck = state.stuck + 1
    const rotate = (state.rotate ?? 0) + 1
    // Every model is rate limited for a long time: stop now instead of retrying. The run is saved.
    if (wait >= 5) {
      const when = wait >= 90 ? `${Math.round(wait / 6) / 10} hours` : `${Math.round(wait)} minutes`
      return { state: add(entry, { stuck, rotate, status: 'failed', failure: `All free models are rate limited. The quota resets in about ${when}. Your progress is saved: press Continue then.` }), entry, model: null }
    }
    return {
      state: add(entry, stuck >= NO_MODEL_LIMIT ? { stuck, rotate, status: 'failed', failure: `No model answered ${NO_MODEL_LIMIT} times in a row. Your progress is saved: press Continue.` } : { stuck, rotate }),
      entry,
      model: null,
    }
  }
  const parsed = parseReply(res.reply)
  if (!parsed.ok) {
    const entry: LogEntry = { n, stage, action: '-', why: '', ok: false, result: `Bad reply: ${parsed.error}` }
    const stuck = state.stuck + 1
    // A malformed batch: from now on one action per reply.
    return { state: add(entry, { stuck, ...(parsed.batch ? { single: true } : {}), ...(stuck >= 5 ? { status: 'failed' as const, failure: 'Too many unreadable replies in a row' } : {}) }), entry, model: res.model }
  }
  let cur = state
  let last: LogEntry | null = null
  for (const [i, item] of parsed.items.entries()) {
    const done = applyOne(cur, item.action, item.why)
    cur = done.state
    last = done.entry
    const t = item.action.action
    if (!done.entry.ok || cur.status !== 'running' || t === 'check_plan' || t === 'geometry_audit' || t === 'propose_layout' || t === 'finish' || t === 'ask_user' || i === parsed.items.length - 1) break
  }
  if (fastOn() && cur.status === 'running') cur = autoFinish(autoSteps(cur))
  return { state: cur, entry: last, model: res.model }
}

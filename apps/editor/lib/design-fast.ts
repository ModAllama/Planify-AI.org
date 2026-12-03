import { countFacts, featureFacts } from './design-brief'
import { auditOf, bestSolved, executeAction, type LogEntry, type Pair, type RunState, stageOf, unplaced } from './design-state'

// Agent development 47: steps that need no judgment are done by code, so the model is asked fewer times.
// Everything here is reversible with PLANIFY_AGENT_FAST=0 (checked in design-agent.ts).

/** Flag PLANIFY_AGENT_HYBRID=0 goes back to the model placing rooms. */
export const hybridOn = () => process.env.PLANIFY_AGENT_HYBRID !== '0'

const TWO_FLOORS = /\b(two|2)[ -]?(floors?|stor(?:e)?ys?)\b|duplex|\u062f\u0648\u0631\u064a\u0646|\u0637\u0627\u0628\u0642\u064a\u0646/i

const addEntry = (state: RunState, action: string, why: string, ok: boolean, result: string): RunState => {
  const entry: LogEntry = { n: state.log.length + 1, stage: stageOf(state), action, why, ok, result: result.slice(0, 300) }
  return { ...state, log: [...state.log, entry] }
}

/** The brief, read by code from the request and the user's answers. Null when the bedrooms are not stated yet. */
export function autoBrief(state: RunState): RunState | null {
  if (stageOf(state) !== 'brief') return null
  const texts = [state.message, ...(state.qa ?? []).map((x) => x.a)]
  const counts = countFacts(texts)
  if (counts.bedrooms === null) return null
  const feats = featureFacts(texts)
  const out = executeAction(state, {
    action: 'set_brief',
    args: {
      bedrooms: counts.bedrooms,
      bathrooms: counts.bathrooms ?? Math.max(2, counts.bedrooms),
      floors: texts.some((t) => TWO_FLOORS.test(t)) ? 2 : 1,
      features: feats.wanted,
      notes: '',
    },
  } as never)
  return out.ok ? addEntry({ ...out.state, log: state.log }, 'set_brief', 'read by code from the request', true, out.result) : null
}

/** The standard neighbour rules from the room types: kitchen by dining, entrance by majlis, each bedroom by a bath, majlis apart from bedrooms. */
export function autoPairs(state: RunState): Pair[] {
  const rooms = state.program ?? []
  const of = (k: string) => rooms.filter((r) => r.kind === k)
  const pairs: Pair[] = []
  const kitchen = of('kitchen')[0]
  const dining = of('dining')[0] ?? of('living')[0]
  if (kitchen && dining) pairs.push({ a: kitchen.name, b: dining.name, rule: 'adjacent' })
  const majlis = of('majlis')[0]
  const entrance = of('entrance')[0]
  if (entrance && majlis) pairs.push({ a: entrance.name, b: majlis.name, rule: 'adjacent' })
  const baths = of('bath')
  of('bed').forEach((bed, i) => {
    const bath = baths[i % Math.max(1, baths.length)]
    if (bath) pairs.push({ a: bed.name, b: bath.name, rule: 'adjacent' })
    if (majlis) pairs.push({ a: majlis.name, b: bed.name, rule: 'apart' })
  })
  return pairs
}

/** Brief and neighbour rules by code. Loops because the brief unlocks nothing else by itself, the program does. */
export function autoSteps(input: RunState): RunState {
  let state = input
  if (state.status !== 'running') return state
  const brief = autoBrief(state)
  if (brief) state = brief
  if (stageOf(state) === 'adjacency' && state.program) {
    const pairs = autoPairs(state)
    state = addEntry({ ...state, pairs }, 'set_adjacency', 'standard rules from the room types', true, `${pairs.length} neighbour rules saved by code.`)
  }
  // Hybrid: the model gave the programme, the geometry solver draws the whole floor (no model request).
  if (hybridOn() && stageOf(state) === 'placement' && state.program && state.floor !== 1 && Object.keys(state.placed).length === 0) {
    const solved = bestSolved(state)
    if (solved) {
      state = addEntry({ ...state, placed: solved, dirty: true, hybrid: true }, 'solve_layout', 'the geometry solver placed every room', true, `${Object.keys(solved).length} rooms placed by code${state.front ? ` (entrance side ${state.front})` : ''}.`)
    }
  }
  return state
}

/** Everything placed and the audit is clean: finish now, no model call. A refused finish changes nothing. */
export function autoFinish(state: RunState): RunState {
  if (state.status !== 'running' || stageOf(state) !== 'review' || unplaced(state).length > 0) return state
  const audit = auditOf(state)
  const capped = (state.auditRounds ?? 0) >= 3 || state.repairRounds >= 3
  // A solver-drawn layout with no hard errors is finished by code: the model's moves made such plans worse in testing.
  const solverOk = !!state.hybrid && audit.hard === 0
  if (!capped && !solverOk && (audit.hard > 0 || audit.soft > 0)) return state
  const out = executeAction(solverOk ? { ...state, repairRounds: Math.max(2, state.repairRounds) } : state, { action: 'finish' } as never)
  if (out.ok) {
    return addEntry({ ...out.state, log: state.log }, 'finish', capped ? 'repair limit (3), best version kept' : solverOk && (audit.soft > 0) ? 'solver layout, no hard errors, finished by code' : 'audit clean, finished by code', true, out.result)
  }
  return state
}

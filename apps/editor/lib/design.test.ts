import { describe, expect, test } from 'bun:test'
import { finalText, handleDesignStart, handleDesignStep } from './agent-design'
import { fitPlanToLot, validatePlan } from './agent-plan'
import { batchOk, buildMessages, compactState, ensureSources, parseReply, preflight, resetMinutes, loadSkill, NO_MODEL_LIMIT, repeatedRejects, parseAction, runStep, skillSection, type StepLlm } from './design-agent'
import { listSkills, loadLayouts, loadKnowledge, searchLayouts } from './design-knowledge'
import { latinDigits, looksLikeLayoutRequest, lotFromText, statedBedrooms } from './design-brief'
import { auditPlan, auditText } from './design-audit'
import { checkDesign, kindOf, sharedWall } from './design-rules'
import { type Action, allowedFor, answerRun, auditOf, executeAction, maxSteps, newRun, RESUME_BONUS, resumeRun, type RunState, stageOf, suggestSpot, toPlan } from './design-state'

const sq = (x: number, z: number, w: number, d: number) => [
  [x, z],
  [x + w, z],
  [x + w, z + d],
  [x, z + d],
]
const fresh = (): RunState => ({ ...newRun({ runId: 'r1', message: 'villa 20x20 with 3 bedrooms', ar: false, lot: { width: 20, depth: 20 }, lotSource: 'message' }), mode: 'rooms' })
const act = (state: RunState, a: Action) => executeAction(state, a)

/** Drives a state through brief, program and adjacency with a small 6-room program. */
function upToPlacement(): RunState {
  let s = fresh()
  s = act(s, { action: 'set_brief', args: { bedrooms: 2, bathrooms: 2 } }).state
  s = act(s, {
    action: 'set_program',
    args: {
      rooms: [
        { name: 'Hall', type: 'hall', area: 18 },
        { name: 'Majlis', type: 'majlis', area: 24 },
        { name: 'Kitchen', type: 'kitchen', area: 12 },
        { name: 'Bed 1', type: 'bed', area: 16 },
        { name: 'Bath 1', type: 'bath', area: 6 },
        { name: 'Entrance', type: 'entrance', area: 8 },
      ],
    },
  }).state
  s = act(s, { action: 'set_adjacency', args: { pairs: [{ a: 'Bed 1', b: 'Bath 1', rule: 'adjacent' }, { a: 'Majlis', b: 'Bed 1', rule: 'apart' }] } }).state
  return s
}

describe('design rules (reused as validators)', () => {
  test('kinds and shared wall', () => {
    expect(kindOf('Master Bath')).toBe('bath')
    expect(kindOf('\u0645\u0645\u0631')).toBe('hall')
    expect(sharedWall(sq(0, 0, 4, 4), sq(4, 1, 3, 2))).toBeCloseTo(2, 5)
    expect(sharedWall(sq(0, 0, 4, 4), sq(4, 4, 3, 3))).toBe(0)
  })
  test('declared kinds override the name guess', () => {
    const plan = { rooms: [{ name: 'Room A', polygon: sq(0, 0, 4, 4) }, { name: 'Room B', polygon: sq(4, 0, 4, 4) }] }
    const c = checkDesign({ rooms: [...plan.rooms, ...[1, 2, 3, 4].map((i) => ({ name: `X${i}`, polygon: sq(10 + i * 5, 0, 4, 4) }))] }, { 'Room A': 'kitchen', 'Room B': 'dining' })
    expect(c.passed.includes('kitchen_dining')).toBe(true)
  })
})

describe('design tools', () => {
  test('stage order and tool gating', () => {
    let s = fresh()
    expect(stageOf(s)).toBe('brief')
    expect(act(s, { action: 'place_room', args: { name: 'Hall', w: 5, d: 2, x: 0, z: 0 } }).ok).toBe(false)
    s = act(s, { action: 'set_brief', args: { bedrooms: 3, bathrooms: 3 } }).state
    expect(stageOf(s)).toBe('program')
    s = upToPlacement()
    expect(stageOf(s)).toBe('placement')
  })

  test('program over the area budget is rejected, duplicates rejected', () => {
    let s = act(fresh(), { action: 'set_brief', args: { bedrooms: 1, bathrooms: 1 } }).state
    const big = act(s, { action: 'set_program', args: { rooms: [1, 2, 3, 4, 5].map((i) => ({ name: `R${i}`, type: 'other' as const, area: 60 })) } })
    expect(big.ok).toBe(false)
    const dup = act(s, { action: 'set_program', args: { rooms: [{ name: 'A', type: 'bed', area: 12 }, { name: 'a', type: 'bath', area: 6 }, { name: 'C', type: 'hall', area: 10 }] } })
    expect(dup.ok).toBe(false)
  })

  test('absolute and relative placement, snapping, neighbour report', () => {
    let s = upToPlacement()
    let r = act(s, { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 6 } })
    expect(r.ok).toBe(true)
    s = r.state
    r = act(s, { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, rel: { to: 'Hall', side: 'north', align: 'start' } } })
    expect(r.ok).toBe(true)
    expect(s.placed.Majlis).toBeUndefined()
    expect(r.state.placed.Majlis).toEqual({ x: 0, z: 2, w: 6, d: 4 })
    expect(r.result.includes('Touches: Hall')).toBe(true)
    s = r.state
    r = act(s, { action: 'place_room', args: { name: 'Entrance', w: 3, d: 4, rel: { to: 'Majlis', side: 'east', align: 'start' } } })
    expect(r.state.placed.Entrance).toEqual({ x: 6, z: 2, w: 3, d: 4 })
  })

  test('overlap, out of box and unknown anchors are rejected and change nothing', () => {
    let s = upToPlacement()
    s = act(s, { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 6 } }).state
    const overlap = act(s, { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, x: 2, z: 5 } })
    expect(overlap.ok).toBe(false)
    expect(overlap.state).toBe(s)
    expect(act(s, { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, x: 15, z: 0 } }).ok).toBe(false)
    expect(act(s, { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, rel: { to: 'Kitchen', side: 'east' } } }).ok).toBe(false)
    expect(act(s, { action: 'place_room', args: { name: 'Nope', w: 6, d: 4, x: 0, z: 0 } }).ok).toBe(false)
  })

  test('full run: place, check, finish gates, valid plan out', () => {
    let s = upToPlacement()
    const steps: Action[] = [
      { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 5 } },
      { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, rel: { to: 'Hall', side: 'north', align: 'start' } } },
      { action: 'place_room', args: { name: 'Entrance', w: 2, d: 4, rel: { to: 'Majlis', side: 'east', align: 'start' } } },
      { action: 'place_room', args: { name: 'Kitchen', w: 4, d: 3, rel: { to: 'Entrance', side: 'east', align: 'start' } } },
      { action: 'place_room', args: { name: 'Bed 1', w: 4, d: 4, rel: { to: 'Hall', side: 'south', align: 'start' } } },
      { action: 'place_room', args: { name: 'Bath 1', w: 2, d: 3, rel: { to: 'Bed 1', side: 'east', align: 'start' } } },
    ]
    for (const a of steps) {
      const r = act(s, a)
      expect(r.ok).toBe(true)
      s = r.state
    }
    expect(stageOf(s)).toBe('review')
    expect(act(s, { action: 'finish' }).state.checks).toBe(1) // finish checks the plan itself
    s = act(s, { action: 'check_plan' }).state
    expect(s.checks).toBe(1)
    const done = act(s, { action: 'finish' })
    if (s.lastCheck && s.lastCheck.score >= 80) {
      expect(done.state.status).toBe('done')
      expect(validatePlan(done.state.plan).ok).toBe(true)
    } else {
      expect(done.ok).toBe(false)
    }
    expect(validatePlan(toPlan(s)).ok).toBe(true)
  })

  test('a scattered plan scores low and finish is refused until repairs are used up', () => {
    let s = upToPlacement()
    const spots: [string, number, number, number, number][] = [
      ['Hall', 0, 0, 12, 1.5],
      ['Majlis', 0, 10, 6, 4],
      ['Kitchen', 10, 10, 4, 3],
      ['Bed 1', 0, 5, 4, 4],
      ['Bath 1', 15, 13, 2, 3],
      ['Entrance', 12, 2, 2, 4],
    ]
    for (const [name, x, z, w, d] of spots) s = act(s, { action: 'place_room', args: { name, w, d, x, z } }).state
    s = act(s, { action: 'check_plan' }).state
    expect(s.lastCheck && s.lastCheck.score < 80).toBe(true)
    expect(act(s, { action: 'finish' }).ok).toBe(false)
    s = act(s, { action: 'check_plan' }).state
    expect(s.repairRounds).toBe(2)
    // soft audit issues get repair rounds too, then the plan may finish (hard errors never pass)
    for (let k = 0; k < 3 && s.status === 'running'; k++) s = act(s, { action: 'finish' }).state
    expect(s.status).toBe('done')
  })
})

describe('agent loop', () => {
  test('parses nested and flat replies, rejects junk', () => {
    const nested = parseAction('Sure {"why":"ok","action":"set_brief","args":{"bedrooms":3,"bathrooms":2}}')
    expect(nested.ok).toBe(true)
    const flat = parseAction('{"action":"set_brief","bedrooms":3,"bathrooms":2,}')
    expect(flat.ok).toBe(true)
    expect(parseAction('no json').ok).toBe(false)
    expect(parseAction('{"action":"fly","args":{}}').ok).toBe(false)
    expect(parseAction('{"action":"set_brief","args":{"bedrooms":"many"}}').ok).toBe(false)
  })

  test('skill file loads and stage text reaches the prompt', () => {
    const skill = loadSkill()
    const brief = skillSection(skill.text, 'Stage brief')
    expect(brief.length > 20).toBe(true)
    const msgs = buildMessages(fresh(), skill.text)
    expect(msgs[0]?.content.includes('set_brief')).toBe(true)
    expect(msgs[0]?.content.includes('place_room')).toBe(false) // only tools allowed at this stage
    expect(compactState(fresh()).includes('Allowed box')).toBe(true)
  })

  test('runStep: model picks tools, a rejected tool is logged, stuck runs fail', async () => {
    const replies = [
      '{"why":"assume","action":"set_brief","args":{"bedrooms":3,"bathrooms":3}}',
      '{"why":"too early","action":"finish","args":{}}',
    ]
    let i = 0
    const llm: StepLlm = async () => ({ ok: true, reply: replies[i++] ?? replies[1]!, model: 'm' })
    let s = fresh()
    let r = await runStep(s, llm)
    expect(r.entry?.ok).toBe(true)
    s = r.state
    expect(stageOf(s)).toBe('program')
    r = await runStep(s, llm)
    expect(r.entry?.ok).toBe(false)
    s = r.state
    for (let k = 0; k < 8 && s.status === 'running'; k++) s = (await runStep(s, llm)).state
    // stuck for good: it asks the user first; with no asks left it fails
    expect(s.status).toBe('asked')
    expect(s.questions.length).toBe(1)
    let t = { ...s, status: 'running' as const, stuck: 6, asks: 3 }
    for (let k = 0; k < 3 && t.status === 'running'; k++) t = (await runStep(t, llm)).state
    expect(t.status).toBe('failed')
  })

  test('runStep: no model answering fails after 3 tries and never throws', async () => {
    const llm: StepLlm = async () => ({ ok: false, error: 'down' })
    let s = fresh()
    for (let k = 0; k < NO_MODEL_LIMIT; k++) s = (await runStep(s, llm)).state
    expect(s.status).toBe('failed')
    expect(s.rotate).toBe(NO_MODEL_LIMIT)
  })
})

describe('route handlers', () => {
  function fakeStore() {
    const saved: { role: string; content: string; modelUsed?: string }[] = []
    const store = {
      getConversation: () => null,
      createConversation: (projectId: string) => ({ id: 'c1', projectId, title: 'New chat' }),
      latestConversation: () => null,
      renameConversation: () => {},
      appendMessage: (m: { role: string; content: string; modelUsed?: string }) => {
        saved.push(m)
        return { id: `m${saved.length}`, ...m }
      },
    }
    return { store: store as never, saved }
  }

  test('start reads the lot from the message first, then the site, then assumes 20x20', () => {
    const a = handleDesignStart({ op: 'start', projectId: 'p', message: 'villa 30x25', lot: { width: 10, depth: 10 } }).body as { state: RunState }
    expect(a.state.lot).toEqual({ width: 30, depth: 25 })
    const b = handleDesignStart({ op: 'start', projectId: 'p', message: 'villa', lot: { width: 18, depth: 22 } }).body as { state: RunState }
    expect(b.state.lotSource).toBe('site')
    const c = handleDesignStart({ op: 'start', projectId: 'p', message: 'villa' }).body as { state: RunState }
    expect(c.state.lotSource).toBe('assumed')
    expect(handleDesignStart({ op: 'start', message: 'x' }).status).toBe(400)
  })

  test('questions are saved as a chat message and mark the model field', async () => {
    const { store, saved } = fakeStore()
    const llm: StepLlm = async () => ({ ok: true, reply: '{"why":"unclear","action":"ask_user","args":{"questions":["One floor or two?"]}}', model: 'm' })
    const res = await handleDesignStep(store, { op: 'step', projectId: 'p', state: fresh() }, llm)
    expect(res.status).toBe(200)
    expect(saved.length).toBe(2)
    expect(saved[1]?.modelUsed).toBe('design agent (questions)')
  })

  test('an ordinary step saves nothing; bad body is 400', async () => {
    const { store, saved } = fakeStore()
    const llm: StepLlm = async () => ({ ok: true, reply: '{"action":"set_brief","args":{"bedrooms":3,"bathrooms":3}}', model: 'm' })
    const res = await handleDesignStep(store, { op: 'step', projectId: 'p', state: fresh() }, llm)
    expect(res.status).toBe(200)
    expect(saved.length).toBe(0)
    expect((await handleDesignStep(store, { op: 'step', state: fresh() }, llm)).status).toBe(400)
    expect((await handleDesignStep(store, { op: 'step', projectId: 'p', state: { nope: 1 } }, llm)).status).toBe(400)
  })
})

describe('text helpers', () => {
  test('layout request and lot detection', () => {
    expect(looksLikeLayoutRequest('generate a 20x20 villa')).toBe(true)
    expect(looksLikeLayoutRequest('what is a majlis')).toBe(false)
    expect(lotFromText('\u0661\u0665x\u0662\u0660')).toEqual({ width: 15, depth: 20 })
    expect(latinDigits('\u0663')).toBe('3')
  })
})

describe('knowledge tools and reference layouts (7B4c)', () => {
  test('every reference layout replays through the tools and checks clean', () => {
    const layouts = loadLayouts()
    expect(layouts.length >= 3).toBe(true)
    for (const l of layouts) {
      let s = newRun({ runId: 'r', message: 'x', ar: false, lot: l.lot, lotSource: 'message' })
      let r = act(s, { action: 'set_brief', args: { bedrooms: l.bedrooms, bathrooms: 1 } })
      s = r.state
      r = act(s, { action: 'set_program', args: { rooms: l.rooms.map((x) => ({ name: x.name, type: x.type as never, area: Number((x.w * x.d).toFixed(1)) })) } })
      if (!r.ok) throw new Error(`${l.id}: ${r.result}`)
      s = r.state
      s = act(s, { action: 'set_adjacency', args: { pairs: l.adjacency as never } }).state
      // the whole floor in ONE call, as the model will do it
      r = act(s, { action: 'propose_layout', args: { rooms: l.rooms.map((x) => ({ name: x.name, x: x.x, z: x.z, w: x.w, d: x.d })) } })
      if (!r.ok) throw new Error(`${l.id}: ${r.result}`)
      s = r.state
      const audit = auditOf(s)
      if (audit.hard > 0) throw new Error(`${l.id}: ${auditText(audit)}`)
      r = act(s, { action: 'check_plan', args: {} })
      if ((r.state.lastCheck?.score ?? 0) < 80) throw new Error(`${l.id}: ${r.result}`)
    }
  })

  test('search picks the closest layout by bedrooms and lot', () => {
    const all = loadLayouts()
    expect(searchLayouts({ bedrooms: 4, lotWidth: 20, lotDepth: 20, features: ['majlis'] }, all)[0]?.id).toBe('villa_20x20_4bed_majlis')
    expect(searchLayouts({ bedrooms: 2, lotWidth: 16, lotDepth: 16 }, all)[0]?.id).toBe('house_16x16_2bed')
  })

  test('load_skill note and reference layouts reach the next prompt; limit and stage are enforced', async () => {
    const replies = [
      '{"why":"assume","action":"set_brief","args":{"bedrooms":4,"bathrooms":4,"features":["majlis"]}}',
      '{"why":"zoning","action":"load_skill","args":{"name":"spatial_planning"}}',
      '{"why":"examples","action":"search_reference_layouts","args":{}}',
    ]
    let i = 0
    const seen: string[] = []
    const llm: StepLlm = async (m) => {
      seen.push(m.map((x) => x.content).join('\n'))
      return { ok: true, reply: replies[i++] ?? replies[2]!, model: 'm' }
    }
    let s = fresh()
    for (let k = 0; k < 3; k++) s = (await runStep(s, llm)).state
    expect(stageOf(s)).toBe('program')
    expect(s.knowledge?.length).toBe(3)
    expect(s.log.every((e) => e.ok)).toBe(true)
    await runStep(s, llm)
    expect(seen[seen.length - 1]!.includes('NOTES (already loaded')).toBe(true)
    expect(seen[seen.length - 1]!.includes('villa_20x20_4bed_majlis')).toBe(true)
    // 6 knowledge calls max: later ones are refused
    let t = s
    for (let k = 0; k < 6; k++) t = (await runStep(t, llm)).state
    expect(t.log.filter((e) => !e.ok).length > 0).toBe(true)
    // an unknown note name is refused with the list
    const r = await runStep(fresh(), async () => ({ ok: true, reply: '{"why":"x","action":"load_skill","args":{"name":"nope_note"}}', model: 'm' }))
    expect(r.entry?.ok).toBe(false)
    expect(r.entry?.result.includes('spatial_planning')).toBe(true)
  })

  test('code note says no verified values', () => {
    expect(loadKnowledge('saudi_building_code').text.includes('NO VERIFIED')).toBe(true)
  })
})

describe('two floors with a stair (7B4d)', () => {
  type R = [string, string, number, number, number, number] // name, type, x, z, w, d
  const GROUND: R[] = [
    ['Majlis', 'majlis', 0, 0, 4.5, 5],
    ['Entrance', 'entrance', 4.5, 0, 1.8, 5],
    ['Living', 'living', 6.3, 0, 4, 5],
    ['Dining', 'dining', 10.3, 0, 3.2, 5],
    ['Stair', 'stair', 13.5, 0, 2.5, 5],
    ['Hall', 'hall', 0, 5, 16, 1.5],
    ['Kitchen', 'kitchen', 0, 6.5, 3.4, 5],
    ['Guest Bath', 'bath', 3.4, 6.5, 1.5, 5],
  ]
  const UPPER: R[] = [
    ['Master', 'bed', 0, 0, 4, 5],
    ['Master Bath', 'bath', 4, 0, 1.5, 5],
    ['Bed 2', 'bed', 5.5, 0, 3.2, 5],
    ['Bath 2', 'bath', 8.7, 0, 1.4, 5],
    ['Bed 3', 'bed', 10.1, 0, 3.4, 5],
    ['Stair', 'stair', 13.5, 0, 2.5, 5],
    ['Hall', 'hall', 0, 5, 16, 1.5],
    ['Bed 4', 'bed', 0, 6.5, 3.4, 5],
    ['Bath 3', 'bath', 3.4, 6.5, 1.5, 5],
    ['Family', 'living', 4.9, 6.5, 4, 5],
  ]
  const program = (rows: R[]) => ({ rooms: rows.map(([name, type, , , w, d]) => ({ name, type: type as never, area: Number((w * d).toFixed(1)) })) })
  const placeAll = (s: RunState, rows: R[]): RunState => {
    for (const [name, , x, z, w, d] of rows) {
      const r = act(s, { action: 'place_room', args: { name, w, d, x, z } })
      if (!r.ok) throw new Error(`${name}: ${r.result}`)
      s = r.state
    }
    return s
  }
  const finishFloor = (s: RunState): RunState => {
    for (let k = 0; k < 4 && s.log.length < 999; k++) {
      const c = act(s, { action: 'check_plan', args: {} })
      s = c.state
      const f = act(s, { action: 'finish', args: {} })
      if (f.ok) return f.state
    }
    throw new Error('could not finish the floor')
  }

  function bothFloors(): RunState {
    let s = fresh()
    s = act(s, { action: 'set_brief', args: { bedrooms: 4, bathrooms: 3, floors: 2 } }).state
    expect(s.floors).toBe(2)
    s = act(s, { action: 'set_program', args: program(GROUND) }).state
    s = act(s, { action: 'set_adjacency', args: { pairs: [{ a: 'Entrance', b: 'Majlis', rule: 'adjacent' }] } }).state
    s = placeAll(s, GROUND)
    s = finishFloor(s)
    return s
  }

  test('finishing the ground floor moves on to the upper floor, state reset, ground kept', () => {
    const s = bothFloors()
    expect(s.status).toBe('running')
    expect(s.floor).toBe(1)
    expect(s.program).toBeNull()
    expect(Object.keys(s.placed).length).toBe(0)
    expect(s.ground?.plan.level).toBe('ground')
    expect(stageOf(s)).toBe('program')
    expect(compactState(s).includes('UPPER floor')).toBe(true)
    expect(compactState(s).includes('Stair "Stair"')).toBe(true)
  })

  test('stair rules: needed on both floors, same name, none in a one-floor house', () => {
    let s = fresh()
    s = act(s, { action: 'set_brief', args: { bedrooms: 2, bathrooms: 2, floors: 2 } }).state
    expect(act(s, { action: 'set_program', args: program(GROUND.filter((r) => r[1] !== 'stair')) }).ok).toBe(false)
    expect(act(fresh(), { action: 'set_brief', args: { bedrooms: 2, bathrooms: 2, floors: 3 } }).ok).toBe(false)
    let one = act(fresh(), { action: 'set_brief', args: { bedrooms: 2, bathrooms: 2 } }).state
    expect(act(one, { action: 'set_program', args: program(GROUND) }).ok).toBe(false)
    const up = bothFloors()
    const renamed = program(UPPER)
    renamed.rooms = renamed.rooms.map((r) => (r.type === 'stair' ? { ...r, name: 'Stairs' } : r))
    expect(act(up, { action: 'set_program', args: renamed }).ok).toBe(false)
  })

  test('upper floor: stair is fixed above the ground stair, rooms stay in the ground outline, plans come out aligned', () => {
    let s = bothFloors()
    s = act(s, { action: 'set_program', args: program(UPPER) }).state
    s = act(s, { action: 'set_adjacency', args: { pairs: [{ a: 'Master', b: 'Master Bath', rule: 'adjacent' }] } }).state
    // the stair goes to the ground stair box whatever x,z the model gives
    const st = act(s, { action: 'place_room', args: { name: 'Stair', w: 3, d: 3, x: 1, z: 1 } })
    expect(st.ok).toBe(true)
    expect(st.state.placed.Stair).toEqual({ x: 13.5, z: 0, w: 2.5, d: 5 })
    expect(act(st.state, { action: 'move_room', args: { name: 'Stair', x: 2, z: 2 } }).ok).toBe(false)
    // outside the ground outline is refused
    const out = act(s, { action: 'place_room', args: { name: 'Bed 4', w: 3.4, d: 5, x: 0, z: 9 } })
    expect(out.ok).toBe(false)
    s = placeAll(s, UPPER)
    s = finishFloor(s)
    expect(s.status).toBe('done')
    expect(s.plan?.level).toBe('ground')
    expect(s.upperPlan?.level).toBe('upper')
    expect(s.upperPlan?.frame).toEqual(s.plan?.frame)
    expect(validatePlan(s.plan).ok).toBe(true)
    expect(validatePlan(s.upperPlan).ok).toBe(true)
    // the same fit for both floors, so the stair stays aligned
    const lot = { minX: 0, maxX: 20, minZ: 0, maxZ: 20 }
    const g = fitPlanToLot(s.plan!, lot)
    const u = fitPlanToLot(s.upperPlan!, lot)
    if (!g.ok || !u.ok) throw new Error('fit failed')
    const stairOf = (p: { rooms: { name: string; polygon: number[][] }[] }) => JSON.stringify(p.rooms.find((r) => r.name === 'Stair')?.polygon)
    expect(stairOf(g.plan)).toBe(stairOf(u.plan))
  })

  test('the route saves two messages (ground, then upper) when the run finishes', async () => {
    let s = bothFloors()
    s = act(s, { action: 'set_program', args: program(UPPER) }).state
    s = act(s, { action: 'set_adjacency', args: { pairs: [] } }).state
    s = placeAll(s, UPPER)
    s = act(s, { action: 'check_plan', args: {} }).state
    const saved: { role: string; content: string }[] = []
    const store = {
      getConversation: () => null,
      createConversation: (projectId: string) => ({ id: 'c1', projectId, title: 'New chat' }),
      latestConversation: () => null,
      renameConversation: () => {},
      appendMessage: (m: { role: string; content: string }) => {
        saved.push(m)
        return { id: `m${saved.length}`, ...m }
      },
    }
    const llm: StepLlm = async () => ({ ok: true, reply: '{"why":"done","action":"finish","args":{}}', model: 'm' })
    const res = await handleDesignStep(store as never, { op: 'step', projectId: 'p', state: s }, llm)
    expect(res.status).toBe(200)
    expect(saved.length).toBe(3) // user + ground + upper
    expect(saved[1]?.content.includes('"level":"ground"')).toBe(true)
    expect(saved[2]?.content.includes('"level":"upper"')).toBe(true)
    expect(finalText(s, 'upper').includes('UPPER')).toBe(true)
  })

  test('layout words include floors', () => {
    expect(looksLikeLayoutRequest('2 floors, 4 bedrooms and 3 bath rooms pls')).toBe(true)
    expect(looksLikeLayoutRequest('two floors please')).toBe(true)
  })
})

describe('resume, repeated rejections, no-reply (7B4e)', () => {
  const placeHall = (s: RunState) => act(s, { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 5.5 } }).state

  test('a rejected overlap names the nearest free spot, and that spot works', () => {
    let s = placeHall(upToPlacement())
    const bad = act(s, { action: 'place_room', args: { name: 'Bath 1', w: 2, d: 2, x: 4.5, z: 5.5 } })
    expect(bad.ok).toBe(false)
    const m = bad.result.match(/Nearest free spot for 2 x 2: x=([\d.]+) z=([\d.]+)/)
    if (!m) throw new Error(bad.result)
    const ok = act(s, { action: 'place_room', args: { name: 'Bath 1', w: 2, d: 2, x: Number(m[1]), z: Number(m[2]) } })
    expect(ok.ok).toBe(true)
    expect(suggestSpot(s, { name: 'Bath 1', kind: 'bath', target: 6 }, { w: 2, d: 2 }, { x: 4.5, z: 5.5 })).toEqual({ x: Number(m[1]), z: Number(m[2]) })
    // outside the box also gets a spot
    const out = act(s, { action: 'place_room', args: { name: 'Bath 1', w: 2, d: 2, x: 40, z: 5.5 } })
    expect(out.result.includes('Nearest free spot')).toBe(true)
  })

  test('the same rejected call twice: warning in the prompt and the model order is shifted', async () => {
    let s = placeHall(upToPlacement())
    const calls: { rotate: number | undefined; text: string }[] = []
    const llm: StepLlm = async (m, _a, o) => {
      calls.push({ rotate: o?.rotate, text: m.map((x) => x.content).join('\n') })
      return { ok: true, reply: '{"why":"again","action":"place_room","args":{"name":"Bath 1","w":2,"d":2,"x":4.5,"z":5.5}}', model: 'm' }
    }
    for (let k = 0; k < 3; k++) s = (await runStep(s, llm)).state
    expect(repeatedRejects(s)).toBe(3)
    expect(calls[0]!.rotate).toBe(0)
    expect(calls[2]!.rotate).toBe(1) // shifted after the 2nd identical rejection
    expect(calls[2]!.text.includes('WARNING')).toBe(true)
    expect(calls[0]!.text.includes('WARNING')).toBe(false)
  })

  test('resume keeps the state and the step log and grants more steps', async () => {
    let s = placeHall(upToPlacement())
    const llm: StepLlm = async () => ({ ok: false, error: 'No model produced a reply. gpt: 429 rate_limited' })
    for (let k = 0; k < NO_MODEL_LIMIT; k++) s = (await runStep(s, llm)).state
    expect(s.status).toBe('failed')
    expect(s.log[s.log.length - 1]!.result.includes('429 rate_limited')).toBe(true)
    const before = { log: s.log.length, placed: Object.keys(s.placed).length, max: maxSteps(s) }
    const r = resumeRun(s)
    expect(r.status).toBe('running')
    expect(r.failure).toBeNull()
    expect(r.stuck).toBe(0)
    expect(r.log.length).toBe(before.log)
    expect(Object.keys(r.placed).length).toBe(before.placed)
    expect(maxSteps(r)).toBe(before.max + RESUME_BONUS)
    // it carries on with the next step number, and a finished run is not touched
    const next = await runStep(r, async () => ({ ok: true, reply: '{"why":"x","action":"check_plan","args":{}}', model: 'm' }))
    expect(next.entry?.n).toBe(before.log + 1)
    expect(resumeRun({ ...s, status: 'done' }).status).toBe('done')
  })

  test('the step limit fails the run, and a resume lets it carry on', async () => {
    let s = fresh()
    s = { ...s, log: Array.from({ length: 40 }, (_, i) => ({ n: i + 1, stage: 'brief' as const, action: 'x', why: '', ok: true, result: '' })) }
    const llm: StepLlm = async () => ({ ok: true, reply: '{"why":"x","action":"set_brief","args":{"bedrooms":3,"bathrooms":3}}', model: 'm' })
    const over = await runStep(s, llm)
    expect(over.state.status).toBe('failed')
    const again = await runStep(resumeRun(over.state), llm)
    expect(again.entry?.ok).toBe(true)
  })

  test('brief gate: the agent must ask first when bedrooms or the lot are missing', async () => {
    const brief: StepLlm = async () => ({ ok: true, reply: '{"why":"x","action":"set_brief","args":{"bedrooms":3,"bathrooms":3}}', model: 'm' })
    const vague = newRun({ runId: 'r2', message: 'design me a villa', ar: false, lot: { width: 20, depth: 20 }, lotSource: 'assumed' })
    const r = await runStep(vague, brief)
    expect(r.entry?.ok).toBe(false)
    expect(r.entry?.result.includes('ask_user')).toBe(true)
    expect(statedBedrooms('villa with 4 bedrooms')).toBe(true)
    expect(statedBedrooms('\u0641\u064a\u0644\u0627 4 \u063a\u0631\u0641 \u0646\u0648\u0645')).toBe(true)
    expect(statedBedrooms('villa 20x20')).toBe(false)
    const asked = await runStep(vague, async () => ({ ok: true, reply: '{"why":"missing","action":"ask_user","args":{"questions":["Lot size?","How many bedrooms?"]}}', model: 'm' }))
    expect(asked.state.status).toBe('asked')
    expect(asked.state.asks).toBe(1)
  })

  test('answerRun resumes the same run with the answer in the prompt', async () => {
    const vague = newRun({ runId: 'r3', message: 'design me a villa', ar: false, lot: { width: 20, depth: 20 }, lotSource: 'assumed' })
    const asked = (await runStep(vague, async () => ({ ok: true, reply: '{"why":"m","action":"ask_user","args":{"questions":["Bedrooms?"]}}', model: 'm' }))).state
    const back = answerRun(asked, '4 bedrooms, lot 15x25')
    expect(back.status).toBe('running')
    expect(back.log.length).toBe(asked.log.length)
    let seen = ''
    const r = await runStep(back, async (m) => {
      seen = m.map((x) => x.content).join('\n')
      return { ok: true, reply: '{"why":"ok","action":"set_brief","args":{"bedrooms":4,"bathrooms":4}}', model: 'm' }
    })
    expect(seen.includes('4 bedrooms, lot 15x25')).toBe(true)
    expect(r.entry?.ok).toBe(true)
  })

  test('program gate (preflight) and preloaded sources: no model call is spent reading notes', async () => {
    const prog = { action: 'set_program', args: { rooms: [{ name: 'Majlis', type: 'majlis', area: 30 }, { name: 'Hall', type: 'hall', area: 10 }, { name: 'Bed 1', type: 'bed', area: 14 }] } } as Action
    const s = executeAction(fresh(), { action: 'set_brief', args: { bedrooms: 3, bathrooms: 3 } }).state
    expect(preflight(s, prog)?.includes('saudi_building_code')).toBe(true)
    const pre = ensureSources(s)
    const titles = (pre.knowledge ?? []).map((k) => k.title)
    expect(titles.includes('saudi_building_code') && titles.includes('spatial_planning') && titles.includes('reference layouts')).toBe(true)
    expect(preflight(pre, prog)).toBe(null)
    expect(pre.log.length).toBe(s.log.length)
    // runStep preloads before the model sees the prompt
    let seen = ''
    const r = await runStep(s, async (m) => {
      seen = m.map((x) => x.content).join('\n')
      return { ok: true, reply: JSON.stringify(prog), model: 'm' }
    })
    expect(seen.includes('## spatial_planning')).toBe(true)
    expect(r.entry?.action).toBe('set_program')
  })

  test('batch replies: several place_room calls run in order and stop at the first rejection', async () => {
    const base = placeHall(upToPlacement())
    expect(batchOk(base)).toBe(true)
    expect(buildMessages(base, '')[0]!.content.includes('"actions"')).toBe(true)
    const good = (name: string, w: number, d: number, rel: unknown) => ({ action: 'place_room', args: { name, w, d, rel } })
    const reply = JSON.stringify({ why: 'public side', actions: [good('Majlis', 6, 4, { to: 'Hall', side: 'north', align: 'start' }), good('Bed 1', 4, 4, { to: 'Hall', side: 'south', align: 'start' }), { action: 'place_room', args: { name: 'Kitchen', w: 4, d: 3, x: 0, z: 5 } }, good('Bath 1', 2, 3, { to: 'Bed 1', side: 'east', align: 'start' })] })
    const r = await runStep(base, async () => ({ ok: true, reply, model: 'm' }))
    const added = r.state.log.slice(base.log.length)
    expect(added.map((e) => e.ok)).toEqual([true, true, false])
    expect(added.map((e) => e.action)).toEqual(['place_room', 'place_room', 'place_room'])
    expect(r.state.placed.Majlis != null && r.state.placed['Bed 1'] != null).toBe(true)
    expect(r.state.placed['Bath 1']).toBeUndefined()
    // a malformed batch switches to single replies, and the prompt stops offering batches
    const bad = await runStep(base, async () => ({ ok: true, reply: '{"why":"x","actions":[{"action":"place_room","args":{"name":"Majlis"}}]}', model: 'm' }))
    expect(bad.state.single).toBe(true)
    expect(bad.entry?.result.startsWith('Bad reply')).toBe(true)
    expect(batchOk(bad.state)).toBe(false)
    expect(buildMessages(bad.state, '')[0]!.content.includes('"actions"')).toBe(false)
    // single replies still work, and a batch is limited to 5
    expect(parseReply('{"why":"x","action":"check_plan","args":{}}').ok).toBe(true)
    expect(parseReply(JSON.stringify({ actions: Array.from({ length: 6 }, () => ({ action: 'check_plan' })) })).ok).toBe(false)
  })

  test('a long rate limit stops the run at once, a short one keeps retrying', async () => {
    expect(resetMinutes('All models exhausted. Soonest reset ~11h. 2 models skipped')).toBe(660)
    expect(resetMinutes('retry later')).toBe(0)
    const long = await runStep(fresh(), async () => ({ ok: false, error: '429 rate_limited: Soonest reset ~11h' }))
    expect(long.state.status).toBe('failed')
    expect(long.state.failure?.includes('11')).toBe(true)
    const short = await runStep(fresh(), async () => ({ ok: false, error: '429 rate_limited: Soonest reset ~1m' }))
    expect(short.state.status).toBe('running')
  })

  test('notes are listed from the knowledge folder', () => {
    const names = listSkills()
    expect(names.includes('spatial_planning') && names.includes('saudi_building_code')).toBe(true)
    expect(loadKnowledge('../etc/passwd').text).toBe('')
  })

  test('hard rules: a room under 4 m2 is refused at placement, in the program, and finish refuses a bad plan', () => {
    const small = act(upToPlacement(), { action: 'place_room', args: { name: 'Bath 1', x: 0, z: 0, w: 1.5, d: 2 } })
    expect(small.ok).toBe(false)
    expect(small.result.includes('4')).toBe(true)
    const prog = act(act(fresh(), { action: 'set_brief', args: { bedrooms: 2, bathrooms: 1 } }).state, { action: 'set_program', args: { rooms: [{ name: 'A', type: 'bed', area: 12 }, { name: 'B', type: 'bath', area: 3 }, { name: 'C', type: 'hall', area: 10 }] } })
    expect(prog.ok).toBe(false)
    expect(prog.result.includes('B 3')).toBe(true)
    // finish: a 3 m2 bath forced into a fully placed, checked plan must be refused with the list
    let s = upToPlacement()
    const steps: Action[] = [
      { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 5 } },
      { action: 'place_room', args: { name: 'Majlis', w: 6, d: 4, rel: { to: 'Hall', side: 'north', align: 'start' } } },
      { action: 'place_room', args: { name: 'Entrance', w: 2, d: 4, rel: { to: 'Majlis', side: 'east', align: 'start' } } },
      { action: 'place_room', args: { name: 'Kitchen', w: 4, d: 3, rel: { to: 'Entrance', side: 'east', align: 'start' } } },
      { action: 'place_room', args: { name: 'Bed 1', w: 4, d: 4, rel: { to: 'Hall', side: 'south', align: 'start' } } },
      { action: 'place_room', args: { name: 'Bath 1', w: 2, d: 3, rel: { to: 'Bed 1', side: 'east', align: 'start' } } },
    ]
    for (const a of steps) s = act(s, a).state
    s = act(s, { action: 'check_plan' }).state
    s = { ...s, placed: { ...s.placed, 'Bath 1': { ...s.placed['Bath 1']!, w: 1.5, d: 2 } } }
    const fin = act(s, { action: 'finish' })
    expect(fin.ok).toBe(false)
    expect(fin.result.includes('geometry audit') || fin.result.includes('hard rules')).toBe(true)
    expect(fin.ok).toBe(false)
  })
})

describe('one-shot design and geometry audit', () => {
  const prog = [
    { name: 'Hall', kind: 'hall', target: 18 },
    { name: 'Majlis', kind: 'majlis', target: 24 },
    { name: 'Entrance', kind: 'entrance', target: 8 },
    { name: 'Kitchen', kind: 'kitchen', target: 12 },
    { name: 'Bed 1', kind: 'bed', target: 16 },
    { name: 'Bed 2', kind: 'bed', target: 16 },
    { name: 'Bath 1', kind: 'bath', target: 6 },
  ]
  const good = {
    Hall: { x: 0, z: 5, w: 12, d: 1.5 },
    Majlis: { x: 0, z: 1, w: 6, d: 4 },
    Entrance: { x: 6, z: 1, w: 2, d: 4 },
    Kitchen: { x: 8, z: 1, w: 4, d: 4 },
    'Bed 1': { x: 0, z: 6.5, w: 4, d: 4 },
    'Bed 2': { x: 4, z: 6.5, w: 4, d: 4 },
    'Bath 1': { x: 8, z: 6.5, w: 3, d: 2 },
  }
  const base = { program: prog, pairs: [{ a: 'Kitchen', b: 'Entrance', rule: 'adjacent' as const }], box: { x0: 0, z0: 0, x1: 17, z1: 17 }, lotArea: 400, maxCoverage: 0.55 }

  test('audit: a correct drawing has no hard errors, a wrong one lists each error with numbers', () => {
    const ok = auditPlan({ ...base, placed: good })
    expect(ok.hard).toBe(0)
    const bad = auditPlan({
      ...base,
      placed: { ...good, Kitchen: { x: 7, z: 1, w: 4, d: 4 }, 'Bath 1': { x: 8, z: 6.5, w: 1.5, d: 2 }, 'Bed 2': { x: 4, z: 15, w: 4, d: 4 }, Majlis: undefined as never },
    })
    const codes = bad.issues.map((i) => i.code)
    expect(codes.includes('overlap')).toBe(true)
    expect(codes.includes('area_range')).toBe(true)
    expect(codes.includes('out_of_bounds')).toBe(true)
    expect(codes.includes('missing')).toBe(true)
    expect(bad.issues.find((i) => i.code === 'overlap')?.message.includes('1 x 4')).toBe(true)
    expect(bad.issues.find((i) => i.code === 'out_of_bounds')?.message.includes('2 m past the south edge')).toBe(true)
    expect(auditText(bad).includes('Fix:')).toBe(true)
  })

  test('audit: neighbour rule, access through dead-end rooms, and a moved stair', () => {
    const far = auditPlan({ ...base, placed: { ...good, Kitchen: { x: 13, z: 1, w: 4, d: 4 } } })
    expect(far.issues.some((i) => i.code === 'adjacency' && i.message.includes('gap 5 m'))).toBe(true)
    // a bedroom that only touches another bedroom (a dead end) has no access
    const hidden = auditPlan({ ...base, placed: { ...good, 'Bed 2': { x: 0, z: 10.5, w: 4, d: 4 } } })
    expect(hidden.issues.some((i) => i.code === 'no_access' && i.rooms[0] === 'Bed 2')).toBe(true)
    const stair = auditPlan({ ...base, placed: good, stair: { name: 'Hall', at: { x: 0, z: 5, w: 12, d: 2 } } })
    expect(stair.issues.some((i) => i.code === 'stair_moved')).toBe(true)
  })

  const withProgram = (): RunState => {
    let s: RunState = newRun({ runId: 'o1', message: 'villa 17x17 with 2 bedrooms', ar: false, lot: { width: 20, depth: 20 }, lotSource: 'message' })
    s = act(s, { action: 'set_brief', args: { bedrooms: 2, bathrooms: 1 } }).state
    s = act(s, { action: 'set_program', args: { rooms: prog.map((r) => ({ name: r.name, type: r.kind as never, area: r.target })) } }).state
    return act(s, { action: 'set_adjacency', args: { pairs: base.pairs } }).state
  }
  const layoutReply = (rects: Record<string, { x: number; z: number; w: number; d: number }>) =>
    JSON.stringify({ why: 'whole floor', action: 'propose_layout', args: { rooms: Object.entries(rects).map(([name, r]) => ({ name, ...r })) } })

  test('the whole floor is drawn in ONE call; only the audit errors are repaired; then finish', async () => {
    const s0 = withProgram()
    expect(stageOf(s0)).toBe('placement')
    expect(allowedFor(s0).includes('propose_layout') && !allowedFor(s0).includes('place_room')).toBe(true)
    let seen = ''
    const r = await runStep(s0, async (m) => {
      seen = m.map((x) => x.content).join('\n')
      return { ok: true, reply: layoutReply(good), model: 'm' }
    })
    expect(seen.includes('DESIGN SHEET')).toBe(true)
    expect(r.entry?.ok).toBe(true)
    expect(r.entry?.action).toBe('propose_layout')
    expect(Object.keys(r.state.placed).length).toBe(7)
    expect(stageOf(r.state)).toBe('review')
    expect(allowedFor(r.state).includes('geometry_audit') && allowedFor(r.state).includes('move_room')).toBe(true)
    // one model call so far for the whole floor; now the finish needs only the audit to pass
    let s = r.state
    for (let k = 0; k < 3 && s.status === 'running'; k++) s = act(s, { action: 'finish' }).state
    expect(s.status).toBe('done')
    expect(validatePlan(s.plan).ok).toBe(true)
  })

  test('a drawing with a hard error is accepted for repair, but finish refuses until the audit is clean', () => {
    const s0 = withProgram()
    const r = act(s0, { action: 'propose_layout', args: { rooms: Object.entries({ ...good, Kitchen: { x: 7, z: 1, w: 4, d: 4 } }).map(([name, v]) => ({ name, ...v })) } })
    if (!r.ok) throw new Error(r.result)
    expect(r.result.includes('overlap')).toBe(true)
    const fin = act(r.state, { action: 'finish' })
    if (fin.ok || !fin.result.includes('geometry audit')) throw new Error('FIN ' + fin.ok + ' ' + fin.result)
    // repair exactly that: move the kitchen, audit again
    let s = act(r.state, { action: 'move_room', args: { name: 'Kitchen', x: 8, z: 1 } }).state
    if (auditOf(s).hard !== 0) throw new Error('MOVE ' + auditText(auditOf(s)))
    expect(/(no errors|0 hard)/.test(act(s, { action: 'geometry_audit' }).result)).toBe(true)
  })

  test('too many hard errors: the drawing is refused and nothing is kept; after two refusals it falls back to room by room', () => {
    let s = withProgram()
    const jumble = Object.fromEntries(Object.keys(good).map((n) => [n, { x: 1, z: 1, w: 5, d: 5 }]))
    const rooms = Object.entries(jumble).map(([name, v]) => ({ name, ...v }))
    let r = act(s, { action: 'propose_layout', args: { rooms } })
    expect(r.ok).toBe(false)
    expect(r.result.includes('nothing was kept')).toBe(true)
    expect(Object.keys(r.state.placed).length).toBe(0)
    expect(r.state.oneShotFails).toBe(1)
    expect(r.state.mode).toBeUndefined()
    r = act(r.state, { action: 'propose_layout', args: { rooms } })
    expect(r.state.mode).toBe('rooms')
    expect(r.result.includes('room by room')).toBe(true)
    expect(allowedFor(r.state).includes('place_room')).toBe(true)
    expect(act(r.state, { action: 'place_room', args: { name: 'Hall', w: 12, d: 1.5, x: 0, z: 5 } }).ok).toBe(true)
  })
})

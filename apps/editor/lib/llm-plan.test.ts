import { describe, expect, test } from 'bun:test'
import { acceptPlanReply, extractPlan, validatePlan } from './agent-plan'
import { chatWithFallback, readLlmConfig } from './llm'

const config = readLlmConfig({ LLM_API_KEY: 'k', LLM_MODEL: 'a', LLM_FALLBACK_MODELS: 'b,c' })
const GOOD = '```json\n{"plan":{"rooms":[{"name":"Majlis","polygon":[[0,0],[6,0],[6,5],[0,5]]}]}}\n```'
const OVERLAP =
  '```json\n{"plan":{"rooms":[{"name":"A","polygon":[[0,0],[6,0],[6,5],[0,5]]},{"name":"B","polygon":[[3,1],[9,1],[9,6],[3,6]]}]}}\n```'

type Msg = { content?: string | null; reasoning?: string }
function mockFetch(byModel: Record<string, Msg>) {
  const seen: string[] = []
  const f = (async (_url: unknown, init: { body: string }) => {
    const body = JSON.parse(init.body) as { model: string }
    seen.push(body.model)
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: byModel[body.model] }],
        usage: { prompt_tokens: 10, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 19 } },
      }),
      { status: 200 },
    )
  }) as unknown as typeof fetch
  return { f, seen }
}

describe('final answers only', () => {
  test('a reasoning-only response never becomes a reply or a plan', async () => {
    const { f } = mockFetch({
      a: { content: '', reasoning: GOOD },
      b: { content: null, reasoning: GOOD },
      c: { content: '', reasoning: GOOD },
    })
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f, accept: acceptPlanReply })
    expect(r.ok).toBe(false)
    expect(r.attempts.length).toBe(3)
    expect(r.attempts.every((a) => a.reason === 'empty_reply')).toBe(true)
  })

  test('attempt details carry counts only, never reasoning text', async () => {
    const { f } = mockFetch({ a: { content: '', reasoning: 'SECRET-THOUGHTS' }, b: { content: '', reasoning: 'SECRET-THOUGHTS' }, c: { content: '', reasoning: 'SECRET-THOUGHTS' } })
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f })
    expect(JSON.stringify(r.attempts).includes('SECRET-THOUGHTS')).toBe(false)
    expect(r.attempts[0]?.detail?.includes('reasoning=19')).toBe(true)
  })

  test('falls back to a later model that returns a valid final plan', async () => {
    const { f, seen } = mockFetch({
      a: { content: '', reasoning: GOOD },
      b: { content: OVERLAP },
      c: { content: `Proposed.\n${GOOD}` },
    })
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f, accept: acceptPlanReply })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.model).toBe('c')
      const found = extractPlan(r.reply)
      expect(found).not.toBeNull()
      expect(validatePlan(found?.raw).ok).toBe(true)
    }
    expect(seen.join(',')).toBe('a,b,c')
    expect(r.attempts[1]?.reason).toBe('invalid_plan')
  })

  test('a plan cut off mid-JSON is rejected so the next model is tried', async () => {
    const CUT = 'Proposed.\n```json\n{"plan":{"rooms":[{"name":"Majlis","polygon":[[0,0],[8,0],[8,4],[0,4]]},{"name":"En'
    expect(acceptPlanReply(CUT).ok).toBe(false)
    const { f, seen } = mockFetch({ a: { content: CUT }, b: { content: GOOD } })
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f, accept: acceptPlanReply })
    expect(r.ok).toBe(true)
    expect(seen.join(',')).toBe('a,b')
  })

  test('a model that rejects reasoning/json fields (400) is retried once without them', async () => {
    const bodies: Record<string, unknown>[] = []
    const f = (async (_u: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>
      bodies.push(body)
      if (body.reasoning) return new Response('{"error":"bad"}', { status: 400 })
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'hi' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f })
    expect(r.ok).toBe(true)
    expect(bodies.length).toBe(2)
    expect(bodies[0]?.reasoning).toEqual({ enabled: false })
    expect(bodies[1]?.reasoning).toBeUndefined()
  })

  test('a total time budget stops the model chain', async () => {
    const { f, seen } = mockFetch({ a: { content: '' }, b: { content: '' }, c: { content: '' } })
    const r = await chatWithFallback(config, [{ role: 'user', content: 'x' }], { fetchImpl: f, totalMs: 1000 })
    expect(r.ok).toBe(false)
    expect(seen.length).toBe(0)
  })

  test('plain text answers are accepted; invalid plans are rejected', () => {
    expect(acceptPlanReply('Hello, tell me the rooms.').ok).toBe(true)
    expect(acceptPlanReply(GOOD).ok).toBe(true)
    expect(acceptPlanReply(OVERLAP).ok).toBe(false)
  })
})

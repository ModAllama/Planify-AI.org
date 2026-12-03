import { expect, test } from 'bun:test'
import { chatWithFallback, describeLlm, pingLlm, readLlmConfig } from './llm'

const SECRET = 'sk-test-secret-123'

test('defaults to OpenRouter and reports what is missing', () => {
  const status = describeLlm(readLlmConfig({}))
  expect(status.ok).toBe(false)
  expect(status.provider).toBe('openrouter.ai')
  expect(status.missing).toEqual(['LLM_API_KEY (or OPENAI_API_KEY)', 'LLM_MODEL'])
})

test('LLM_API_KEY wins over OPENAI_API_KEY, which still works alone', () => {
  expect(readLlmConfig({ LLM_API_KEY: 'a', OPENAI_API_KEY: 'b' }).keySource).toBe('LLM_API_KEY')
  const only = readLlmConfig({ OPENAI_API_KEY: 'b', LLM_MODEL: 'm' })
  expect(only.keySource).toBe('OPENAI_API_KEY')
  expect(describeLlm(only).ok).toBe(true)
})

test('status never contains the key', () => {
  const status = describeLlm(readLlmConfig({ LLM_API_KEY: SECRET, LLM_MODEL: 'm' }))
  expect(JSON.stringify(status)).not.toContain(SECRET)
  expect(status.keyPresent).toBe(true)
})

test('base URL is trimmed and validated', () => {
  expect(readLlmConfig({ LLM_BASE_URL: 'https://x.test/v1///' }).baseUrl).toBe('https://x.test/v1')
  const bad = readLlmConfig({ LLM_BASE_URL: 'not a url', LLM_API_KEY: 'a', LLM_MODEL: 'm' })
  expect(describeLlm(bad).ok).toBe(false)
  expect(describeLlm(bad).problems.length).toBe(1)
})

function reply(status: number, content: string | null) {
  return new Response(
    status === 200 ? JSON.stringify({ choices: [{ message: { content } }] }) : `error ${SECRET}`,
    { status },
  )
}

function fakeFetch(steps: Response[], seen: string[] = []) {
  return (async (_url: string, init: RequestInit) => {
    seen.push(JSON.parse(String(init.body)).model)
    const next = steps.shift()
    if (!next) throw new Error('unexpected call')
    return next
  }) as unknown as typeof fetch
}

const base = {
  LLM_API_KEY: SECRET,
  LLM_MODEL: 'main/model',
  LLM_FALLBACK_MODELS: 'second/model, main/model, third/model, second/model',
  LLM_BASE_URL: 'https://x.test/v1',
}
const msg = [{ role: 'user' as const, content: 'hi' }]

test('fallback list is trimmed, deduplicated and excludes the main model', () => {
  expect(readLlmConfig(base).fallbackModels).toEqual(['second/model', 'third/model'])
})

test('main model answers: no fallback used', async () => {
  const seen: string[] = []
  const r = await chatWithFallback(readLlmConfig(base), msg, {
    fetchImpl: fakeFetch([reply(200, 'OK')], seen),
  })
  expect(r.ok && r.model).toBe('main/model')
  expect(r.ok && r.usedFallback).toBe(false)
  expect(seen).toEqual(['main/model'])
})

test('429, empty reply and 5xx move on to the next model', async () => {
  const seen: string[] = []
  const r = await chatWithFallback(readLlmConfig(base), msg, {
    fetchImpl: fakeFetch([reply(429, null), reply(200, '  '), reply(200, 'done')], seen),
  })
  expect(seen).toEqual(['main/model', 'second/model', 'third/model'])
  expect(r.ok && r.model).toBe('third/model')
  expect(r.ok && r.usedFallback).toBe(true)
  expect(r.attempts.map((a) => a.reason)).toEqual(['rate_limited', 'empty_reply', 'ok'])
  expect(JSON.stringify(r)).not.toContain(SECRET)
})

test('a rejected key stops immediately', async () => {
  const seen: string[] = []
  const r = await chatWithFallback(readLlmConfig(base), msg, {
    fetchImpl: fakeFetch([reply(401, null)], seen),
  })
  expect(r.ok).toBe(false)
  expect(seen).toEqual(['main/model'])
})

test('all models failing returns every attempt', async () => {
  const r = await chatWithFallback(readLlmConfig(base), msg, {
    fetchImpl: fakeFetch([reply(500, null), reply(404, null), reply(200, '')]),
  })
  expect(r.ok).toBe(false)
  expect(r.attempts.map((a) => a.reason)).toEqual(['server_error', 'bad_model', 'empty_reply'])
})

test('ping reports the model that answered and never the key', async () => {
  const r = await pingLlm(readLlmConfig(base), fakeFetch([reply(500, null), reply(200, 'OK')]))
  expect(r.ok && r.model).toBe('second/model')
  expect(JSON.stringify(r)).not.toContain(SECRET)
})

test('ping with an empty reply from every model is a failure, not a silent ok', async () => {
  const r = await pingLlm(
    readLlmConfig({ LLM_API_KEY: SECRET, LLM_MODEL: 'm' }),
    fakeFetch([reply(200, '')]),
  )
  expect(r.ok).toBe(false)
})

test('ping refuses to run without configuration', async () => {
  const r = await pingLlm(readLlmConfig({}), (() => {
    throw new Error('must not be called')
  }) as unknown as typeof fetch)
  expect(r.ok).toBe(false)
})

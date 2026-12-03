// Selftest (agent-dev-80): 429 handling. Retry-After is respected, a rate-limited model rests, the other provider goes first, a 404 model is not asked again.
import { chatWithFallback, resetModelHealth, type LlmConfig } from './llm'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
process.env.GROQ_API_KEY = 'k1'
process.env.GEMINI_API_KEY = 'k2'
const cfg: LlmConfig = { baseUrl: 'https://x/v1', baseUrlError: null, apiKey: 'k0', keySource: 'x', model: 'groq:openai/gpt-oss-120b', fallbackModels: ['groq:openai/gpt-oss-20b', 'gemini:gemini-3.5-flash-lite', 'gemini:old-model'], embedModel: null, providerName: null, ignored: [] }
const asked: string[] = []
const mk = (rules: Record<string, { status: number; retry?: string }>): typeof fetch =>
  (async (_u: string, init: { body: string }) => {
    const model = JSON.parse(init.body).model as string
    const url = String(_u)
    const key = `${url.includes('groq') ? 'groq' : 'gemini'}:${model}`
    asked.push(key)
    const r = rules[key]
    if (r) return { ok: false, status: r.status, headers: { get: (n: string) => (n === 'retry-after' ? (r.retry ?? null) : null) }, text: async () => 'busy' }
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'hi' } }] }) }
  }) as unknown as typeof fetch
async function main() {
  resetModelHealth()
  const f = mk({ 'groq:openai/gpt-oss-120b': { status: 429, retry: '30' }, 'groq:openai/gpt-oss-20b': { status: 429, retry: '30' }, 'gemini:old-model': { status: 404 } })
  const r1 = await chatWithFallback(cfg, [{ role: 'user', content: 'x' }], { fetchImpl: f })
  t('answered by the other provider after a 429', r1.ok && r1.model === 'gemini:gemini-3.5-flash-lite', r1)
  t('the 429 carries Retry-After (30 s)', r1.attempts[0]?.retryAfterMs === 30000, r1.attempts[0])
  t('the other provider is tried right after the first 429 (not the same provider)', asked[1]?.startsWith('gemini'), asked)
  asked.length = 0
  await chatWithFallback(cfg, [{ role: 'user', content: 'x' }], { fetchImpl: f })
  t('a resting model is not asked again on the next request', !asked.includes('groq:openai/gpt-oss-120b') || asked.indexOf('gemini:gemini-3.5-flash-lite') < asked.indexOf('groq:openai/gpt-oss-120b'), asked)
  resetModelHealth()
  asked.length = 0
  const only404 = { ...cfg, model: 'gemini:old-model', fallbackModels: ['gemini:gemini-3.5-flash-lite'] }
  await chatWithFallback(only404, [{ role: 'user', content: 'x' }], { fetchImpl: f })
  asked.length = 0
  await chatWithFallback(only404, [{ role: 'user', content: 'x' }], { fetchImpl: f })
  t('a 404 model is not asked again', !asked.includes('gemini:old-model'), asked)
}
main().then(() => { console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0) })

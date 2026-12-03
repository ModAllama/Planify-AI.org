// Server-only LLM settings. Never import this from a client component and never
// prefix these variables with NEXT_PUBLIC_: the API key must stay on the server.
//
//   LLM_PROVIDER     optional preset: openrouter or groq. When set, the preset owns the endpoint:
//                    LLM_BASE_URL and LLM_AGENT_MODEL / LLM_AGENT_FALLBACK_MODELS are ignored, so a
//                    stale line from an older provider can no longer hijack the agent.
//   LLM_BASE_URL     any OpenAI-compatible base URL (default: OpenRouter). Only read without a preset.
//   LLM_API_KEY      the key (falls back to the preset's own key variable, then OPENAI_API_KEY)
//   LLM_MODEL        model id; change this one line to swap models (default: the preset's model)
//   LLM_FALLBACK_MODELS  comma-separated model ids tried in order when the main one fails
//   LLM_EMBED_MODEL  embedding model id (used later for RAG)

export const DEFAULT_LLM_BASE_URL = 'https://openrouter.ai/api/v1'

// Presets for LLM_PROVIDER. openrouter/free is OpenRouter's own router over its free models, so it
// does not go stale when single free model ids change. Check the Groq model id in the Groq console.
// gemini uses Google's OpenAI-compatible endpoint; the free tier covers all listed models.
export const LLM_PRESETS: Record<string, { baseUrl: string; model: string; keyEnv: string }> = {
  openrouter: { baseUrl: DEFAULT_LLM_BASE_URL, model: 'openrouter/free', keyEnv: 'OPENROUTER_API_KEY' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', keyEnv: 'GEMINI_API_KEY' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keyEnv: 'GROQ_API_KEY' },
}

/** Free models the chat's model picker offers, per provider preset. */
export const MODEL_SUGGESTIONS: Record<string, string[]> = {
  openrouter: [
    'openrouter/free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'baidu/ernie-5.5-flash-preview:free',
    'nvidia/nemotron-3.5-super-vl:free',
  ],
  // agent-dev-76: defaults checked against the providers' docs on 2026-12-03; override without code via LLM_GEMINI_MODELS / LLM_GROQ_MODELS (comma list, in order)
  gemini: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  groq: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
}

/** The ordered model list for a provider: the env list when set, else the defaults above. */
export function providerModels(provider: 'gemini' | 'groq', env: Record<string, string | undefined> = process.env): string[] {
  const raw = env[provider === 'gemini' ? 'LLM_GEMINI_MODELS' : 'LLM_GROQ_MODELS']?.trim()
  const list = raw ? raw.split(',').map((m) => m.trim()).filter(Boolean) : []
  return list.length ? list : (MODEL_SUGGESTIONS[provider] ?? [])
}

/**
 * Provider-qualified model ids ("groq:llama-3.3-70b-versatile", "gemini:gemini-2.5-flash",
 * "openrouter:google/gemma-4-31b-it:free") send that one model to its own endpoint with its own key
 * (GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY), so one picker can mix providers.
 * An id without a prefix uses the configured endpoint, exactly as before.
 */
const PROVIDER_PREFIX = /^(groq|gemini|openrouter):(.+)$/i

export function resolveEndpoint(
  config: { baseUrl: string; apiKey: string | null },
  model: string,
  env: Record<string, string | undefined> = process.env,
): { baseUrl: string; apiKey: string | null; model: string; provider: string | null } {
  const m = PROVIDER_PREFIX.exec(model)
  if (!m) return { baseUrl: config.baseUrl, apiKey: config.apiKey, model, provider: null }
  const provider = (m[1] as string).toLowerCase()
  const preset = LLM_PRESETS[provider]
  if (!preset) return { baseUrl: config.baseUrl, apiKey: config.apiKey, model, provider: null }
  const own = env[preset.keyEnv]?.trim() || null
  return { baseUrl: preset.baseUrl, apiKey: own ?? (provider === 'openrouter' ? config.apiKey : null), model: m[2] as string, provider }
}

/** The picker list: the active provider's free shortlist, plus Groq and Gemini when their keys are set. */
export function pickerModels(base: string[], env: Record<string, string | undefined> = process.env): string[] {
  const extra: string[] = []
  if (env.GROQ_API_KEY?.trim()) extra.push(...providerModels('groq', env).map((m) => `groq:${m}`))
  if (env.GEMINI_API_KEY?.trim()) extra.push(...providerModels('gemini', env).map((m) => `gemini:${m}`))
  return [...base, ...extra].filter((m, i, all) => all.indexOf(m) === i)
}

/** Models to try behind the picked one: Groq first (fast, free tier), when its key is set. */
export function safeFallbacks(env: Record<string, string | undefined> = process.env): string[] {
  const list: string[] = []
  if (env.GROQ_API_KEY?.trim()) list.push(...providerModels('groq', env).map((m) => `groq:${m}`))
  if (env.GEMINI_API_KEY?.trim()) list.push(...providerModels('gemini', env).map((m) => `gemini:${m}`))
  return list
}

type Env = Record<string, string | undefined>

export type LlmConfig = {
  baseUrl: string
  baseUrlError: string | null
  apiKey: string | null
  keySource: string | null
  model: string | null
  fallbackModels: string[]
  embedModel: string | null
  /** The active preset name (lowercase), or null when no preset is selected. */
  providerName: string | null
  /** Variables that were set but not used, and why. Shown by /api/agent/status. */
  ignored: string[]
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function readLlmConfig(env: Env = process.env): LlmConfig {
  const providerName = (clean(env.LLM_PROVIDER) ?? '').toLowerCase()
  const preset = LLM_PRESETS[providerName]
  const ignored: string[] = []
  // A provider preset owns the endpoint: an explicit LLM_BASE_URL left over from an older
  // provider (a dead local gateway was the "Sanad unavailable" bug) is ignored on purpose.
  let rawBase: string
  if (preset) {
    rawBase = preset.baseUrl
    if (clean(env.LLM_BASE_URL)) ignored.push(`LLM_BASE_URL (LLM_PROVIDER=${providerName} sets the endpoint)`)
  } else {
    rawBase = clean(env.LLM_BASE_URL) ?? DEFAULT_LLM_BASE_URL
  }
  const model = clean(env.LLM_MODEL) ?? preset?.model ?? null
  let baseUrl = rawBase.replace(/\/+$/, '')
  let baseUrlError: string | null = null
  try {
    const parsed = new URL(baseUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      baseUrlError = 'LLM_BASE_URL must start with http:// or https://'
    }
  } catch {
    baseUrlError = 'LLM_BASE_URL is not a valid URL'
    baseUrl = DEFAULT_LLM_BASE_URL
  }
  const primary = clean(env.LLM_API_KEY)
  const fallback = clean(env.OPENAI_API_KEY)
  const presetKey = preset ? clean(env[preset.keyEnv]) : null
  return {
    baseUrl,
    baseUrlError,
    apiKey: primary ?? presetKey ?? fallback,
    keySource: primary ? 'LLM_API_KEY' : presetKey ? (preset?.keyEnv ?? null) : fallback ? 'OPENAI_API_KEY' : null,
    model,
    fallbackModels: (env.LLM_FALLBACK_MODELS ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter((m, i, all) => m !== '' && m !== model && all.indexOf(m) === i),
    embedModel: clean(env.LLM_EMBED_MODEL),
    providerName: preset ? providerName : null,
    ignored,
  }
}

/**
 * The design agent's models: LLM_AGENT_MODEL / LLM_AGENT_FALLBACK_MODELS when set, else the chat
 * models. With a provider preset the agent variables are ignored — model ids from another
 * provider would all fail against the preset's endpoint.
 */
export function readAgentLlmConfig(env: Env = process.env): LlmConfig {
  const base = readLlmConfig(env)
  const providerName = (clean(env.LLM_PROVIDER) ?? '').toLowerCase()
  const agentModel = clean(env.LLM_AGENT_MODEL)
  if (LLM_PRESETS[providerName] || !agentModel) {
    if (LLM_PRESETS[providerName] && agentModel) {
      return { ...base, ignored: [...base.ignored, `LLM_AGENT_MODEL (LLM_PROVIDER=${providerName} sets the models)`] }
    }
    return base
  }
  return {
    ...base,
    model: agentModel,
    fallbackModels: (env.LLM_AGENT_FALLBACK_MODELS ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter((m, i, all) => m !== '' && m !== agentModel && all.indexOf(m) === i),
  }
}

export type LlmStatus = {
  ok: boolean
  configured: boolean
  missing: string[]
  provider: string
  model: string | null
  fallbackModels: string[]
  embedModel: string | null
  keyPresent: boolean
  keySource: string | null
  problems: string[]
  ignored: string[]
}

/** What the health route may show. It never contains the key or any part of it. */
export function describeLlm(config: LlmConfig): LlmStatus {
  const missing: string[] = []
  if (!config.apiKey) missing.push('LLM_API_KEY (or OPENAI_API_KEY)')
  if (!config.model) missing.push('LLM_MODEL')
  const problems = config.baseUrlError ? [config.baseUrlError] : []
  let provider = config.baseUrl
  try {
    provider = new URL(config.baseUrl).host
  } catch {}
  return {
    ok: missing.length === 0 && problems.length === 0,
    configured: missing.length === 0,
    missing,
    provider,
    model: config.model,
    fallbackModels: config.fallbackModels,
    embedModel: config.embedModel,
    keyPresent: config.apiKey !== null,
    keySource: config.keySource,
    problems,
    ignored: config.ignored,
  }
}

function scrub(text: string, secret: string | null): string {
  let out = secret ? text.split(secret).join('[key]') : text
  out = out.replace(/\s+/g, ' ').trim()
  return out.length > 300 ? `${out.slice(0, 300)}…` : out
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/**
 * The chat's model picker sends its choice in the request body. It swaps only the model id —
 * endpoint, key and fallbacks stay as configured. Anything that is not a plausible model id is
 * ignored, so a junk value can never reroute the request.
 */
export function withModelOverride(config: LlmConfig, requested: unknown): LlmConfig {
  if (typeof requested !== 'string') return config
  const model = requested.trim()
  if (model === '' || model.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9._/:-]*$/.test(model)) return config
  if (model === config.model) return config
  return { ...config, model, fallbackModels: config.fallbackModels.filter((m) => m !== model) }
}

export type Attempt = {
  model: string
  ok: boolean
  status: number | null
  reason:
    | 'ok'
    | 'empty_reply'
    | 'rate_limited'
    | 'server_error'
    | 'bad_model'
    | 'auth'
    | 'network'
    | 'invalid_plan'
    | 'other'
  latencyMs: number
  detail?: string
  /** from the Retry-After header of a 429/503, in ms (agent-dev-80) */
  retryAfterMs?: number
}

export type ChatResult =
  | { ok: true; model: string; reply: string; usedFallback: boolean; attempts: Attempt[] }
  | { ok: false; error: string; attempts: Attempt[] }

/** Retry-After as ms (seconds or an HTTP date), capped at 60 s; undefined when absent */
function retryAfter(res: { headers?: { get?: (n: string) => string | null } }): number | undefined {
  const v = res.headers?.get?.('retry-after')
  if (!v) return undefined
  const n = Number(v)
  const ms = Number.isFinite(n) ? n * 1000 : Date.parse(v) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : undefined
}

/** agent-dev-80: models that answered 429/5xx rest for a while, and models the provider says do not exist are not asked again until restart. */
const cooldown = new Map<string, number>()
const deadModels = new Set<string>()
export function resetModelHealth(): void {
  cooldown.clear()
  deadModels.clear()
}
const providerOf = (m: string): string => /^(groq|gemini|openrouter):/i.exec(m)?.[1]?.toLowerCase() ?? 'default'

function classify(status: number): Attempt['reason'] {
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server_error'
  if (status === 401 || status === 403) return 'auth'
  if (status === 400 || status === 404) return 'bad_model'
  return 'other'
}

// LLM_REASONING_EFFORT: off (default) turns thinking off, low/medium/high sets the effort,
// default sends nothing. OpenRouter docs: reasoning tokens count against max_tokens, so a model that
// thinks can use the whole budget and return an empty answer.
function reasoningField(): Record<string, unknown> | null {
  const value = (process.env.LLM_REASONING_EFFORT ?? 'off').trim().toLowerCase()
  if (value === 'default') return null
  // The `reasoning` field is OpenRouter's. Other providers reject it, so without an explicit
  // LLM_REASONING_EFFORT it is only sent to OpenRouter.
  const provider = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase()
  if (!process.env.LLM_REASONING_EFFORT && provider !== '' && provider !== 'openrouter') return null
  if (value === '' || value === 'off' || value === 'none') return { enabled: false }
  return { effort: value }
}

// Models whose OpenRouter metadata lists response_format. JSON mode is only used for these.
const DEFAULT_JSON_MODELS =
  'openrouter/free,google/gemma-4-31b-it:free,google/gemma-4-26b-a4b-it:free,baidu/ernie-5.5-flash-preview:free,particle-ai/particle-1:free,nvidia/nemotron-3.5-super-vl:free'

// LLM_JSON_MODELS=* sends response_format to every model (for a gateway such as FreeLLMAPI that passes it on).
// Presets other than OpenRouter (Groq, Gemini) accept response_format, so they get it by default.
function jsonModels(): string[] {
  const provider = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase()
  if (!process.env.LLM_JSON_MODELS && provider !== '' && provider !== 'openrouter') return ['*']
  return (process.env.LLM_JSON_MODELS ?? DEFAULT_JSON_MODELS)
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '')
}

async function askOnce(
  config: LlmConfig,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  wantJson = false,
  plain = false,
  extraBody: Record<string, unknown> = {},
): Promise<{ attempt: Attempt; reply: string }> {
  const started = Date.now()
  const ep = resolveEndpoint(config, model)
  if (!ep.apiKey) {
    return { reply: '', attempt: { model, ok: false, status: null, reason: 'auth', latencyMs: 0, detail: `No API key for ${ep.provider ?? 'this model'}` } }
  }
  const sendJson = ep.provider === null ? jsonModels().includes('*') || jsonModels().includes(model) : ep.provider !== 'openrouter' || jsonModels().includes(ep.model)
  const reasoning = ep.provider === null || ep.provider === 'openrouter' ? reasoningField() : null
  try {
    const response = await fetchImpl(`${ep.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ep.apiKey}` },
      body: JSON.stringify({
        model: ep.model,
        max_tokens: maxTokens,
        messages,
        // plain = a second try without the optional fields, for a model that rejects them (HTTP 400).
        ...(!plain && reasoning ? { reasoning } : {}),
        ...(!plain && wantJson && sendJson ? { response_format: { type: 'json_object' } } : {}),
        ...extraBody,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    const latencyMs = Date.now() - started
    if (!response.ok) {
      return {
        reply: '',
        attempt: {
          model,
          ok: false,
          status: response.status,
          reason: classify(response.status),
          latencyMs,
          detail: scrub(text, ep.apiKey),
          ...(retryAfter(response) ? { retryAfterMs: retryAfter(response) as number } : {}),
        },
      }
    }
    let reply = ''
    let finishReason = ''
    let usageNote = ''
    try {
      const json = JSON.parse(text) as {
        choices?: { finish_reason?: string; message?: { content?: unknown } }[]
        usage?: {
          prompt_tokens?: number
          completion_tokens?: number
          completion_tokens_details?: { reasoning_tokens?: number }
        }
      }
      const content = json.choices?.[0]?.message?.content
      finishReason = json.choices?.[0]?.finish_reason ?? ''
      // Counts only. The provider's reasoning text is never read, kept or logged.
      const u = json.usage
      usageNote = `prompt=${u?.prompt_tokens ?? '?'} completion=${u?.completion_tokens ?? '?'} reasoning=${u?.completion_tokens_details?.reasoning_tokens ?? '?'}`
      if (typeof content === 'string') reply = content.trim()
      else if (Array.isArray(content)) {
        reply = content
          .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : ''))
          .join('')
          .trim()
      }
    } catch {
      return {
        reply: '',
        attempt: {
          model,
          ok: false,
          status: response.status,
          reason: 'other',
          latencyMs,
          detail: 'Provider reply was not JSON',
        },
      }
    }
    if (reply === '') {
      return {
        reply,
        attempt: {
          model,
          ok: false,
          status: response.status,
          reason: 'empty_reply',
          latencyMs,
          detail: `finish=${finishReason || '?'} ${usageNote}`,
        },
      }
    }
    return { reply, attempt: { model, ok: true, status: response.status, reason: 'ok', latencyMs } }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return {
      reply: '',
      attempt: {
        model,
        ok: false,
        status: null,
        reason: 'network',
        latencyMs: Date.now() - started,
        detail: scrub(message, ep.apiKey),
      },
    }
  }
}

/**
 * Ask the main model; on 429, 5xx, a network error, a bad model id or an empty
 * reply, try the next model in LLM_FALLBACK_MODELS. A rejected key (401/403)
 * stops at once, since every model would fail the same way. The result says
 * which model answered and lists every attempt.
 */
export async function chatWithFallback(
  config: LlmConfig,
  messages: ChatMessage[],
  options: {
    maxTokens?: number
    timeoutMs?: number
    fetchImpl?: typeof fetch
    /** Ask for a JSON object (only sent to models that list response_format). */
    json?: boolean
    /** Extra request fields, for example temperature. */
    extraBody?: Record<string, unknown>
    /** Total time budget for all models together, in ms. Default: none. */
    totalMs?: number
    /** Retry the same model once on a busy (429) or empty answer. Off by default. */
    retryBusy?: boolean
    /** Judges a final reply. A rejection counts as a failed attempt and the next model is tried. */
    accept?: (reply: string) => { ok: true } | { ok: false; detail: string }
  } = {},
): Promise<ChatResult> {
  const attempts: Attempt[] = []
  const all = [config.model, ...config.fallbackModels].filter((m): m is string => m !== null)
  // dead ids (404) are dropped while others remain; models still resting after a 429 go last
  const alive = all.filter((m) => !deadModels.has(m))
  const nowMs = Date.now()
  const rested = (m: string) => (cooldown.get(m) ?? 0) <= nowMs
  let models = [...(alive.length ? alive : all)].sort((a, b) => Number(!rested(a)) - Number(!rested(b)))
  if (models.length && models.every((m) => !rested(m)) && !options.fetchImpl) {
    const soonest = Math.min(...models.map((m) => cooldown.get(m) ?? 0)) - nowMs
    if (soonest > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(soonest, 8000)))
  }
  const triedNow = new Set<string>()
  if (!(config.apiKey || models.some((m) => resolveEndpoint(config, m).apiKey)) || models.length === 0 || config.baseUrlError) {
    return { ok: false, error: 'LLM is not configured', attempts }
  }
  const deadline = Date.now() + (options.totalMs ?? Number.POSITIVE_INFINITY)
  // A rejected key ends only the models that use that endpoint, so Groq can still answer behind a bad OpenRouter key.
  const badEndpoints = new Set<string>()
  let lastFailedProvider: string | null = null
  for (let index = 0; index < models.length; index++) {
    // after a failure, a model from the OTHER provider goes first (its limit is separate)
    if (lastFailedProvider) {
      const j = models.findIndex((m, k) => k >= index && providerOf(m) !== lastFailedProvider && rested(m))
      if (j > index) models = [...models.slice(0, index), models[j] as string, ...models.slice(index).filter((_, k) => k + index !== j)]
    }
    const model = models[index] as string
    triedNow.add(model)
    if (badEndpoints.has(resolveEndpoint(config, model).baseUrl)) continue
    // One retry on the same model for a busy or empty answer, then the next model.
    for (let tryNo = 0; tryNo < (options.retryBusy ? 2 : 1); tryNo++) {
      const remaining = deadline - Date.now()
      if (remaining < 4000) {
        return { ok: false, error: 'Time budget used up before every model was tried', attempts }
      }
      const ask = (plain: boolean) =>
        askOnce(
          config,
          model,
          messages,
          options.maxTokens ?? 1024,
          options.fetchImpl ?? fetch,
          Math.min(options.timeoutMs ?? 60_000, remaining),
          options.json === true,
          plain,
          options.extraBody,
        )
      let first = await ask(false)
      const epNow = resolveEndpoint(config, model)
      const sentExtras = (epNow.provider === null || epNow.provider === 'openrouter' ? reasoningField() !== null : false) || (options.json === true && (epNow.provider === null ? jsonModels().includes('*') || jsonModels().includes(model) : epNow.provider !== 'openrouter' || jsonModels().includes(epNow.model)))
      if (first.attempt.status === 400 && sentExtras) first = await ask(true)
      const { attempt, reply } = first
      const verdict = attempt.ok && options.accept ? options.accept(reply) : { ok: true as const }
      if (!verdict.ok) {
        attempts.push({ ...attempt, ok: false, reason: 'invalid_plan', detail: verdict.detail })
        break
      }
      attempts.push(attempt)
      if (!attempt.ok) {
        lastFailedProvider = providerOf(model)
        if (attempt.reason === 'rate_limited') cooldown.set(model, Date.now() + (attempt.retryAfterMs ?? 30_000))
        else if (attempt.reason === 'server_error') cooldown.set(model, Date.now() + (attempt.retryAfterMs ?? 10_000))
        else if (attempt.reason === 'bad_model' && attempt.status === 404) deadModels.add(model)
      }
      if (attempt.ok) return { ok: true, model, reply, usedFallback: index > 0, attempts }
      if (attempt.reason === 'auth') {
        badEndpoints.add(epNow.baseUrl)
        if (models.every((m) => badEndpoints.has(resolveEndpoint(config, m).baseUrl))) return { ok: false, error: 'The API key was rejected (401/403)', attempts }
        break
      }
      // A Groq 400 "Tool choice is none, but model called a tool" is the model's own slip: try the same model once more, then the next.
      const again = attempt.reason === 'rate_limited' || (attempt.status === 400 && /tool choice is none/i.test(attempt.detail ?? ''))
      if (!again) break
      // a long Retry-After means: go to the next model now, do not wait here
      if ((attempt.retryAfterMs ?? 0) > 3000) break
      await new Promise((resolve) => setTimeout(resolve, Math.max(1500, attempt.retryAfterMs ?? 0)))
    }
  }
  return { ok: false, error: 'No model produced a reply', attempts }
}

export type PingResult =
  | {
      ok: true
      model: string
      usedFallback: boolean
      latencyMs: number
      reply: string
      attempts: Attempt[]
    }
  | { ok: false; latencyMs: number; error: string; attempts: Attempt[] }

/** One tiny request through the same fallback path the chat will use. */
export async function pingLlm(
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 25_000,
): Promise<PingResult> {
  const started = Date.now()
  const result = await chatWithFallback(
    config,
    [{ role: 'user', content: 'Reply with the single word OK.' }],
    { maxTokens: 16, timeoutMs, fetchImpl },
  )
  const latencyMs = Date.now() - started
  if (result.ok) {
    return {
      ok: true,
      model: result.model,
      usedFallback: result.usedFallback,
      latencyMs,
      reply: result.reply,
      attempts: result.attempts,
    }
  }
  return { ok: false, latencyMs, error: result.error, attempts: result.attempts }
}

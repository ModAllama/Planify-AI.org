import { handleDesignStart, handleDesignStep } from '@/lib/agent-design'
import { plansEnabled } from '@/lib/agent-plan'
import { getAgentStore } from '@/lib/agent-store-server'
import type { StepLlm } from '@/lib/design-agent'
import { chatWithFallback, readAgentLlmConfig, safeFallbacks, withModelOverride } from '@/lib/llm'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'cache-control': 'no-store' }

/**
 * POST /api/agent/design  { op: 'start', projectId, message, locale?, lot? }  -> { state }
 *                         { op: 'step', projectId, state, userText?, conversationId? | newConversation? } -> { state, entry }
 * Models: LLM_AGENT_MODEL / LLM_AGENT_FALLBACK_MODELS if set, else the chat models (LLM_MODEL...).
 * A provider preset (LLM_PROVIDER) always owns the models — see readAgentLlmConfig.
 */
export async function POST(request: Request) {
  if (!plansEnabled()) {
    return Response.json({ error: 'design_disabled' }, { status: 409, headers: NO_STORE })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400, headers: NO_STORE })
  }
  const op = (body as { op?: unknown } | null)?.op
  if (op === 'start') {
    const r = handleDesignStart(body)
    return Response.json(r.body, { status: r.status, headers: NO_STORE })
  }
  try {
    const store = await getAgentStore()
    // The chat's model picker sends its choice as body.model; it swaps only the model id.
    const config = withModelOverride(readAgentLlmConfig(), (body as { model?: unknown } | null)?.model)
    const llm: StepLlm = async (messages, accept, options) => {
      // Shift the model order when asked (repeated rejection or no answer), so another model goes first.
      let order = [config.model, ...config.fallbackModels].filter((m): m is string => m !== null)
      // Optional model per stage (set in .env.local). Cheap model for the small steps, stronger one for the layout.
      // The model picked in the chat always wins. Unset means no change.
      const picked = typeof (body as { model?: unknown } | null)?.model === 'string' && (body as { model: string }).model !== ''
      const heavy = options?.stage === 'placement' || options?.stage === 'program'
      const routed = picked ? undefined : (heavy ? process.env.LLM_AGENT_MODEL_PLAN : process.env.LLM_AGENT_MODEL_FAST)?.trim()
      if (routed) order = [routed, ...order.filter((m) => m !== routed)]
      // Safe default: behind every model there are the Groq/Gemini models (when their keys are set).
      order = [...order, ...safeFallbacks().filter((m) => !order.includes(m))]
      const shift = order.length > 0 ? (options?.rotate ?? 0) % order.length : 0
      const rotated = [...order.slice(shift), ...order.slice(0, shift)]
      const useConfig = shift > 0 ? { ...config, model: rotated[0] ?? config.model, fallbackModels: rotated.slice(1) } : config
      const res = await chatWithFallback(useConfig, messages, {
        retryBusy: true,
        maxTokens: Number(process.env.LLM_STEP_MAX_TOKENS) || 700,
        timeoutMs: Number(process.env.LLM_STEP_TIMEOUT_MS) || 25_000,
        totalMs: Number(process.env.LLM_STEP_TOTAL_MS) || 50_000,
        json: true,
        extraBody: { temperature: 0.2 },
        accept,
      })
      if (res.ok) return { ok: true, reply: res.reply, model: res.model }
      // Say WHY each model failed (rate limit, empty reply, not JSON), so the step log is useful.
      const why = res.attempts
        .slice(-6)
        .map((a) => `${a.model}: ${a.status ?? '-'} ${a.reason}${a.detail ? ` (${String(a.detail).slice(0, 60)})` : ''}`)
        .join(' | ')
      return { ok: false, error: why ? `${res.error}. ${why}` : res.error }
    }
    const r = await handleDesignStep(store, body, llm)
    return Response.json(r.body, { status: r.status, headers: NO_STORE })
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    return Response.json({ error: 'design_unavailable', detail }, { status: 500, headers: NO_STORE })
  }
}

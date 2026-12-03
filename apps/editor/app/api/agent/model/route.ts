import { parseModelBody } from '@/lib/design-loop-core'
import { plansEnabled } from '@/lib/agent-plan'
import { chatWithFallback, readAgentLlmConfig, safeFallbacks, withModelOverride } from '@/lib/llm'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'cache-control': 'no-store' }

/**
 * POST /api/agent/model  { model?, messages: [{ role, content }] }  ->  { ok: true, text, model } | { ok: false, error, fatal?, attempts }
 * One request = one model call for the design loop (agent-dev-62). The provider key stays here, on the server.
 * Models: the agent models (LLM_PROVIDER=groq uses the Groq preset), then the safe fallbacks. The model picked in the chat wins.
 * Full detail goes to the server console as "[sanad] ..." lines; the client only gets the reason codes.
 */
export async function POST(request: Request) {
  if (!plansEnabled()) return Response.json({ ok: false, error: 'design_disabled', fatal: true, attempts: [] }, { status: 409, headers: NO_STORE })
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return Response.json({ ok: false, error: 'invalid_request' }, { status: 400, headers: NO_STORE })
  }
  const body = parseModelBody(raw)
  if (!body.ok) return Response.json({ ok: false, error: body.error }, { status: 400, headers: NO_STORE })
  try {
    const config = withModelOverride(readAgentLlmConfig(), body.model)
    const order = [config.model, ...config.fallbackModels].filter((m): m is string => m !== null)
    const withSafe = [...order, ...safeFallbacks().filter((m) => !order.includes(m))]
    const useConfig = { ...config, model: withSafe[0] ?? config.model, fallbackModels: withSafe.slice(1) }
    const res = await chatWithFallback(useConfig, body.messages, {
      retryBusy: true,
      maxTokens: Number(process.env.LLM_LOOP_MAX_TOKENS) || 3000,
      timeoutMs: Number(process.env.LLM_LOOP_TIMEOUT_MS) || 45_000,
      totalMs: Number(process.env.LLM_LOOP_TOTAL_MS) || 90_000,
      json: true,
      extraBody: { temperature: 0.2 },
    })
    if (res.ok) return Response.json({ ok: true, text: res.reply, model: res.model }, { headers: NO_STORE })
    const attempts = res.attempts.map((a) => ({ model: a.model, reason: a.reason }))
    console.warn('[sanad] model attempts failed:', res.error, JSON.stringify(res.attempts.map((a) => ({ model: a.model, status: a.status, reason: a.reason, detail: a.detail?.slice(0, 120) }))))
    // A wrong key, an unknown model or no configuration cannot be fixed by asking again: the loop stops at once.
    const last = attempts[attempts.length - 1]?.reason
    const fatal = attempts.length === 0 || attempts.every((a) => a.reason === 'auth' || a.reason === 'bad_model')
    return Response.json({ ok: false, error: last ?? 'not_configured', fatal, attempts }, { headers: NO_STORE })
  } catch (cause) {
    console.warn('[sanad] model route failed:', cause)
    return Response.json({ ok: false, error: 'model_unavailable', attempts: [] }, { status: 500, headers: NO_STORE })
  }
}

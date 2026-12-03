import { describeLlm, MODEL_SUGGESTIONS, pickerModels, readAgentLlmConfig, readLlmConfig } from '@/lib/llm'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * GET /api/agent/status — what the running server actually loaded for Sanad: endpoint host,
 * models, whether a key arrived and from which variable, and which stale variables were ignored.
 * The key itself is never shown. Open http://localhost:3002/api/agent/status after changing .env
 * or .env.local and restarting the dev server to confirm the new settings took effect. The chat's
 * model picker also reads this: `models` is the free shortlist for the active provider.
 */
export function GET() {
  const chatConfig = readLlmConfig()
  const chat = describeLlm(chatConfig)
  const design = describeLlm(readAgentLlmConfig())
  const hints: string[] = []
  if (!chat.keyPresent) hints.push('No API key loaded. Set LLM_API_KEY in the repo-root .env.local (or .env) and restart the dev server.')
  if (!chat.model) hints.push('No model set. Add LLM_MODEL (for example openrouter/free) or LLM_PROVIDER=openrouter.')
  if (/^(127\.|localhost|\[::1\])/.test(chat.provider)) {
    hints.push('The endpoint is a local address. Requests fail unless that local gateway is running.')
  }
  if (chat.ignored.length > 0) hints.push('Some variables were set but ignored; see "ignored".')
  if (chat.ok && hints.length === 0) hints.push('Configuration looks good. If Sanad still fails, read the dev server log for the per-attempt reason.')
  const provider = chatConfig.providerName
  const models = pickerModels(
    provider
      ? (MODEL_SUGGESTIONS[provider] ?? [chat.model, ...chat.fallbackModels].filter((m): m is string => m !== null))
      : [chat.model, ...chat.fallbackModels].filter((m): m is string => m !== null),
  )
  return Response.json(
    {
      chat,
      design: { model: design.model, fallbackModels: design.fallbackModels, ignored: design.ignored },
      provider,
      models,
      tools: (process.env.PASCAL_AGENT_TOOLS ?? '').trim() === 'true',
      hints,
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}

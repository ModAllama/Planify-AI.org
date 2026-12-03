import { handleChatDelete, handleChatGet, handleChatPost } from '@/lib/agent-chat'
import { getAgentStore } from '@/lib/agent-store-server'
import { acceptPlanReply, plansEnabled } from '@/lib/agent-plan'
import { chatToolsEnabled } from '@/lib/agent-chat'
import { chatWithFallback, describeLlm, readLlmConfig, withModelOverride } from '@/lib/llm'
import { visionConfig, withImageNote, withImages } from '@/lib/vision'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// JSON mode only when the last user message asks for a layout, so normal answers stay plain text.
function wantsPlan(messages: { role: string; content: string }[]): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
  return /villa|vila|floor ?plan|layout|rooms?|generate|design|\u0641\u064a\u0644\u0627|\u0645\u062e\u0637\u0637|\u063a\u0631\u0641|\u062a\u0635\u0645\u064a\u0645|\u0635\u0645\u0645/i.test(last)
}

const NO_STORE = { 'cache-control': 'no-store' }

function reply(result: { status: number; body: unknown }) {
  return Response.json(result.body, { status: result.status, headers: NO_STORE })
}

async function withStore<T>(
  work: (store: Awaited<ReturnType<typeof getAgentStore>>) => Promise<T> | T,
) {
  try {
    return await work(await getAgentStore())
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return Response.json(
      { error: 'agent_store_unavailable', detail: message },
      { status: 500, headers: NO_STORE },
    )
  }
}

/** GET /api/agent/chat?projectId=ID[&conversationId=ID]  history of a project */
export async function GET(request: Request) {
  const url = new URL(request.url)
  return withStore((store) =>
    reply(
      handleChatGet(
        store,
        url.searchParams.get('projectId'),
        url.searchParams.get('conversationId'),
      ),
    ),
  )
}

/** POST /api/agent/chat  { projectId, message, conversationId? | newConversation? } */
export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400, headers: NO_STORE })
  }
  return withStore(async (store) => {
    // The chat's model picker sends its choice as body.model; it swaps only the model id.
    const config = withModelOverride(readLlmConfig(), (body as { model?: unknown } | null)?.model)
    // The dev-server log gets the real reason a request failed (provider, model, key source,
    // per-attempt status). The key itself is never logged. The chat only shows a friendly message.
    const logFailure = (error: string, attempts: unknown) => {
      const s = describeLlm(config)
      console.warn(
        `[sanad] chat failed: ${error}. provider=${s.provider} model=${s.model ?? '-'} fallbacks=[${s.fallbackModels.join(', ')}] key=${s.keyPresent ? (s.keySource ?? 'set') : 'MISSING'} attempts=`,
        attempts,
      )
    }
    return reply(
      await handleChatPost(store, body, async (messages, images) => {
        const ask = (cfg: typeof config, msgs: typeof messages) =>
          chatWithFallback(cfg, msgs, {
            maxTokens: Number(process.env.LLM_MAX_TOKENS) || 2500,
            timeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 30_000,
            totalMs: Number(process.env.LLM_TOTAL_MS) || 75_000,
            json: !images?.length && !chatToolsEnabled() && plansEnabled() && wantsPlan(messages),
            retryBusy: true,
            ...(!chatToolsEnabled() && plansEnabled() ? { accept: acceptPlanReply } : {}),
          })
        if (!images?.length) {
          const res = await ask(config, messages)
          if (!res.ok) logFailure(res.error, res.attempts)
          return res
        }
        // With an image: a vision-capable model first, then the same question as text only.
        const seen = await ask(visionConfig(config), withImages(messages, images))
        if (seen.ok) return seen
        console.warn('[sanad] image request failed, answering without the image:', seen.attempts)
        const res = await ask(config, withImageNote(messages, images.length))
        if (!res.ok) logFailure(res.error, res.attempts)
        return res
      }),
    )
  })
}

/** DELETE /api/agent/chat?projectId=ID&conversationId=ID */
export async function DELETE(request: Request) {
  const url = new URL(request.url)
  return withStore((store) =>
    reply(
      handleChatDelete(
        store,
        url.searchParams.get('projectId'),
        url.searchParams.get('conversationId'),
      ),
    ),
  )
}

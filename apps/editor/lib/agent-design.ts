import { z } from 'zod'
import { PROJECT_ID } from './agent-chat'
import { type AgentStore, type ConversationRow, DEFAULT_CONVERSATION_TITLE } from './agent-store'
import { runStep, type StepLlm } from './design-agent'
import { lotFromText } from './design-brief'
import { BEST_EFFORT, CODE_BUILT, newRun, type RunState, salvage } from './design-state'

// Step 7B4 (agent loop): the route handler. Two operations:
//   start  -> makes the run state (lot, language) and returns it
//   step   -> runs ONE agent step (one short model call + the tool it chose) and returns the new state
// The panel calls "step" in a loop and shows the step log. The state travels with the client, so the
// server keeps nothing between calls. A finished run (or a list of questions) is saved to the chat.

const meta = {
  projectId: PROJECT_ID,
  conversationId: z.string().min(1).max(100).optional(),
  newConversation: z.boolean().optional(),
}

export const startSchema = z.object({
  op: z.literal('start'),
  ...meta,
  message: z.string().trim().min(1).max(8000),
  locale: z.string().max(20).optional(),
  lot: z.object({ width: z.number().min(8).max(500), depth: z.number().min(8).max(500) }).optional(),
  front: z.enum(['n', 's', 'e', 'w']).optional(),
})

export const stepSchema = z.object({
  op: z.literal('step'),
  ...meta,
  userText: z.string().trim().min(1).max(8000).optional(),
  state: z.custom<RunState>(
    (v) =>
      !!v &&
      typeof v === 'object' &&
      typeof (v as RunState).runId === 'string' &&
      Array.isArray((v as RunState).log) &&
      typeof (v as RunState).placed === 'object' &&
      typeof (v as RunState).lot?.width === 'number' &&
      typeof (v as RunState).lot?.depth === 'number' &&
      typeof (v as RunState).message === 'string',
  ),
})

const DEFAULT_LOT = { width: 20, depth: 20 }

function titleFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > 60 ? `${oneLine.slice(0, 60)}...` : oneLine
}

function resolveConversation(
  store: AgentStore,
  m: { projectId: string; conversationId?: string; newConversation?: boolean },
): ConversationRow | null {
  if (m.conversationId) {
    const c = store.getConversation(m.conversationId)
    return c && c.projectId === m.projectId ? c : null
  }
  if (m.newConversation) return store.createConversation(m.projectId)
  return store.latestConversation(m.projectId) ?? store.createConversation(m.projectId)
}

export const QUESTIONS_MODEL = 'design agent (questions)'

export function finalText(state: RunState, which: 'ground' | 'upper' = 'ground'): string {
  const ar = state.ar
  const steps = state.log.map((e) => `${e.n}. ${e.action} ${e.ok ? 'ok' : 'rejected'}${e.why ? ` - ${e.why}` : ''}`).join('\n')
  if (which === 'upper') {
    const h = ar ? '\u0627\u0644\u062f\u0648\u0631 \u0627\u0644\u0639\u0644\u0648\u064a (\u0645\u0639\u0627\u064a\u0646\u0629 \u0641\u0642\u0637). \u0637\u0628\u0642 \u0647\u0630\u0627 \u0627\u0644\u0645\u062e\u0637\u0637 \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u062a\u0648\u0649 \u0627\u0644\u062b\u0627\u0646\u064a.' : `UPPER floor of the same house (preview only). Apply it to the level above the ground floor, after applying the ground floor plan.`
    return `${h}\n\`\`\`json\n${JSON.stringify({ plan: state.upperPlan })}\n\`\`\``
  }
  const built = state.failure === CODE_BUILT
  const best = state.failure === BEST_EFFORT || built
  const head = ar
    ? `\u0645\u062e\u0637\u0637 \u0645\u0642\u062a\u0631\u062d \u0645\u0646 \u0645\u0633\u0627\u0639\u062f \u0627\u0644\u062a\u0635\u0645\u064a\u0645 (\u0645\u0639\u0627\u064a\u0646\u0629 \u0641\u0642\u0637). \u0627\u0644\u0646\u062a\u064a\u062c\u0629 ${state.lastCheck?.score ?? '?'}/100${best ? ' \u0645\u0639 \u0645\u0644\u0627\u062d\u0638\u0627\u062a \u064a\u0645\u0643\u0646 \u062a\u062d\u0633\u064a\u0646\u0647\u0627' : ''}.${built ? ' \u0647\u0630\u0627 \u0645\u062e\u0637\u0637 \u0623\u0648\u0644\u064a \u0631\u0633\u0645\u0647 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062c \u0645\u0646 \u0645\u0639\u0644\u0648\u0645\u0627\u062a\u0643 \u0644\u0623\u0646 \u0633\u0646\u062f \u0644\u0645 \u064a\u0631\u062f.' : ''}`
    : `Proposed layout from the design agent (preview only). Check score ${state.lastCheck?.score ?? '?'}/100${best ? ' (best effort, some points can be improved)' : ''}.${built ? ' Starting plan drawn by the code from your brief because the model did not answer.' : ''}`
  const floorTag = state.upperPlan ? (ar ? ' (\u0627\u0644\u062f\u0648\u0631 \u0627\u0644\u0623\u0631\u0636\u064a)' : ' (GROUND floor, the upper floor is in the next message)') : ''
  return `${head}${floorTag}\n\`\`\`json\n${JSON.stringify({ plan: state.plan })}\n\`\`\`${best ? '' : `\n${ar ? '\u0627\u0644\u062e\u0637\u0648\u0627\u062a' : 'Steps'}:\n${steps}`}`
}

export function handleDesignStart(rawBody: unknown): { status: number; body: unknown } {
  const parsed = startSchema.safeParse(rawBody)
  if (!parsed.success) return { status: 400, body: { error: 'invalid_request' } }
  const { message, locale, lot, front } = parsed.data
  const fromText = lotFromText(message)
  const useLot = fromText ?? lot ?? DEFAULT_LOT
  const state = newRun({
    runId: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    message,
    ar: (locale ?? '').startsWith('ar'),
    lot: useLot,
    lotSource: fromText ? 'message' : lot ? 'site' : 'assumed',
    ...(front ? { front } : {}),
  })
  return { status: 200, body: { state } }
}

export async function handleDesignStep(
  store: AgentStore,
  rawBody: unknown,
  llm: StepLlm,
): Promise<{ status: number; body: unknown }> {
  const parsed = stepSchema.safeParse(rawBody)
  if (!parsed.success) return { status: 400, body: { error: 'invalid_request' } }
  const { state, userText, ...m } = parsed.data
  const step = await runStep(state, llm)
  // A run that would fail still draws what it has: the user sees a plan, the score is information only.
  const next = step.state.status === 'failed' ? salvage(step.state) : step.state
  if (next.status === 'done' || next.status === 'asked') {
    const conversation = resolveConversation(store, m)
    if (!conversation) return { status: 404, body: { error: 'conversation_not_found' } }
    const text = userText ?? next.message
    store.appendMessage({ conversationId: conversation.id, role: 'user', content: text })
    if (conversation.title === DEFAULT_CONVERSATION_TITLE) store.renameConversation(conversation.id, titleFrom(text))
    const content =
      next.status === 'done'
        ? finalText(next)
        : `${next.ar ? '\u0623\u062d\u062a\u0627\u062c \u0645\u0639\u0631\u0641\u0629 \u0627\u0644\u062a\u0627\u0644\u064a \u0642\u0628\u0644 \u0627\u0644\u062a\u0635\u0645\u064a\u0645 (\u0631\u062f \u0628\u0631\u0633\u0627\u0644\u0629 \u0648\u0627\u062d\u062f\u0629)' : 'Questions before I design (answer in one message)'}:\n${next.questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`
    const modelUsed = next.status === 'asked' ? QUESTIONS_MODEL : `design agent${step.model ? ` (${step.model})` : ''}`
    store.appendMessage({ conversationId: conversation.id, role: 'assistant', content, modelUsed, usedFallback: false, attempts: [] })
    if (next.status === 'done' && next.upperPlan) {
      store.appendMessage({ conversationId: conversation.id, role: 'assistant', content: finalText(next, 'upper'), modelUsed, usedFallback: false, attempts: [] })
    }
    return { status: 200, body: { state: next, entry: step.entry, conversationId: conversation.id } }
  }
  return { status: 200, body: { state: next, entry: step.entry } }
}

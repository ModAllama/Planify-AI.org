import { z } from 'zod'
import {
  type AgentStore,
  type ConversationRow,
  DEFAULT_CONVERSATION_TITLE,
  type MessageRow,
} from './agent-store'
import { architectPrompt } from './architect-prompt'
import { PLAN_PROMPT, plansEnabled } from './agent-plan'
import type { Attempt, ChatMessage, ChatResult } from './llm'
import { IMAGE_DATA_URL, MAX_CHAT_IMAGES } from './vision'

export const PROJECT_ID = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)

export const chatRequestSchema = z.object({
  projectId: PROJECT_ID,
  conversationId: z.string().min(1).max(100).optional(),
  newConversation: z.boolean().optional(),
  message: z.string().trim().min(1).max(8000),
  // Downscaled images the user attached to this message (data URLs). Sent to the model, never stored.
  images: z.array(z.string().max(2_500_000).regex(IMAGE_DATA_URL)).max(MAX_CHAT_IMAGES).optional(),
})

export const SYSTEM_PROMPT = [
  'You are the design assistant inside Planify, a floor plan and 3D building editor, used mostly for villas in Saudi Arabia.',
  'Answer in the language the user writes in (Arabic or English). Be short and concrete.',
  'A message may contain mentions written @[label](id). The id is the exact scene element the user means: talk about that element and keep its id when you act on it.',
  'You cannot change the plan yet and you cannot read the building code yet. Do not claim you did, and do not state building-code numbers. If asked for code values, say they are not loaded yet.',
].join(' ')

const PROMPT_WINDOW = 20

/** With PASCAL_AGENT_TOOLS=true the assistant may propose a plan (preview only). */
/** The chat is a plain conversation with an architect that can use scene tools. PASCAL_CHAT_TOOLS=false brings back the old Q&A. */
export function chatToolsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PASCAL_CHAT_TOOLS !== 'false'
}

export function systemPrompt(): string {
  if (chatToolsEnabled()) return architectPrompt()
  if (!plansEnabled()) return SYSTEM_PROMPT
  return `You are the design assistant inside Planify, a floor plan editor for villas in Saudi Arabia. Reply in the user's language, briefly. ${PLAN_PROMPT}`
}

export type ChatFn = (messages: ChatMessage[], images?: string[]) => Promise<ChatResult>

export type HandlerResult = { status: number; body: unknown }

function titleFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > 60 ? `${oneLine.slice(0, 60)}…` : oneLine
}

export function handleChatPost(
  store: AgentStore,
  rawBody: unknown,
  chat: ChatFn,
): Promise<HandlerResult> {
  return (async () => {
    const parsed = chatRequestSchema.safeParse(rawBody)
    if (!parsed.success) return { status: 400, body: { error: 'invalid_request' } }
    const { projectId, conversationId, newConversation, message, images } = parsed.data

    let conversation: ConversationRow | null
    if (conversationId) {
      conversation = store.getConversation(conversationId)
      if (!conversation || conversation.projectId !== projectId) {
        return { status: 404, body: { error: 'conversation_not_found' } }
      }
    } else if (newConversation) {
      conversation = store.createConversation(projectId)
    } else {
      conversation = store.latestConversation(projectId) ?? store.createConversation(projectId)
    }

    const userMessage = store.appendMessage({
      conversationId: conversation.id,
      role: 'user',
      content: message,
    })
    if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
      store.renameConversation(conversation.id, titleFrom(message))
    }

    const history = store.promptWindow(conversation.id, PROMPT_WINDOW)
    const result = await chat([{ role: 'system', content: systemPrompt() }, ...history], images)

    if (!result.ok) {
      // The user's message stays saved so the panel can offer a retry.
      return {
        status: 502,
        body: {
          error: result.error,
          attempts: result.attempts,
          conversationId: conversation.id,
          userMessage,
        },
      }
    }
    const assistantMessage = store.appendMessage({
      conversationId: conversation.id,
      role: 'assistant',
      content: result.reply,
      modelUsed: result.model,
      usedFallback: result.usedFallback,
      attempts: result.attempts as Attempt[],
    })
    return {
      status: 200,
      body: { conversationId: conversation.id, userMessage, assistantMessage },
    }
  })()
}

export function handleChatGet(
  store: AgentStore,
  projectId: string | null,
  conversationId: string | null,
): HandlerResult {
  if (!projectId || !PROJECT_ID.safeParse(projectId).success) {
    return { status: 400, body: { error: 'invalid_request' } }
  }
  const conversations = store.listConversations(projectId)
  let conversation: ConversationRow | null = null
  if (conversationId) {
    conversation = store.getConversation(conversationId)
    if (!conversation || conversation.projectId !== projectId) {
      return { status: 404, body: { error: 'conversation_not_found' } }
    }
  } else {
    conversation = conversations[0] ?? null
  }
  const messages: MessageRow[] = conversation ? store.listMessages(conversation.id) : []
  return { status: 200, body: { conversation, conversations, messages } }
}

export function handleChatDelete(
  store: AgentStore,
  projectId: string | null,
  conversationId: string | null,
): HandlerResult {
  if (!projectId || !conversationId || !PROJECT_ID.safeParse(projectId).success) {
    return { status: 400, body: { error: 'invalid_request' } }
  }
  const conversation = store.getConversation(conversationId)
  if (!conversation || conversation.projectId !== projectId) {
    return { status: 404, body: { error: 'conversation_not_found' } }
  }
  store.deleteConversation(conversationId)
  return { status: 200, body: { deleted: true } }
}

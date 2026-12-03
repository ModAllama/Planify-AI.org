// Helpers for chat messages that carry images. Server-side, pure: no browser imports.
import type { ChatMessage, LlmConfig } from './llm'

export const MAX_CHAT_IMAGES = 3
export const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/

/** The last user message becomes text plus images (OpenAI-compatible content parts). */
export function withImages(messages: ChatMessage[], images: string[]): ChatMessage[] {
  const index = messages.map((m) => m.role).lastIndexOf('user')
  if (index < 0 || images.length === 0) return messages
  const last = messages[index]
  const parts = [
    { type: 'text', text: last.content },
    ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
  ]
  // The request body is plain JSON, so a parts array is fine even though ChatMessage says string.
  return messages.map((m, i) => (i === index ? ({ ...m, content: parts } as unknown as ChatMessage) : m))
}

/** Text-only fallback when no model could look at the image. */
export function withImageNote(messages: ChatMessage[], count: number): ChatMessage[] {
  const index = messages.map((m) => m.role).lastIndexOf('user')
  if (index < 0 || count === 0) return messages
  const note = `\n\n(The user attached ${count} image${count > 1 ? 's' : ''}, but no available model could view it. Say so briefly, and ask the user to describe the plan: lot size, rooms, and what they want to change.)`
  return messages.map((m, i) => (i === index ? { ...m, content: m.content + note } : m))
}

/** LLM_VISION_MODEL (and LLM_VISION_FALLBACK_MODELS) pick the models for image requests. Default: the chat models. */
export function visionConfig(config: LlmConfig, env: Record<string, string | undefined> = process.env): LlmConfig {
  const model = env.LLM_VISION_MODEL?.trim()
  if (!model) return config
  return {
    ...config,
    model,
    fallbackModels: (env.LLM_VISION_FALLBACK_MODELS ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter((m, i, all) => m !== '' && m !== model && all.indexOf(m) === i),
  }
}

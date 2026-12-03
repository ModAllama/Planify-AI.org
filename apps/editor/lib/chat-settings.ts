// The chat's own settings, saved on this device. Each switch here is read by the chat itself.
export type ChatSettings = {
  /** Ask the opening questions (plot, floors, rooms...) before a design run. */
  intake: boolean
  /** Allow attaching images and PDFs to a message. */
  attachments: boolean
}

const KEY = 'planify.chat.settings.v1'
export const DEFAULT_CHAT_SETTINGS: ChatSettings = { intake: true, attachments: true }

export function loadChatSettings(): ChatSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    const saved = raw ? (JSON.parse(raw) as Partial<ChatSettings>) : {}
    return {
      intake: typeof saved.intake === 'boolean' ? saved.intake : DEFAULT_CHAT_SETTINGS.intake,
      attachments: typeof saved.attachments === 'boolean' ? saved.attachments : DEFAULT_CHAT_SETTINGS.attachments,
    }
  } catch {
    return { ...DEFAULT_CHAT_SETTINGS }
  }
}

export function saveChatSettings(s: ChatSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // Storage can be blocked: the defaults apply next time.
  }
}

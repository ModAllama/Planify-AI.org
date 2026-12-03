// Hides the model's tool-call blocks when an assistant message is shown (agent-dev-64). The editor still runs the tool; the
// chat just does not print the raw JSON. Pure, no React.
const FENCE = /```(?:tool|json)?\s*\n?([\s\S]*?)```/g

const isToolJson = (body: string): boolean => {
  try {
    const raw = JSON.parse(body.trim()) as { calls?: unknown; tool?: unknown }
    return Array.isArray(raw.calls) || typeof raw.tool === 'string'
  } catch {
    return false
  }
}

export function stripToolBlocks(text: string): string {
  return text.replace(FENCE, (m: string, body: string) => (isToolJson(body) ? '' : m)).replace(/\n{3,}/g, '\n\n').trim()
}

/** an assistant message that was only a tool call has nothing to show */
export const isToolOnly = (role: string, text: string): boolean => role === 'assistant' && text.trim() !== '' && stripToolBlocks(text) === ''

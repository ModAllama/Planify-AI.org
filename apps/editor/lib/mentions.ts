// @-mentions of scene elements in the chat. A mention is written into the message as
// @[label](node-id), so the model gets the exact id and the chat can draw it as a chip.
import { useScene } from '@pascal-app/core'

export type Mention = { id: string; type: string; label: string }

const MENTION_RE = /@\[([^\]\n]{1,80})\]\(([A-Za-z0-9_-]{3,80})\)/g

const LISTED_TYPES = new Set([
  'zone', 'item', 'wall', 'door', 'window', 'stair', 'slab', 'ceiling', 'roof', 'fence', 'column', 'beam', 'level', 'building', 'site',
])

type NodeLike = { id: string; type: string; name?: string }

const nodesOf = () => useScene.getState().nodes as unknown as Record<string, NodeLike | undefined>

export function describeNode(id: string): Mention | null {
  const n = nodesOf()[id]
  if (!n) return null
  const base = (n.type === 'site' ? 'Plot' : n.name?.trim() || n.type).replace(/[\]\[()\n]/g, ' ').slice(0, 60)
  return { id: n.id, type: n.type, label: base }
}

/** Elements the user can mention, grouped by what they are. Rooms (zones) and items come first. */
export function listMentionable(filter: string, max = 40): Mention[] {
  const q = filter.trim().toLowerCase()
  const order = (t: string) => (t === 'site' ? -1 : t === 'zone' ? 0 : t === 'item' ? 1 : t === 'level' ? 3 : 2)
  const out: Mention[] = []
  for (const n of Object.values(nodesOf())) {
    if (!n || !LISTED_TYPES.has(n.type)) continue
    const m = describeNode(n.id)
    if (!m) continue
    if (q && !`${m.label} ${m.type} ${m.id}`.toLowerCase().includes(q)) continue
    out.push(m)
  }
  out.sort((a, b) => order(a.type) - order(b.type) || a.label.localeCompare(b.label))
  return out.slice(0, max)
}

export const mentionToken = (m: Mention) => `@[${m.label}](${m.id})`

/** Split a message into text and mention parts for drawing. */
export function splitMentions(text: string): Array<{ text: string } | { mention: { label: string; id: string } }> {
  const parts: Array<{ text: string } | { mention: { label: string; id: string } }> = []
  let last = 0
  for (const match of text.matchAll(MENTION_RE)) {
    const at = match.index ?? 0
    if (at > last) parts.push({ text: text.slice(last, at) })
    parts.push({ mention: { label: match[1] as string, id: match[2] as string } })
    last = at + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

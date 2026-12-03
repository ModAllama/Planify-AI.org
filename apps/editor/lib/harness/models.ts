// Fake models for the offline harness (agent-dev-71). Each one is a ModelFn that answers the way a kind of real model answers.
import { sizeByKind, sliceByArea, type ModelFn, type ModelReply, type ModelRequest } from '../design-tools'
import type { Pt } from '../geometry-check'

const call = (name: string, args: Record<string, unknown>): ModelReply => ({ call: { name, args } })
const results = (req: ModelRequest) => req.messages.filter((m) => m.role === 'tool').map((m) => { try { return JSON.parse(m.content) as any } catch { return {} } })
const groupOf = (kind: string): 'front' | 'mid' | 'back' => (/(majlis|guest|entrance|driver|hall)/.test(kind) ? 'front' : /(bed|bath|master|dress)/.test(kind) ? 'back' : 'mid')
const weight = (kind: string) => (sizeByKind(kind) === 'small' ? 1 : sizeByKind(kind) === 'large' ? 3 : 2)

export type ModelKind = 'good' | 'sloppy' | 'garbage'
export const MODEL_KINDS: ModelKind[] = ['good', 'sloppy', 'garbage']

/** kinds is the brief's room list. good: fills each zone with strips. sloppy: leaves a room out, then uses bare ids at the coordinates level. garbage: never gives a tool call. */
export function fakeModel(kind: ModelKind, kinds: string[]): ModelFn {
  if (kind === 'garbage') return async () => ({ text: 'I think the villa should be nice.' })
  const count: Record<string, number> = {}
  const rooms = kinds.map((k) => { count[k] = (count[k] ?? 0) + 1; return { id: `${k}_${count[k]}`, kind: k } })
  return async (req) => {
    const names = req.tools.map((t) => t.name)
    const res = results(req)
    if (names.includes('set_zones')) {
      return call('set_zones', { rows: [
        { share: 0.3, zones: [{ id: 'z_front', kind: 'public', share: 1 }] },
        { share: 0.35, zones: [{ id: 'z_mid', kind: 'family', share: 1 }] },
        { share: 0.35, zones: [{ id: 'z_back', kind: 'private', share: 1 }] },
      ] })
    }
    if (names.includes('propose_rooms')) {
      const list = kind === 'sloppy' ? rooms.slice(0, -1) : rooms
      return call('propose_rooms', { rooms: list.map((r) => ({ id: r.id, kind: r.kind, zone: `z_${groupOf(r.kind)}`, size: sizeByKind(r.kind) })) })
    }
    if (names.includes('propose_coordinates') || names.includes('submit_dimensions')) {
      const zones = res.find((r) => r.zones)?.zones as { id: string; polygon: Pt[] }[] | undefined
      if (!zones) return { text: 'no zones' }
      const out: { id: string; points: Pt[] }[] = []
      for (const z of zones) {
        const mine = rooms.filter((r) => `z_${groupOf(r.kind)}` === z.id)
        if (!mine.length) continue
        const xs = z.polygon.map((p) => p[0])
        const zs = z.polygon.map((p) => p[1])
        const d: Pt = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs) ? [1, 0] : [0, 1]
        const pieces = mine.length === 1 ? [z.polygon] : sliceByArea(z.polygon, d, mine.map((r) => weight(r.kind)))
        mine.forEach((r, i) => out.push({ id: kind === 'sloppy' ? r.kind : r.id, points: pieces[i]!.map((p) => [p[0], p[1]] as Pt) }))
      }
      return call(names.includes('submit_dimensions') ? 'submit_dimensions' : 'propose_coordinates', { rooms: out })
    }
    if (names.includes('render_plan')) return call('render_plan', {})
    return { text: 'nothing to do' }
  }
}

// Reference plans for the design agent (agent-dev-66). Pure functions over the data in ./references.
// The model may look at them for proportion and room order. It must never copy them or quote their numbers as rules.
import { REFERENCES } from './references'

type Ref = (typeof REFERENCES)[number]

/** NEXT_PUBLIC_PLANIFY_REFERENCES=0 hides the two tools. */
export const referencesEnabled = (): boolean => {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  return p?.env?.NEXT_PUBLIC_PLANIFY_REFERENCES !== '0'
}

export function listReferences() {
  return REFERENCES.map((r: Ref) => ({
    id: r.id,
    title: r.title_ar,
    plot: `${r.plot.width} x ${r.plot.depth} m, street on the ${r.plot.street_side}`,
    mirrored: !!r.mirrored,
    floors: r.floors.map((f) => ({ id: f.id, name: f.name_ar, rooms: f.rooms.length })),
  }))
}

/** compact view: room kind, rect and confidence. floor is optional (G, F). null when the id is unknown. */
export function loadReference(id: string, floor?: string) {
  const r = REFERENCES.find((x: Ref) => x.id === String(id).trim())
  if (!r) return null
  const fl = r.floors.filter((f) => !floor || f.id === floor)
  return {
    id: r.id,
    plot: r.plot,
    axes: r.axes,
    mirrored: !!r.mirrored,
    note: 'A hint for proportion and room order only. Do not copy it and do not treat its numbers as rules. Confidence uncertain means the reading is a guess.',
    floors: fl.map((f) => ({ id: f.id, name: f.name_ar, rooms: f.rooms.map((x) => ({ id: x.id, kind: x.kind, rect: x.rect, confidence: x.confidence })) })),
  }
}

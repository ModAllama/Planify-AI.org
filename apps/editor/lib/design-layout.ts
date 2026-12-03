// Layout quality findings for a plan (agent-dev-67). Pure code, no scene, no model.
// It catches three plain problems and says what to change: a room that is too thin, a room that is too long for its width,
// and a living room, bedroom or similar with no outer wall (no window possible).
// The numbers are ordinary defaults for a usable room, NOT building-code values. Change them in LAYOUT_LIMITS.
import type { GRoom, Pt } from './geometry-check'

export const LAYOUT_LIMITS = {
  /** shortest side (m) of a habitable room */
  minSideHabitable: 2,
  /** shortest side (m) of a bathroom, toilet, store, dressing room */
  minSideSmall: 1.2,
  /** longest side divided by shortest side, for habitable rooms */
  maxAspect: 5,
}

/** agent-dev-88: usual area (m2) range by room kind. Defaults, NOT building-code values: tune them here.
 *  The code fallback caps rooms at the upper end while another room is under its target, and layoutReport flags a room far above it. */
export const SIZE_RANGE: Record<string, [number, number]> = {
  majlis: [14, 60], living: [14, 60], dining: [9, 40], kitchen: [7, 30], bedroom: [9, 30], master_bedroom: [14, 40],
  bathroom: [2.5, 12], guest_toilet: [1.8, 8], stairs: [4, 16], hall: [3, 40], maid_room: [6, 16], driver_room: [6, 16],
}

const SMALL = new Set(['bathroom', 'guest_toilet', 'store', 'dressing', 'laundry'])
const FREE = new Set(['hall', 'corridor', 'stairs', 'stair_hall', 'guest_entrance'])
export const NEEDS_WINDOW = new Set(['majlis', 'living', 'family_living', 'dining', 'bedroom', 'master_bedroom', 'kitchen', 'maid_room', 'driver_room', 'office'])
const norm = (k: string | undefined) => (k ?? 'room').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const box = (p: Pt[]) => {
  const xs = p.map((q) => q[0])
  const zs = p.map((q) => q[1])
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }
}
const poly = (p: Pt[]) => p.reduce((s, q, i) => s + (q[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * q[1]), 0) / 2

/** true when the buildable area is a plain rectangle (only then the outer-wall test is reliable) */
export const isRect = (b: Pt[]) => {
  const bb = box(b)
  return Math.abs(Math.abs(poly(b)) - (bb.x1 - bb.x0) * (bb.z1 - bb.z0)) < 0.05
}

export function layoutReport(rooms: GRoom[], buildable: Pt[]): string | null {
  const out: string[] = []
  const site = box(buildable)
  const rect = isRect(buildable)
  const T = 0.06
  for (const r of rooms) {
    const k = norm(r.kind)
    if (FREE.has(k)) continue
    const b = box(r.polygon)
    const w = b.x1 - b.x0
    const d = b.z1 - b.z0
    const side = Math.min(w, d)
    const long = Math.max(w, d)
    const small = SMALL.has(k)
    const min = small ? LAYOUT_LIMITS.minSideSmall : LAYOUT_LIMITS.minSideHabitable
    if (side < min) out.push(`${r.id} (${k}) is only ${side.toFixed(2)} m wide: make it at least ${min} m on its short side.`)
    else if (!small && side > 0 && long / side > LAYOUT_LIMITS.maxAspect) out.push(`${r.id} (${k}) is a long strip (${long.toFixed(1)} x ${side.toFixed(1)} m): make it less stretched.`)
    // agent-dev-88: a room far above its usual area (a 200 m2 hall) is a layout problem the model can fix, not a fatal error
    const range = SIZE_RANGE[k]
    const ar = Math.abs(poly(r.polygon))
    if (range && ar > range[1] * 1.25) out.push(`${r.id} (${k}) is ${ar.toFixed(0)} m2, much more than the usual ${range[1]} m2 for it: shrink it and give the space to the other rooms or a courtyard.`)
    if (rect && NEEDS_WINDOW.has(k)) {
      const touches =
        (Math.abs(b.x0 - site.x0) < T && d >= 1) || (Math.abs(b.x1 - site.x1) < T && d >= 1) || (Math.abs(b.z0 - site.z0) < T && w >= 1) || (Math.abs(b.z1 - site.z1) < T && w >= 1)
      if (!touches) out.push(`${r.id} (${k}) has no outer wall, so no window: move it to the edge of the plan.`)
    }
  }
  if (!out.length) return null
  return `LAYOUT: ${out.slice(0, 6).join(' ')}`
}

const envOf = (): Record<string, string | undefined> => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
/** NEXT_PUBLIC_PLANIFY_LAYOUT=0 turns the layout finding off */
export const layoutOff = (): boolean => envOf().NEXT_PUBLIC_PLANIFY_LAYOUT === '0'
/** NEXT_PUBLIC_PLANIFY_HALL=0 stops the code from adding a hall to a villa brief */
export const hallOff = (): boolean => envOf().NEXT_PUBLIC_PLANIFY_HALL === '0'

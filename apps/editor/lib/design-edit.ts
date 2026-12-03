// Small edit tools for the model (agent-dev-74): move one room, or move one wall of a room (with the neighbours that share it),
// instead of sending every room again. Pure code on GRoom polygons; the caller re-checks the result with the normal gates.
import type { GRoom, Pt } from './geometry-check'

export type Side = 'n' | 's' | 'e' | 'w'
export const SIDES: Side[] = ['n', 's', 'e', 'w']
const SHARED_TOL = 0.02 // metres: a neighbour vertex this close to a moved vertex counts as the same wall
const MAX_STEP = 20 // metres: a bigger move is almost certainly a typo

export type EditResult = { rooms: GRoom[]; note: string } | { error: string }
const clone = (rooms: GRoom[]): GRoom[] => rooms.map((r) => ({ ...r, polygon: r.polygon.map((p) => [p[0], p[1]] as Pt) }))
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : Number.NaN
  return Number.isFinite(n) ? n : null
}
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** move_room {id, dx, dz}: shifts the whole room. Neighbours do not move, so the checker will report any new overlap or gap. */
export function moveRoom(rooms: GRoom[], args: Record<string, unknown>): EditResult {
  const id = String(args.id ?? '')
  const dx = num(args.dx ?? 0)
  const dz = num(args.dz ?? 0)
  if (dx === null || dz === null) return { error: 'move_room needs numbers dx and dz (metres, may be 0).' }
  if (Math.abs(dx) > MAX_STEP || Math.abs(dz) > MAX_STEP) return { error: `move_room: ${MAX_STEP} m is the most in one move.` }
  const out = clone(rooms)
  const r = out.find((x) => x.id === id)
  if (!r) return { error: `move_room: no room "${id}". Rooms: ${rooms.map((x) => x.id).join(', ')}.` }
  r.polygon = r.polygon.map((p) => [r3(p[0] + dx), r3(p[1] + dz)] as Pt)
  return { rooms: out, note: `moved ${id} by (${dx}, ${dz}) m` }
}

/**
 * resize_room {id, side, delta, with_neighbours?}: moves the wall of that side (n = smallest z, s = largest z, w = smallest x, e = largest x)
 * by delta metres (positive = outward, the room grows). Only the vertices on that wall move, so the other walls stay put.
 * with_neighbours (default true): vertices of other rooms that sit on the old wall move with it, so a shared wall stays shared.
 */
export function resizeRoom(rooms: GRoom[], args: Record<string, unknown>): EditResult {
  const id = String(args.id ?? '')
  const side = String(args.side ?? '').toLowerCase().slice(0, 1) as Side
  const delta = num(args.delta)
  if (!SIDES.includes(side)) return { error: 'resize_room: side must be n, s, e or w.' }
  if (delta === null || delta === 0) return { error: 'resize_room: delta must be a non-zero number of metres.' }
  if (Math.abs(delta) > MAX_STEP) return { error: `resize_room: ${MAX_STEP} m is the most in one move.` }
  const withNb = args.with_neighbours === undefined ? true : !(args.with_neighbours === false || String(args.with_neighbours).toLowerCase() === 'false')
  const out = clone(rooms)
  const r = out.find((x) => x.id === id)
  if (!r) return { error: `resize_room: no room "${id}". Rooms: ${rooms.map((x) => x.id).join(', ')}.` }
  const axis = side === 'n' || side === 's' ? 1 : 0
  const sign = side === 's' || side === 'e' ? 1 : -1
  const ext = sign > 0 ? Math.max(...r.polygon.map((p) => p[axis] as number)) : Math.min(...r.polygon.map((p) => p[axis] as number))
  const moved: Pt[] = []
  r.polygon = r.polygon.map((p) => {
    if (Math.abs((p[axis] as number) - ext) > SHARED_TOL) return p
    moved.push([p[0], p[1]])
    const q: Pt = [p[0], p[1]]
    q[axis] = r3((p[axis] as number) + sign * delta)
    return q
  })
  if (!moved.length) return { error: `resize_room: ${id} has no wall on side ${side}.` }
  let shifted = 0
  if (withNb) {
    for (const o of out) {
      if (o === r) continue
      o.polygon = o.polygon.map((p) => {
        if (!moved.some((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) <= SHARED_TOL)) return p
        shifted++
        const q: Pt = [p[0], p[1]]
        q[axis] = r3((p[axis] as number) + sign * delta)
        return q
      })
    }
  }
  return { rooms: out, note: `moved the ${side} wall of ${id} by ${delta} m${withNb ? ` (${shifted} neighbour corner${shifted === 1 ? '' : 's'} moved with it)` : ''}` }
}

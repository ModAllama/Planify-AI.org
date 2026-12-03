// The plan model (agent-dev-64): one typed description of a design, checked before it is drawn.
// Floors hold rooms, stairs and openings as SEPARATE lists, so a stair is never a room. Version 1.
// The schema is the contract between the design loop, the limits check and (later) doors, stairs and references.
import { z } from 'zod'
import type { GRoom, Pt } from './geometry-check'

const pt = z.tuple([z.number().finite(), z.number().finite()])
const poly = z.array(pt).min(3).max(24)
const id = z.string().min(1).max(80)

export const RoomSchema = z.object({ id, kind: z.string().min(1).max(40), polygon: poly })
export const StairSchema = z.object({ id, kind: z.enum(['straight', 'l', 'u']), polygon: poly, from: z.number().int(), to: z.number().int() })
export const OpeningSchema = z.object({ id, type: z.enum(['door', 'window']), room: id, edge: z.number().int().min(0), at: z.number().min(0).max(1), width: z.number().positive().max(6) })
export const FloorSchema = z.object({
  level: z.number().int().min(0).max(2),
  rooms: z.array(RoomSchema).min(1).max(60),
  stairs: z.array(StairSchema).max(4).default([]),
  openings: z.array(OpeningSchema).max(200).default([]),
  /** outer outline of the floor including overhangs (balconies, cantilevers); when missing, the rooms and stairs are the footprint */
  footprint: poly.optional(),
})
export const PlanModelSchema = z
  .object({ version: z.literal(1), twin: z.boolean().default(false), floors: z.array(FloorSchema).min(1).max(3) })
  .superRefine((m, ctx) => {
    m.floors.forEach((f, fi) => {
      const ids = new Set<string>()
      for (const [ri, r] of f.rooms.entries()) {
        if (ids.has(r.id)) ctx.addIssue({ code: 'custom', path: ['floors', fi, 'rooms', ri, 'id'], message: `duplicate room id ${r.id}` })
        ids.add(r.id)
      }
      for (const [oi, o] of f.openings.entries()) {
        const room = f.rooms.find((r) => r.id === o.room)
        if (!room) ctx.addIssue({ code: 'custom', path: ['floors', fi, 'openings', oi, 'room'], message: `opening ${o.id} points to a missing room ${o.room}` })
        else if (o.edge >= room.polygon.length) ctx.addIssue({ code: 'custom', path: ['floors', fi, 'openings', oi, 'edge'], message: `opening ${o.id} uses edge ${o.edge} but the room has ${room.polygon.length}` })
      }
    })
  })

export type PlanModel = z.infer<typeof PlanModelSchema>
export type Floor = z.infer<typeof FloorSchema>

export type ModelIssue = { path: string; message: string }
export type ParsedModel = { ok: true; model: PlanModel } | { ok: false; issues: ModelIssue[]; ar: string; en: string }

/** Parses and checks a plan model. The issue list is for the console; ar and en are the friendly lines for the chat. */
export function parsePlanModel(input: unknown): ParsedModel {
  const r = PlanModelSchema.safeParse(input)
  if (r.success) return { ok: true, model: r.data }
  return {
    ok: false,
    issues: r.error.issues.slice(0, 12).map((i) => ({ path: i.path.join('.'), message: i.message })),
    ar: 'نموذج المخطط فيه خلل داخلي. التصميم ما اتغيرش، والتفاصيل في الكونسول.',
    en: 'The plan model has an internal problem. The design was not changed, the details are in the console.',
  }
}

export const polyArea = (p: Pt[] | readonly (readonly number[])[]): number => {
  let s = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!
    const b = p[(i + 1) % p.length]!
    s += a[0]! * b[1]! - b[0]! * a[1]!
  }
  return Math.abs(s / 2)
}

/** The area a floor covers: the footprint with overhangs when given, else the rooms and stairs together. */
export function floorArea(f: Floor): number {
  if (f.footprint) return polyArea(f.footprint)
  return f.rooms.reduce((s, r) => s + polyArea(r.polygon), 0) + f.stairs.reduce((s, r) => s + polyArea(r.polygon), 0)
}

/**
 * The verified ground-floor rooms as a model. Rooms of kind "stairs" go to the stairs list (a straight flight footprint),
 * not the room list. Twin villas keep their @a and @b ids and set the twin flag.
 */
export function modelFromRooms(rooms: GRoom[], twin = false, openings: { id: string; type: 'door' | 'window'; room: string; edge: number; at: number; width: number }[] = []): PlanModel | { error: ParsedModel } {
  const isStair = (r: GRoom) => r.kind === 'stairs'
  const input = {
    version: 1,
    twin,
    floors: [
      {
        level: 0,
        rooms: rooms.filter((r) => !isStair(r)).map((r) => ({ id: r.id, kind: r.kind ?? 'room', polygon: r.polygon })),
        stairs: rooms.filter(isStair).map((r) => ({ id: r.id, kind: 'straight' as const, polygon: r.polygon, from: 0, to: 1 })),
        openings: openings.filter((o) => !isStair(rooms.find((r) => r.id === o.room) ?? { id: '', polygon: [] })).map((o) => ({ id: o.id, type: o.type, room: o.room, edge: o.edge, at: Math.min(1, Math.max(0, o.at)), width: o.width })),
      },
    ],
  }
  const p = parsePlanModel(input)
  return p.ok ? p.model : { error: p }
}

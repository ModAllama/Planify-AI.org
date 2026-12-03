// The scene side of the design loop (agent-dev-62, doors and stairs added in 65): reads the plot, draws the verified rooms,
// then puts the doors, windows and the stair into the walls the editor made. Needs the editor store, so it is not run in
// node; the pure parts are in design-loop-core.ts and design-access.ts.
// Switch the doors, windows and stair off with NEXT_PUBLIC_PLANIFY_OPENINGS=0 (the rooms are drawn as in patch 64).
import { DEFAULT_LEVEL_HEIGHT, DoorNode, planStairPreset, StairNode, StairSegmentNode, useScene, WindowNode } from '@pascal-app/core'
import { applyPlan, designFront, plotBuildable, plotFit, plotInfo, plotPolygon, polyEnabled, previewFit } from './apply-plan'
import type { PlacedOpening } from './design-access'
import { type DrawResult, roomsToPlan, siteFromRect } from './design-loop-core'
import type { SiteInfo } from './design-tools'
import type { GRoom } from './geometry-check'

const isRectPoly = (p: [number, number][]): boolean => {
  if (p.length !== 4) return false
  const e = 1e-6
  return p.every((a, i) => {
    const b = p[(i + 1) % 4] as [number, number]
    return Math.abs(a[0] - b[0]) < e || Math.abs(a[1] - b[1]) < e
  })
}

/** the plot as the loop sees it; or null when the scene has no plot with a usable buildable box */
export function siteInfoFromScene(): { ok: true; site: SiteInfo } | { ok: false; error: string } {
  const pb = plotBuildable()
  if (!pb) return { ok: false, error: 'no_plot' }
  if (!pb.result.ok) return { ok: false, error: 'no_buildable' }
  const fit = plotFit()
  const front = designFront()
  // The real plot polygon (setbacks taken off, slanted sides kept) is what the agent designs on. A plain rectangle keeps the old path.
  const poly = polyEnabled() ? plotPolygon() : null
  if (poly && !isRectPoly(poly)) {
    const streetEdges = plotInfo()?.streetEdges ?? []
    return { ok: true, site: { buildable: poly, frontEdge: streetEdges[0] ?? 0, streetEdges } }
  }
  if (poly) {
    const xs = poly.map((q) => q[0])
    const zs = poly.map((q) => q[1])
    return { ok: true, site: siteFromRect({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, front) }
  }
  // A turned plot is designed in its own frame (centred on the origin); the drawing step turns the plan back onto the plot.
  if (fit && Math.abs(fit.angle) > 1e-6) {
    const hw = fit.width / 2
    const hd = fit.depth / 2
    return { ok: true, site: siteFromRect({ minX: -hw, maxX: hw, minZ: -hd, maxZ: hd }, front) }
  }
  const b = pb.result.box
  return { ok: true, site: siteFromRect({ minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ }, front) }
}

export const openingsEnabled = (): boolean => process.env.NEXT_PUBLIC_PLANIFY_OPENINGS !== '0'

type Nd = { id: string; type: string; parentId?: string | null; name?: string; level?: number; start?: [number, number]; end?: [number, number] }

// ordinary defaults, not code numbers
const DOOR_HEIGHT = 2.1
const WINDOW_HEIGHT = 1.5
const WINDOW_SILL = 0.9

/** a door or window in the wall that carries the point; null when no wall is near it */
function wallAt(walls: Nd[], p: [number, number]): { wall: Nd; u: number; len: number } | null {
  let best: { wall: Nd; u: number; len: number; d: number } | null = null
  for (const w of walls) {
    if (!w.start || !w.end) continue
    const dx = w.end[0] - w.start[0]
    const dz = w.end[1] - w.start[1]
    const len = Math.hypot(dx, dz)
    if (len < 0.2) continue
    const u = ((p[0] - w.start[0]) * dx + (p[1] - w.start[1]) * dz) / len
    const d = Math.abs((p[0] - w.start[0]) * dz - (p[1] - w.start[1]) * dx) / len
    if (u < 0 || u > len || d > 0.2) continue
    if (!best || d < best.d) best = { wall: w, u, len, d }
  }
  return best ? { wall: best.wall, u: best.u, len: best.len } : null
}

/** Doors, windows and the stair, placed from the plan that was just applied. One undo step. Returns notes for the summary. */
function addOpeningsAndStair(plan: ReturnType<typeof roomsToPlan>, rooms: GRoom[], openings: PlacedOpening[], upper = false): string[] {
  const notes: string[] = []
  const preview = previewFit(plan as never)
  const finals = preview && preview.ok ? preview.plan.rooms : plan.rooms
  const nodes = useScene.getState().nodes as unknown as Record<string, Nd>
  // an upper floor is the level above the ground floor; a ground plan is found by its first zone
  const zone = upper ? undefined : Object.values(nodes).find((n) => n.type === 'zone' && n.name === plan.rooms[0]?.name)
  const levelId = upper ? (Object.values(nodes).find((n) => n.type === 'level' && (n.level ?? 0) === 1)?.id ?? null) : (zone?.parentId ?? null)
  if (!levelId) return ['تعذر تحديد الدور لإضافة الأبواب. أضفها يدويًا.']
  const walls = Object.values(nodes).filter((n) => n.type === 'wall' && n.parentId === levelId)
  const create: { node: never; parentId: never }[] = []
  let missed = 0
  for (const o of openings) {
    const idx = rooms.findIndex((r) => r.id === o.room)
    const poly = finals[idx]?.polygon
    if (!poly) continue
    const a = poly[o.edge] as [number, number] | undefined
    const b = poly[(o.edge + 1) % poly.length] as [number, number] | undefined
    if (!a || !b) continue
    const p: [number, number] = [a[0] + (b[0] - a[0]) * o.at, a[1] + (b[1] - a[1]) * o.at]
    const hit = wallAt(walls, p)
    if (!hit) {
      missed++
      continue
    }
    const u = Math.min(hit.len - o.width / 2 - 0.05, Math.max(o.width / 2 + 0.05, hit.u))
    if (o.type === 'door') {
      const node = DoorNode.parse({ parentId: hit.wall.id, wallId: hit.wall.id, position: [u, DOOR_HEIGHT / 2, 0], width: o.width, height: DOOR_HEIGHT })
      create.push({ node: node as never, parentId: hit.wall.id as never })
    } else {
      const node = WindowNode.parse({ parentId: hit.wall.id, wallId: hit.wall.id, position: [u, WINDOW_SILL + WINDOW_HEIGHT / 2, 0], width: o.width, height: WINDOW_HEIGHT })
      create.push({ node: node as never, parentId: hit.wall.id as never })
    }
  }
  // the stair: a flight of steps inside the stair hall (its footprint), along the longer side
  const si = upper ? -1 : rooms.findIndex((r) => r.kind === 'stairs')
  const sp = si >= 0 ? finals[si]?.polygon : undefined
  if (sp) {
    const xs = sp.map((q) => q[0])
    const zs = sp.map((q) => q[1])
    const w = Math.max(...xs) - Math.min(...xs)
    const d = Math.max(...zs) - Math.min(...zs)
    const alongZ = d >= w
    const width = Math.max(0.8, Math.min(alongZ ? w : d, 1.2))
    const run = Math.max(1, (alongZ ? d : w) - 0.2)
    const rise = DEFAULT_LEVEL_HEIGHT
    const steps = Math.max(2, Math.min(Math.round(rise / 0.17), Math.floor(run / 0.25)))
    const upper = Object.values(nodes).find((n) => n.type === 'level' && (n.level ?? 0) === 1)
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2
    const rot = alongZ ? 0 : Math.PI / 2
    // agent-dev-90: L and U shapes (a design choice the model makes with set_stair_layout, or code picks from the hall shape; never a code rule)
    const layout = rooms[si]?.stairLayout === 'l' || rooms[si]?.stairLayout === 'u' ? rooms[si].stairLayout : 'straight'
    const turn = rooms[si]?.stairTurn === 'right' ? 'right' : 'left'
    let shaped = false
    if (layout !== 'straight') {
      try {
        const draft = StairNode.parse({ parentId: levelId, position: [cx, 0, cz], rotation: rot, width, totalRise: rise, stepCount: steps, fromLevelId: levelId, toLevelId: upper?.id ?? null, children: [] })
        const plan = planStairPreset(draft as never, { ...nodes, [draft.id]: draft } as never, { layout, turn, width, stepCount: steps } as never)
        const aw = alongZ ? w : d
        const al = alongZ ? d : w
        if (plan.footprint.width <= aw + 0.05 && plan.footprint.length <= al + 0.05) {
          create.push({ node: plan.stair as never, parentId: levelId as never })
          for (const seg of plan.segments) create.push({ node: { ...(seg as never), parentId: plan.stair.id } as never, parentId: plan.stair.id as never })
          notes.push(layout === 'l' ? 'السلم على شكل حرف L: رحلتان واستراحة عند الركن (اختيار تصميمي، مش متطلب موثق). راجع اتجاهه.' : 'السلم على شكل حرف U: رحلتان متوازيتان حول استراحة (اختيار تصميمي، مش متطلب موثق). راجع اتجاهه.')
          shaped = true
        }
      } catch {
        // fall back to the straight flight below
      }
    }
    if (!shaped) {
      const seg = StairSegmentNode.parse({ width, length: run, height: rise, stepCount: steps })
      const stair = StairNode.parse({
        parentId: levelId,
        position: [cx, 0, cz],
        rotation: rot,
        width,
        totalRise: rise,
        stepCount: steps,
        fromLevelId: levelId,
        toLevelId: upper?.id ?? null,
        children: [seg.id],
      })
      create.push({ node: stair as never, parentId: levelId as never })
      create.push({ node: { ...seg, parentId: stair.id } as never, parentId: stair.id as never })
      notes.push(layout !== 'straight' ? 'بيت الدرج لا يسع الشكل المطلوب، فرسم سلمًا مستقيمًا. كبر بيت الدرج أو غير الشكل.' : 'السلم عبارة عن درج بخطوات داخل بيت الدرج. اتجاهه وعدد الخطوات حسب مساحة المكان، راجعهما.')
    }
  }
  if (create.length) useScene.getState().applyNodeChanges({ create } as never)
  if (missed) notes.push(`${missed} من الأبواب أو الشبابيك ما لقتش حائطًا مناسبًا. أضفها يدويًا.`)
  return notes
}

/** draws the rooms; a string is an error from the scene, an object carries notes for the summary */
export function drawRooms(rooms: GRoom[], openings: PlacedOpening[] = [], where: { upper: boolean } = { upper: false }): DrawResult {
  const plan = roomsToPlan(rooms, where.upper ? 'upper' : 'ground')
  const res = applyPlan(plan as unknown as Parameters<typeof applyPlan>[0])
  if (!res.ok) return res.error
  if (!openingsEnabled()) return null
  try {
    const notes = addOpeningsAndStair(plan, rooms, openings, where.upper)
    return notes.length ? { notes } : null
  } catch (cause) {
    // The rooms stay drawn. Doors and the stair are reported, never thrown.
    console.warn('[sanad] doors and stair failed:', cause)
    return { notes: ['تم رسم الغرف لكن الأبواب والسلم ما اتضافوش. التفاصيل في الكونسول.'] }
  }
}

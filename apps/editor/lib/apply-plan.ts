// Applies a validated assistant plan to the live scene, as real rooms (walls + zone), fitted to
// the site's lot, and can undo exactly what it applied. Client-side only (uses the scene store).
// Uses the public core API: createZone (the editor's own room command) and the scene store.
import { createZone, DEFAULT_LEVEL_HEIGHT, generateId, LevelNode, storeyInsertIndex, structureChangeBatch, useScene } from '@pascal-app/core'
import { type Bounds, type FitReport, fitPlanToLot, type Plan } from './agent-plan'
import { buildablePolygon, buildableBox, DEFAULT_STREET_WIDTH_M, edgeForSide, frontSide, frontSideIn, type OrientedFit, orientedFit, type PlotInfo, type PlotResult, turnPt } from './plot'

export type ApplyHandle = { steps: number; pastAfter: number; names: string[] }
export type ApplyResult =
  | { ok: true; handle: ApplyHandle; fit: FitReport | null }
  | { ok: false; error: string }
export type FitPreview =
  | { ok: true; plan: Plan; report: FitReport }
  | { ok: false; error: string }
  | null

type AnyNodeLike = {
  id: string
  type: string
  level?: number
  polygon?: { points?: number[][] }
  streetEdges?: number[]
  metadata?: Record<string, unknown>
  parentId?: string | null
}

/**
 * The level a plan belongs to: the lowest storey for a ground (or one-floor) plan, the next one up
 * for an upper plan. Levels are the scene's "level" nodes in floor order. A level that is a roof
 * is not told apart here: if the scene has a roof level directly above the ground floor, Apply
 * may land on it, so add the upper level first.
 */
function levelIdFor(level: 'ground' | 'upper' | undefined, create = false): { id: string; created?: boolean } | { error: string } {
  const nodes = useScene.getState().nodes as unknown as Record<string, AnyNodeLike>
  const levels = Object.values(nodes).filter((n) => n.type === 'level')
  levels.sort((a, b) => (a.level ?? 0) - (b.level ?? 0))
  if (levels.length === 0) return { error: 'The scene has no level yet. Create a level first.' }
  // Use the ground floor (level 0) as the base when the scene has a basement.
  const base = Math.max(0, levels.findIndex((l) => (l.level ?? 0) >= 0))
  const pick = levels[level === 'upper' ? base + 1 : base]
  if (pick) return { id: pick.id }
  if (level === 'upper' && create) {
    // No level above the ground floor: add one the way the editor's + does (under the roof level, in one undo step).
    const ground = levels[base]
    const buildingId = ground?.parentId
    if (buildingId) {
      const scene = useScene.getState()
      const { floorIndex, shift } = storeyInsertIndex(scene.nodes, buildingId as never)
      const made = LevelNode.parse({ level: floorIndex, height: DEFAULT_LEVEL_HEIGHT, children: [], parentId: buildingId })
      scene.applyNodeChanges({
        create: [{ node: made, parentId: buildingId as never }],
        update: shift.map(({ id, data }) => ({ id: id as never, data: data as never })),
      })
      return { id: made.id, created: true }
    }
  }
  return { error: 'This plan is for the UPPER floor, but the scene has no level above the ground floor. Add a level with the + in the level selector, then press Apply again.' }
}

/** True when an upper-floor plan would need a new level (so the panel can say so before Apply). */
export function upperLevelMissing(level: 'ground' | 'upper' | undefined): boolean {
  if (level !== 'upper') return false
  const r = levelIdFor('upper', false)
  return 'error' in r && r.error.startsWith('This plan is for the UPPER')
}

/** The site polygon with its street edges and the street width the user set (saved on this device). */
export function plotInfo(): (PlotInfo & { siteId: string }) | null {
  const nodes = useScene.getState().nodes as unknown as Record<string, AnyNodeLike>
  const site = Object.values(nodes).find((n) => n.type === 'site')
  const points = site?.polygon?.points
  if (!site || !points || points.length < 3) return null
  let streetWidth = DEFAULT_STREET_WIDTH_M
  try {
    const v = Number(globalThis.localStorage?.getItem('planify.streetWidth'))
    if (v > 0 && v < 200) streetWidth = v
  } catch {}
  const n = points.length
  return {
    siteId: site.id,
    points: points.map((p) => [p[0] as number, p[1] as number] as [number, number]),
    streetEdges: (site.streetEdges ?? []).filter((i) => i < n),
    streetWidth,
    setbacks: readSetbacks(site, n),
  }
}

/** Flag NEXT_PUBLIC_PLANIFY_POLY=0 goes back to the old behaviour (a rectangle inside the plot, no turning). */
export const polyEnabled = (): boolean => process.env.NEXT_PUBLIC_PLANIFY_POLY !== '0'

/** The per-edge setbacks the user typed (metres), kept on the site node's metadata. Dropped when the corner count changed since. */
function readSetbacks(site: AnyNodeLike, n: number): number[] | undefined {
  const v = site.metadata?.planifySetbacks
  return Array.isArray(v) && v.length === n ? v.map((x) => (typeof x === 'number' && x > 0 ? x : 0)) : undefined
}

/** The plot after the setbacks, as a polygon that follows the real plot shape. Null without a site polygon or when the setbacks leave nothing. */
export function plotPolygon(): [number, number][] | null {
  const info = plotInfo()
  return info ? buildablePolygon(info) : null
}

/** Sets one edge's setback (metres, 0 or empty clears it). Written to the site node, undoable with the editor's undo. */
export function setEdgeSetback(edge: number, metres: number): void {
  const nodes = useScene.getState().nodes as unknown as Record<string, AnyNodeLike>
  const info = plotInfo()
  if (!info) return
  const site = nodes[info.siteId]
  const n = info.points.length
  const cur = readSetbacks(site as AnyNodeLike, n) ?? new Array<number>(n).fill(0)
  const next = cur.slice()
  next[edge] = Number.isFinite(metres) && metres > 0 ? Math.min(metres, 100) : 0
  useScene.getState().updateNode(info.siteId as never, { metadata: { ...(site?.metadata ?? {}), planifySetbacks: next } } as never)
}

/** Marks an edge as an entrance. Single mode (default): it REPLACES the old one. Multi mode (explicit): added; the first stays the main entrance. */
export function setEntrance(edge: number, multi: boolean): void {
  const info = plotInfo()
  if (!info) return
  const cur = info.streetEdges
  let next: number[]
  if (multi) next = cur.includes(edge) ? cur.filter((e) => e !== edge) : [...cur, edge]
  else next = cur.length === 1 && cur[0] === edge ? [] : [edge]
  useScene.getState().updateNode(info.siteId as never, { streetEdges: next } as never)
}

/** The plot after setbacks and the largest building box inside it. Null when the scene has no site polygon. */
export function plotBuildable(): { info: PlotInfo & { siteId: string }; result: PlotResult } | null {
  const info = plotInfo()
  return info ? { info, result: buildableBox(info) } : null
}

/** The building box turned to follow the plot (angle 0 when turning does not help much). Null without a usable site polygon. */
export function plotFit(): OrientedFit | null {
  const info = plotInfo()
  if (info && polyEnabled() && buildablePolygon(info)) return null // no turning: the design runs on the polygon itself
  return info ? orientedFit(info) : null
}

/** The entrance side in the turned frame the design is drawn in (the solver's n/s/e/w). */
export function designFront(): 'n' | 's' | 'e' | 'w' | null {
  const info = plotInfo()
  if (!info) return null
  const fit = polyEnabled() && buildablePolygon(info) ? null : orientedFit(info)
  return frontSideIn(info, fit?.angle ?? 0)
}

/** The lot as the bounding box of the site polygon (the site node's property line). Null when none. */
export function siteBounds(): Bounds | null {
  const nodes = useScene.getState().nodes as unknown as Record<string, AnyNodeLike>
  const site = Object.values(nodes).find((n) => n.type === 'site')
  const points = site?.polygon?.points
  if (!points || points.length < 3) return null
  const xs = points.map((p) => p[0] as number)
  const zs = points.map((p) => p[1] as number)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}

/** What Apply would do to the plan to fit the lot. Null when the scene has no site polygon. */
export function previewFit(plan: Plan): FitPreview {
  const pb = plotBuildable()
  if (pb?.result.ok) {
    // A turned box: fit the plan in the turned frame (centred on the origin), then turn it and move it onto the plot.
    const poly = polyEnabled() ? buildablePolygon(pb.info) : null
    if (poly) {
      // The design was made on the real plot polygon in plot coordinates (no turning): only check it against its bounding box.
      const xs = poly.map((q) => q[0])
      const zs = poly.map((q) => q[1])
      return fitPlanToLot(plan, { minX: Math.min(...xs) - 1.5, maxX: Math.max(...xs) + 1.5, minZ: Math.min(...zs) - 1.5, maxZ: Math.max(...zs) + 1.5 }, { maxCoverage: 0.95 })
    }
    const fit = orientedFit(pb.info)
    if (fit && fit.angle !== 0) {
      const hw = fit.width / 2 + 1.5
      const hd = fit.depth / 2 + 1.5
      const local = fitPlanToLot(plan, { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd }, { maxCoverage: 0.95 })
      if (!local.ok) return local
      const turned: Plan = {
        ...local.plan,
        rooms: local.plan.rooms.map((r) => ({
          ...r,
          polygon: r.polygon.map((p) => {
            const t = turnPt([p[0] as number, p[1] as number], fit.angle)
            // Not rounded: any rounding bends shared walls off a straight line and the overlap check then fails (tested).
            return [t[0] + fit.center[0], t[1] + fit.center[1]]
          }),
        })),
      }
      return { ok: true, plan: turned, report: local.report }
    }
    // The building box already has the setbacks taken off, so grow it by the fit margin (1.5 m) and let the fit take it back.
    const b = pb.result.box
    return fitPlanToLot(plan, { minX: b.minX - 1.5, maxX: b.maxX + 1.5, minZ: b.minZ - 1.5, maxZ: b.maxZ + 1.5 }, { maxCoverage: 0.95 })
  }
  if (pb && !pb.result.ok) return { ok: false, error: pb.result.error }
  const lot = siteBounds()
  return lot ? fitPlanToLot(plan, lot) : null
}

const pastCount = () => useScene.temporal.getState().pastStates.length

export function applyPlan(input: Plan): ApplyResult {
  const before = pastCount()
  const target = levelIdFor(input.level, true)
  if ('error' in target) return { ok: false, error: target.error }
  const levelId = target.id
  let plan = input
  let fit: FitReport | null = null
  const preview = previewFit(input)
  if (preview) {
    if (!preview.ok) {
      const n = pastCount() - before
      if (n > 0) useScene.temporal.getState().undo(n)
      return { ok: false, error: preview.error }
    }
    plan = preview.plan
    fit = preview.report
  }
  const names: string[] = []
  const rollback = () => {
    const n = pastCount() - before
    if (n > 0) useScene.temporal.getState().undo(n)
  }
  for (const room of plan.rooms) {
    try {
      const nodes = useScene.getState().nodes
      const result = createZone(nodes as never, {
        levelId,
        polygon: room.polygon.map((p) => [p[0], p[1]] as [number, number]),
        name: room.name,
        enclose: true,
        mintId: generateId as never,
      })
      if (result.conflicts?.length) {
        rollback()
        return { ok: false, error: `${room.name}: ${result.conflicts.map((c) => c.message).join(' ')}` }
      }
      useScene.getState().applyNodeChanges(structureChangeBatch(result.changes) as never)
      names.push(room.name)
    } catch (cause) {
      rollback()
      const message = cause instanceof Error ? cause.message : String(cause)
      return { ok: false, error: `${room.name}: ${message}` }
    }
  }
  const after = pastCount()
  return { ok: true, handle: { steps: after - before, pastAfter: after, names }, fit }
}

/** Undoes what applyPlan did, but only while nothing else was done in the scene since. */
export function undoPlan(handle: ApplyHandle): { ok: true } | { ok: false; error: string } {
  if (pastCount() !== handle.pastAfter) {
    return { ok: false, error: 'The scene changed after the plan was applied. Use Ctrl+Z in the editor instead.' }
  }
  if (handle.steps > 0) useScene.temporal.getState().undo(handle.steps)
  return { ok: true }
}

/** The entrance side now marked on the plot (first street edge), or null when none is marked. */
export function currentFront(): 'n' | 's' | 'e' | 'w' | null {
  const info = plotInfo()
  return info ? frontSide(info) : null
}

/** Marks the plot edge on that side as the street entrance (first street edge). Same thing the plot card does by a click. */
export function setFrontSide(side: 'n' | 's' | 'e' | 'w'): void {
  const info = plotInfo()
  if (!info) return
  const i = edgeForSide(info.points, side)
  const next = polyEnabled() ? [i] : [i, ...info.streetEdges.filter((e) => e !== i)]
  useScene.getState().updateNode(info.siteId as never, { streetEdges: next } as never)
}

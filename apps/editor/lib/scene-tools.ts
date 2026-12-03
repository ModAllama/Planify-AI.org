// Scene tools for the chat assistant. Client side only: they use the live scene store and the
// editor's own room commands (core `transformZone`, `deleteZone`, `setWallGeometry`), so a tool
// does what the editor's own handles do, and every tool is one undo step.
// Code here only checks and applies. The model decides what to change.
import {
  AnyNode,
  applyZoneTransformPlan,
  deleteZone,
  generateId,
  rotateZone,
  setWallGeometry,
  structureChangeBatch,
  transformZone,
  useScene,
} from '@pascal-app/core'
import { polygonArea } from './agent-plan'
import { siteBounds } from './apply-plan'
import { BUILD_SCENE_TOOLS } from './scene-build-tools'
import { SCENE_TOOL_DOCS } from './scene-tool-docs'

export type ToolResult = { ok: true; result: unknown } | { ok: false; error: string }
export type ToolCall = { tool: string; args?: Record<string, unknown> }

type N = {
  id: string
  type: string
  name?: string
  parentId?: string | null
  visible?: boolean
  position?: number[]
  rotation?: number[] | number
  scale?: number[]
  polygon?: number[][]
  start?: number[]
  end?: number[]
  thickness?: number
  height?: number
  level?: number
  children?: string[]
  [k: string]: unknown
}

const MAX_MOVE = 60 // metres in one call
const MAX_COORD = 200
const nodes = () => useScene.getState().nodes as unknown as Record<string, N | undefined>
const fail = (error: string): ToolResult => ({ ok: false, error })
const done = (result: unknown): ToolResult => ({ ok: true, result })
const num = (v: unknown, name: string, lo = -MAX_COORD, hi = MAX_COORD): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a number`)
  if (v < lo || v > hi) throw new Error(`${name} must be between ${lo} and ${hi}`)
  return v
}
const str = (v: unknown, name: string, max = 80): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} must be a non-empty string`)
  return v.trim().slice(0, max)
}
const node = (id: unknown, type?: string | string[]): N => {
  const n = nodes()[str(id, 'id', 100)]
  if (!n) throw new Error(`No element with id ${String(id)}. Use list_nodes to find ids.`)
  const types = type === undefined ? null : Array.isArray(type) ? type : [type]
  if (types && !types.includes(n.type)) throw new Error(`${n.id} is a ${n.type}, this tool needs: ${types.join(' or ')}`)
  return n
}
const r2 = (x: number) => Math.round(x * 100) / 100

function bbox(poly: number[][]) {
  const xs = poly.map((p) => p[0] as number)
  const zs = poly.map((p) => p[1] as number)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}
const brief = (n: N) => ({
  id: n.id,
  type: n.type,
  ...(n.name ? { name: n.name } : {}),
  ...(n.parentId ? { parent: n.parentId } : {}),
  ...(n.polygon ? { area_m2: r2(polygonArea(n.polygon)), box: bbox(n.polygon) } : {}),
  ...(Array.isArray(n.position) ? { position: n.position.map(r2) } : {}),
  ...(n.start && n.end ? { start: n.start.map(r2), end: n.end.map(r2) } : {}),
})

/** Keep a moved shape inside the lot when the scene has one. */
function insideLot(box: { minX: number; maxX: number; minZ: number; maxZ: number }): string | null {
  const lot = siteBounds()
  if (!lot) return null
  const e = 0.01
  if (box.minX < lot.minX - e || box.maxX > lot.maxX + e || box.minZ < lot.minZ - e || box.maxZ > lot.maxZ + e) {
    return `That would leave the lot (x ${r2(lot.minX)}..${r2(lot.maxX)}, z ${r2(lot.minZ)}..${r2(lot.maxZ)}).`
  }
  return null
}

function roomPlan(plan: { changes: unknown[]; conflicts?: { message: string }[] }): string | null {
  if (plan.conflicts?.length) return plan.conflicts.map((c) => c.message).join(' ')
  if (!plan.changes.length) return 'Nothing would change.'
  return null
}

type Tool = {
  doc: string
  run: (a: Record<string, unknown>) => ToolResult
}

export const SCENE_TOOLS: Record<string, Tool> = {
  scene_summary: {
    doc: SCENE_TOOL_DOCS.scene_summary,
    run: () => {
      const all = Object.values(nodes()).filter((n): n is N => !!n)
      const lot = siteBounds()
      const levels = all.filter((n) => n.type === 'level').sort((a, b) => (a.level ?? 0) - (b.level ?? 0))
      return done({
        lot: lot ? { width: r2(lot.maxX - lot.minX), depth: r2(lot.maxZ - lot.minZ), ...lot } : null,
        levels: levels.map((l) => {
          const inLevel = all.filter((n) => n.parentId === l.id)
          const count = (t: string) => inLevel.filter((n) => n.type === t).length
          return {
            id: l.id,
            level: l.level ?? 0,
            rooms: inLevel.filter((n) => n.type === 'zone').map(brief),
            walls: count('wall'),
            items: count('item'),
          }
        }),
      })
    },
  },
  list_nodes: {
    doc: SCENE_TOOL_DOCS.list_nodes,
    run: (a) => {
      const type = a.type === undefined ? null : str(a.type, 'type', 30)
      const parent = a.parent === undefined ? null : str(a.parent, 'parent', 100)
      const out = Object.values(nodes())
        .filter((n): n is N => !!n && n.type !== 'site' && n.type !== 'building')
        .filter((n) => (type ? n.type === type : true) && (parent ? n.parentId === parent : true))
      return done({ total: out.length, nodes: out.slice(0, 60).map(brief) })
    },
  },
  get_node: {
    doc: SCENE_TOOL_DOCS.get_node,
    run: (a) => {
      const n = node(a.id)
      const json = JSON.stringify(n)
      return done(json.length > 2500 ? { ...brief(n), note: 'large element, only the summary is shown' } : n)
    },
  },
  move_room: {
    doc: SCENE_TOOL_DOCS.move_room,
    run: (a) => {
      const z = node(a.id, 'zone')
      const dx = num(a.dx ?? 0, 'dx', -MAX_MOVE, MAX_MOVE)
      const dz = num(a.dz ?? 0, 'dz', -MAX_MOVE, MAX_MOVE)
      if (z.polygon) {
        const b = bbox(z.polygon)
        const out = insideLot({ minX: b.minX + dx, maxX: b.maxX + dx, minZ: b.minZ + dz, maxZ: b.maxZ + dz })
        if (out) return fail(out)
      }
      const plan = transformZone(useScene.getState().nodes as never, { zoneId: z.id, translate: [dx, dz], mintId: generateId as never })
      const bad = roomPlan(plan)
      if (bad) return fail(bad)
      applyZoneTransformPlan(plan as never)
      return done(brief(nodes()[z.id] ?? z))
    },
  },
  rotate_room: {
    doc: SCENE_TOOL_DOCS.rotate_room,
    run: (a) => {
      const z = node(a.id, 'zone')
      const q = a.quarterTurns === -1 ? -1 : 1
      const plan = rotateZone(useScene.getState().nodes as never, { zoneId: z.id, quarterTurns: q, mintId: generateId as never })
      const bad = roomPlan(plan)
      if (bad) return fail(bad)
      applyZoneTransformPlan(plan as never)
      return done(brief(nodes()[z.id] ?? z))
    },
  },
  rename_room: {
    doc: SCENE_TOOL_DOCS.rename_room,
    run: (a) => {
      const z = node(a.id, 'zone')
      useScene.getState().updateNode(z.id as never, { name: str(a.name, 'name', 60) } as never)
      return done(brief(nodes()[z.id] ?? z))
    },
  },
  delete_room: {
    doc: SCENE_TOOL_DOCS.delete_room,
    run: (a) => {
      const z = node(a.id, 'zone')
      const plan = deleteZone(useScene.getState().nodes as never, { zoneId: z.id, contents: 'delete' })
      if (plan.payload.mode === 'blocked') return fail(plan.conflicts?.[0]?.message ?? 'This room cannot be deleted: its walls are shared.')
      const bad = roomPlan(plan)
      if (bad) return fail(bad)
      useScene.getState().applyNodeChanges(structureChangeBatch(plan.changes) as never)
      return done({ deleted: z.id, name: z.name })
    },
  },
  move_item: {
    doc: SCENE_TOOL_DOCS.move_item,
    run: (a) => {
      const n = node(a.id)
      if (!Array.isArray(n.position) || n.position.length !== 3) return fail(`${n.id} has no position. Use list_nodes to find a movable item.`)
      const parent = n.parentId ? nodes()[n.parentId] : undefined
      if (parent && parent.type === 'wall') return fail('This element is fixed to a wall. Move the wall, or delete it and place it again.')
      const [px, py, pz] = n.position as [number, number, number]
      const x = a.x !== undefined ? num(a.x, 'x') : px + (a.dx !== undefined ? num(a.dx, 'dx', -MAX_MOVE, MAX_MOVE) : 0)
      const z = a.z !== undefined ? num(a.z, 'z') : pz + (a.dz !== undefined ? num(a.dz, 'dz', -MAX_MOVE, MAX_MOVE) : 0)
      const y = a.y !== undefined ? num(a.y, 'y', -5, 20) : py
      const out = insideLot({ minX: x, maxX: x, minZ: z, maxZ: z })
      if (out) return fail(out)
      useScene.getState().updateNode(n.id as never, { position: [x, y, z] } as never)
      return done(brief(nodes()[n.id] ?? n))
    },
  },
  rotate_item: {
    doc: SCENE_TOOL_DOCS.rotate_item,
    run: (a) => {
      const n = node(a.id)
      if (!Array.isArray(n.rotation) || n.rotation.length !== 3) return fail(`${n.id} cannot be rotated.`)
      const cur = n.rotation as [number, number, number]
      const rad =
        a.delta !== undefined
          ? cur[1] + (num(a.delta, 'delta', -360, 360) * Math.PI) / 180
          : (num(a.degrees, 'degrees', -720, 720) * Math.PI) / 180
      useScene.getState().updateNode(n.id as never, { rotation: [cur[0], rad, cur[2]] } as never)
      return done(brief(nodes()[n.id] ?? n))
    },
  },
  scale_item: {
    doc: SCENE_TOOL_DOCS.scale_item,
    run: (a) => {
      const n = node(a.id)
      if (!Array.isArray(n.scale) || n.scale.length !== 3) return fail(`${n.id} cannot be scaled.`)
      const f = num(a.factor, 'factor', 0.3, 3)
      const s = n.scale as [number, number, number]
      useScene.getState().updateNode(n.id as never, { scale: [s[0] * f, s[1] * f, s[2] * f] } as never)
      return done(brief(nodes()[n.id] ?? n))
    },
  },
  set_wall: {
    doc: SCENE_TOOL_DOCS.set_wall,
    run: (a) => {
      const w = node(a.id, 'wall')
      const pt = (v: unknown, name: string): [number, number] => {
        if (!Array.isArray(v) || v.length !== 2) throw new Error(`${name} must be [x, z]`)
        return [num(v[0], `${name}[0]`), num(v[1], `${name}[1]`)]
      }
      const start = a.start !== undefined ? pt(a.start, 'start') : undefined
      const end = a.end !== undefined ? pt(a.end, 'end') : undefined
      const thickness = a.thickness !== undefined ? num(a.thickness, 'thickness', 0.05, 1) : undefined
      const height = a.height !== undefined ? num(a.height, 'height', 1, 8) : undefined
      for (const p of [start, end]) if (p) {
        const out = insideLot({ minX: p[0], maxX: p[0], minZ: p[1], maxZ: p[1] })
        if (out) return fail(out)
      }
      if (start || end || thickness !== undefined) {
        const plan = setWallGeometry(useScene.getState().nodes as never, {
          wallId: w.id,
          ...(start ? { start } : {}),
          ...(end ? { end } : {}),
          ...(thickness !== undefined ? { thickness } : {}),
          mintId: generateId as never,
        })
        const bad = roomPlan(plan)
        if (bad) return fail(bad)
        useScene.getState().applyNodeChanges(structureChangeBatch(plan.changes) as never)
      }
      if (height !== undefined) useScene.getState().updateNode(w.id as never, { height } as never)
      return done(brief(nodes()[w.id] ?? w))
    },
  },
  set_properties: {
    doc: SCENE_TOOL_DOCS.set_properties,
    run: (a) => {
      const n = node(a.id)
      const patch = a.patch
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail('patch must be an object of the keys to change')
      const keys = Object.keys(patch as object)
      if (keys.length === 0 || keys.length > 12) return fail('patch needs 1 to 12 keys')
      for (const k of keys) {
        if (['id', 'type', 'object', 'parentId', 'children'].includes(k)) return fail(`${k} cannot be changed`)
        if (!(k in n)) return fail(`${n.type} has no property "${k}". Use get_node to see its keys.`)
      }
      const merged = { ...n, ...(patch as object) }
      const check = AnyNode.safeParse(merged)
      if (!check.success) return fail(`Not valid for a ${n.type}: ${check.error.issues[0]?.path.join('.')} ${check.error.issues[0]?.message}`)
      useScene.getState().updateNode(n.id as never, patch as never)
      return done(brief(nodes()[n.id] ?? n))
    },
  },
  delete_node: {
    doc: SCENE_TOOL_DOCS.delete_node,
    run: (a) => {
      const n = node(a.id)
      if (['zone', 'level', 'building', 'site'].includes(n.type)) return fail(n.type === 'zone' ? 'Use delete_room for rooms.' : `A ${n.type} cannot be deleted by the assistant.`)
      useScene.getState().deleteNode(n.id as never)
      return done({ deleted: n.id, type: n.type })
    },
  },
  undo: {
    doc: SCENE_TOOL_DOCS.undo,
    run: () => {
      const t = useScene.temporal.getState()
      if (t.pastStates.length === 0) return fail('Nothing to undo.')
      t.undo()
      return done('undone')
    },
  },
  ...BUILD_SCENE_TOOLS,
}

/** Run one tool call. Never throws: a bad argument comes back as an error the model can read. */
export function runSceneTool(call: ToolCall): ToolResult {
  const tool = SCENE_TOOLS[call.tool]
  if (!tool) return fail(`Unknown tool "${call.tool}". Tools: ${Object.keys(SCENE_TOOLS).join(', ')}`)
  try {
    return tool.run(call.args ?? {})
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : String(cause))
  }
}

const FENCE = /```(?:tool|json)?\s*\n?([\s\S]*?)```/g

/** Tool calls the model wrote in a reply: a fenced block {"calls":[{"tool":"...","args":{...}}]}. */
export function extractToolCalls(reply: string): { calls: ToolCall[]; text: string } | null {
  for (const m of reply.matchAll(FENCE)) {
    try {
      const raw = JSON.parse((m[1] as string).trim()) as { calls?: unknown; tool?: unknown }
      const list = Array.isArray(raw.calls) ? raw.calls : typeof raw.tool === 'string' ? [raw] : null
      if (!list) continue
      const calls = list
        .filter((c): c is ToolCall => !!c && typeof (c as ToolCall).tool === 'string')
        .slice(0, 6)
      if (calls.length === 0) continue
      return { calls, text: reply.replace(m[0], '').trim() }
    } catch {}
  }
  return null
}

export const TOOL_RESULTS_PREFIX = '[tool results]'

/** The follow-up message that carries tool results back to the model. */
export function formatToolResults(items: Array<{ call: ToolCall; result: ToolResult }>): string {
  const lines = items.map(({ call, result }) => {
    const body = JSON.stringify(result.ok ? result.result : result.error)
    return `${result.ok ? 'ok' : 'ERROR'} ${call.tool}: ${body.length > 2500 ? `${body.slice(0, 2500)}...` : body}`
  })
  return `${TOOL_RESULTS_PREFIX}\n${lines.join('\n')}`
}

// Sanad's tools for the Elements and Build panels. They run the same shared agent operations the
// editor's own agent surfaces use (core `AGENT_OPERATIONS`), on the live scene, one undo step each,
// so the assistant can add anything the panels offer after the design is made.
// Code here only looks things up, checks and runs. The model decides what to add and where.
// Remove the spread in scene-tools.ts (SCENE_TOOLS) to switch all of it off.
import { generateId, nodeRegistry, useScene } from '@pascal-app/core'
import { AGENT_OPERATIONS, addWallOpening, applyAgentOutcome } from '@pascal-app/core/agent-operations'
import { AGENT_TOOL_CONTRACTS } from '@pascal-app/core/agent-tools'
import { createAgentHost, liveSceneRuntime } from '@pascal-app/core/runtime'
import { applySaudiCatalog, CATALOG_ITEMS, ITEM_NAMES_AR, uiFlag } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { z } from 'zod'
import { SCENE_TOOL_DOCS } from './scene-tool-docs'

type ToolResult = { ok: true; result: unknown } | { ok: false; error: string }
type Tool = { doc: string; run: (a: Record<string, unknown>) => ToolResult }
const fail = (error: string): ToolResult => ({ ok: false, error })
const done = (result: unknown): ToolResult => ({ ok: true, result })

/** Build panel parts and the way to add each one. */
export const BUILD_PARTS: Record<string, string> = {
  wall: 'build add_wall (railing too: wallType railing)',
  door: 'build add_door',
  window: 'build add_window (or add_corner_window, merge_windows)',
  room: 'build create_room (walls + floor + doors and windows by edge)',
  column: 'build add_column',
  stair: 'build create_stair (measure_stair, fit_stair first if unsure)',
  roof: 'build create_roof',
  level: 'build add_level',
  fence: 'build add_fence',
  hedge: 'build add_hedge',
  planting: 'build add_planting',
  tree: 'build add_tree',
  rock: 'build add_rock',
  lawn: 'build add_site_surface',
  terrace: 'build add_site_surface (or create_room with roomType deck, patio or porch)',
  steps: 'build add_steps',
  slab: 'add_part slab (floors are normally made by create_room)',
  ceiling: 'add_part ceiling (ceilings are normally made by create_room)',
  elevator: 'add_part elevator',
  shelf: 'add_part shelf',
  post: 'add_part post',
  spawn: 'add_part spawn (hidden from the panel for Saudi homes)',
  cabinet: 'add_part cabinet',
  beam: 'add_part beam (hidden from the panel for Saudi homes)',
  block: 'add_part block (hidden from the panel for Saudi homes)',
  road: 'not available to the assistant (hidden from the panel for Saudi homes)',
  mep: 'not available to the assistant (hidden from the panel for Saudi homes); the user draws it in the Build panel',
  terrain: 'build add_site_surface; sculpting the ground is done by the user in the Build panel',
  kitchen: 'list_catalog category kitchen, then build place_items (cabinets, counters, fridge, stove, hood)',
  furniture_and_fixtures: 'list_catalog, then build place_items (or furnish_room)',
}

const BUILD_TOOLS = new Set([
  'add_wall', 'set_wall_type', 'add_fence', 'add_hedge', 'add_planting', 'add_tree', 'add_rock',
  'add_site_surface', 'add_steps', 'add_corner_window', 'merge_windows', 'add_level', 'create_stair',
  'measure_stair', 'fit_stair', 'add_column', 'create_roof', 'move_roofs_to_roof_level', 'create_room',
  'furnish_room', 'place_items', 'place_in_room', 'paint', 'divide_zone', 'merge_zones',
  'set_zone_intent', 'list_levels', 'get_level_summary', 'get_walls', 'get_zones', 'find_by_type',
  'verify_scene', 'add_door', 'add_window',
])

const ADD_PART_KINDS = new Set(['slab', 'ceiling', 'elevator', 'shelf', 'post', 'spawn', 'lawn', 'terrace', 'cabinet', 'beam', 'block'])

type Contract = { name: string; title?: string; description: string; input: Record<string, z.ZodType> }
const contracts = AGENT_TOOL_CONTRACTS as unknown as readonly Contract[]
const contractOf = (name: string) => contracts.find((c) => c.name === name)

const nodes = () => useScene.getState().nodes as unknown as Record<string, { id: string; type: string; level?: number } | undefined>

function activeLevelId(): string | null {
  const picked = useViewer.getState().selection.levelId
  if (picked && nodes()[picked]) return picked
  const levels = Object.values(nodes()).filter((n): n is NonNullable<typeof n> => !!n && n.type === 'level')
  levels.sort((a, b) => (a.level ?? 0) - (b.level ?? 0))
  return levels[0]?.id ?? null
}

function catalogItems() {
  const items = CATALOG_ITEMS as unknown as Array<{ id?: string; name: string; category?: string; attachTo?: string; dimensions?: number[] }>
  return uiFlag('saudiCatalog') ? applySaudiCatalog(items) : items
}

function describeInput(c: Contract) {
  const fields: Record<string, string> = {}
  for (const [key, schema] of Object.entries(c.input)) {
    const s = schema as z.ZodType & { description?: string; isOptional?: () => boolean }
    const optional = typeof s.isOptional === 'function' && s.isOptional()
    fields[key] = `${optional ? '(optional) ' : ''}${(s.description ?? '').slice(0, 160)}`
  }
  return fields
}

function runOperation(name: string, input: Record<string, unknown>): ToolResult {
  if (!BUILD_TOOLS.has(name)) return fail(`"${name}" is not a build tool. Use list_build_tools.`)
  const contract = contractOf(name)
  if (!contract) return fail(`No contract for ${name}.`)
  const parsed = z.object(contract.input).safeParse(input ?? {})
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
    return fail(`Bad input for ${name}: ${issues.join('; ')}. list_build_tools {name:"${name}"} shows the fields.`)
  }
  const data = parsed.data as Record<string, unknown>
  const levelId = activeLevelId()
  const context = { activeLevelId: levelId, catalog: CATALOG_ITEMS as never }
  const current = useScene.getState().nodes as never

  if (name === 'add_door' || name === 'add_window') {
    const planned = addWallOpening(current, { kind: name === 'add_door' ? 'door' : 'window', ...(data as object) } as never)
    return done(applyAgentOutcome({ result: planned.result, changes: planned.changes } as never, createAgentHost(liveSceneRuntime)))
  }
  const operation = (AGENT_OPERATIONS as unknown as Record<string, (n: unknown, i: unknown, c: unknown) => unknown>)[name]
  if (!operation) return fail(`${name} is not available here.`)
  const outcome = operation(current, data, context)
  return done(applyAgentOutcome(outcome as never, createAgentHost(liveSceneRuntime)))
}

export const BUILD_SCENE_TOOLS: Record<string, Tool> = {
  list_catalog: {
    doc: SCENE_TOOL_DOCS.list_catalog as string,
    run: (a) => {
      const category = typeof a.category === 'string' ? a.category.toLowerCase() : ''
      const search = typeof a.search === 'string' ? a.search.toLowerCase() : ''
      const rows = catalogItems()
        .filter((i) => (!category || (i.category ?? '').toLowerCase() === category))
        .filter((i) => {
          if (!search) return true
          const ar = i.id ? (ITEM_NAMES_AR[i.id] ?? '') : ''
          return `${i.name} ${i.id ?? ''} ${ar}`.toLowerCase().includes(search)
        })
      return done({
        total: rows.length,
        items: rows.slice(0, 60).map((i) => ({
          id: i.id,
          name: i.name,
          ...(i.id && ITEM_NAMES_AR[i.id] ? { ar: ITEM_NAMES_AR[i.id] } : {}),
          category: i.category,
          ...(i.attachTo ? { attachTo: i.attachTo } : {}),
          size: i.dimensions,
        })),
      })
    },
  },
  list_build_tools: {
    doc: SCENE_TOOL_DOCS.list_build_tools as string,
    run: (a) => {
      if (typeof a.name === 'string' && a.name) {
        const c = contractOf(a.name)
        if (!c || !BUILD_TOOLS.has(a.name)) return fail(`Unknown build tool "${a.name}". Names: ${[...BUILD_TOOLS].join(', ')}`)
        return done({ name: c.name, about: c.description.slice(0, 700), input: describeInput(c) })
      }
      return done({ parts: BUILD_PARTS, tools: [...BUILD_TOOLS] })
    },
  },
  build: {
    doc: SCENE_TOOL_DOCS.build as string,
    run: (a) => {
      if (typeof a.tool !== 'string') return fail('tool must be a build tool name. Use list_build_tools.')
      const input = a.input && typeof a.input === 'object' && !Array.isArray(a.input) ? (a.input as Record<string, unknown>) : {}
      return runOperation(a.tool, input)
    },
  },
  add_part: {
    doc: SCENE_TOOL_DOCS.add_part as string,
    run: (a) => {
      const kind = typeof a.kind === 'string' ? a.kind : ''
      if (!ADD_PART_KINDS.has(kind)) return fail(`kind must be one of: ${[...ADD_PART_KINDS].join(', ')}`)
      const def = nodeRegistry.get(kind)
      if (!def) return fail(`This build has no "${kind}" part registered.`)
      const parentId = typeof a.parentId === 'string' ? a.parentId : activeLevelId()
      if (!parentId || !nodes()[parentId]) return fail('No level to add it to. Use list_levels.')
      const props = a.props && typeof a.props === 'object' && !Array.isArray(a.props) ? (a.props as Record<string, unknown>) : {}
      for (const k of ['id', 'type', 'parentId', 'children']) if (k in props) return fail(`${k} cannot be set`)
      const checked = (def.schema as z.ZodType).safeParse({ ...def.defaults(), ...props, id: generateId(kind), type: kind })
      if (!checked.success) {
        const i = checked.error.issues[0]
        return fail(`Not valid for a ${kind}: ${i?.path.join('.')} ${i?.message}`)
      }
      useScene.getState().createNode(checked.data as never, parentId as never)
      return done({ created: (checked.data as { id: string }).id, kind, parent: parentId })
    },
  },
}

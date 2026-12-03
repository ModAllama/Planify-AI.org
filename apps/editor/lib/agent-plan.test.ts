import { describe, expect, test } from 'bun:test'
import { extractPlan, fitPlanToLot, polygonArea, validatePlan } from './agent-plan'

const sq = (x: number, z: number, w: number, d: number) => [
  [x, z],
  [x + w, z],
  [x + w, z + d],
  [x, z + d],
]

describe('agent-plan', () => {
  test('area of a rectangle', () => {
    expect(polygonArea(sq(0, 0, 6, 5))).toBe(30)
  })

  test('accepts two rooms that share an edge', () => {
    const r = validatePlan({
      rooms: [
        { name: 'Majlis', polygon: sq(0, 0, 6, 5) },
        { name: 'Living', polygon: sq(6, 0, 5, 5) },
      ],
    })
    expect(r.ok).toBe(true)
  })

  test('rejects overlapping rooms', () => {
    const r = validatePlan({
      rooms: [
        { name: 'A', polygon: sq(0, 0, 6, 5) },
        { name: 'B', polygon: sq(3, 1, 6, 5) },
      ],
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems.some((p) => p.code === 'overlap')).toBe(true)
  })

  test('rejects a room inside another', () => {
    const r = validatePlan({
      rooms: [
        { name: 'A', polygon: sq(0, 0, 10, 10) },
        { name: 'B', polygon: sq(2, 2, 3, 3) },
      ],
    })
    expect(r.ok).toBe(false)
  })

  test('rejects tiny, huge, far and bow-tie polygons', () => {
    expect(validatePlan({ rooms: [{ name: 'A', polygon: sq(0, 0, 1, 1) }] }).ok).toBe(false)
    expect(validatePlan({ rooms: [{ name: 'A', polygon: sq(0, 0, 30, 30) }] }).ok).toBe(false)
    expect(validatePlan({ rooms: [{ name: 'A', polygon: sq(500, 0, 5, 5) }] }).ok).toBe(false)
    const bow = [
      [0, 0],
      [5, 5],
      [5, 0],
      [0, 5],
    ]
    expect(validatePlan({ rooms: [{ name: 'A', polygon: bow }] }).ok).toBe(false)
  })

  test('rejects bad wall index, NaN and duplicate names', () => {
    expect(
      validatePlan({ rooms: [{ name: 'A', polygon: sq(0, 0, 5, 5), doors: [{ wallIndex: 9 }] }] }).ok,
    ).toBe(false)
    expect(validatePlan({ rooms: [{ name: 'A', polygon: [[0, 0], [Number.NaN, 1], [2, 2]] }] }).ok).toBe(false)
    expect(
      validatePlan({
        rooms: [
          { name: 'A', polygon: sq(0, 0, 5, 5) },
          { name: 'a', polygon: sq(5, 0, 5, 5) },
        ],
      }).ok,
    ).toBe(false)
  })

  test('extractPlan reads a fenced block and ignores other code', () => {
    const text = 'Here.\n```json\n{"plan":{"rooms":[{"name":"A","polygon":[[0,0],[5,0],[5,5]]}]}}\n```\nDone.'
    const found = extractPlan(text)
    expect(found).not.toBeNull()
    expect(found?.textWithoutPlan).toBe('Here.\n\nDone.')
    expect(extractPlan('```json\n{"x":1}\n```')).toBeNull()
    expect(extractPlan('no code here')).toBeNull()
    expect(extractPlan('```json\n{bad\n```')).toBeNull()
  })

  test('warns about oversized rooms but still accepts the plan', () => {
    const r = validatePlan({ rooms: [{ name: 'Bedroom 3', polygon: sq(0, 0, 8, 8) }, { name: 'Majlis', polygon: sq(8, 0, 6, 5) }] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.warnings.length).toBe(1)
  })

  test('fitPlanToLot scales a large plan into the lot, centres it, keeps shared edges', () => {
    const plan = { rooms: [{ name: 'Majlis', polygon: sq(0, 0, 14, 12) }, { name: 'Living', polygon: sq(14, 0, 14, 12) }] }
    const lot = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }
    const r = fitPlanToLot(plan, lot)
    expect(r.ok).toBe(true)
    if (r.ok) {
      const xs = r.plan.rooms.flatMap((room) => room.polygon.map((p) => p[0] as number))
      expect(Math.min(...xs) >= -10 + 1.5 - 0.06).toBe(true)
      expect(Math.max(...xs) <= 10 - 1.5 + 0.06).toBe(true)
      expect(r.report.totalAfter <= 0.6 * 400 + 0.5).toBe(true)
      expect(validatePlan(r.plan).ok).toBe(true)
      expect(r.plan.rooms[0]?.polygon[1]?.[0]).toBe(r.plan.rooms[1]?.polygon[0]?.[0])
      expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2) < 0.06).toBe(true)
    }
  })

  test('fitPlanToLot only centres a small plan and rejects an absurd one', () => {
    const small = { rooms: [{ name: 'A', polygon: sq(0, 0, 5, 5) }] }
    const r = fitPlanToLot(small, { minX: 0, maxX: 30, minZ: 0, maxZ: 30 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.report.scale).toBe(1)
    const huge = { rooms: [{ name: 'A', polygon: sq(0, 0, 20, 20) }] }
    expect(fitPlanToLot(huge, { minX: 0, maxX: 8, minZ: 0, maxZ: 8 }).ok).toBe(false)
  })

  test('extractPlan tolerates trailing commas, no plan key, and unfenced json', () => {
    const loose = 'Ok\n```json\n{"rooms":[{"name":"A","polygon":[[0,0],[5,0],[5,5],],},]}\n```'
    expect(extractPlan(loose)).not.toBeNull()
    const bare = 'Plan: {"plan":{"rooms":[{"name":"A","polygon":[[0,0],[5,0],[5,5]]}]}} done'
    expect(extractPlan(bare)?.textWithoutPlan).toBe('Plan:  done')
  })
})

import { describe, expect, test } from 'bun:test'
import type { Point2D } from '@planify/compliance'
import { planifyPlugin } from '../index'

const rect = (x1: number, z1: number, x2: number, z2: number): Point2D[] => [
  [x1, z1],
  [x2, z1],
  [x2, z2],
  [x1, z2],
]

describe('Planify Plugin Integration', () => {
  test('creates Gulf room presets with proper metadata and evaluates compliance', () => {
    const plot = {
      id: 'plot_1',
      type: 'zone',
      polygon: rect(0, 0, 20, 25), // 500 sqm
      metadata: { planifyRole: 'plot' },
    }

    const building = {
      id: 'bldg_1',
      type: 'zone',
      polygon: rect(2, 4, 18, 24), // 320 sqm (64%)
      metadata: { planifyRole: 'main_building' },
    }

    // Spawn a Men's Majlis and a Guard Room (external annex: 3.5m x 3.0m = 10.5 sqm)
    const majlis = { id: 'majlis_1', ...planifyPlugin.buildRoomZone('majlis_men', 3, 5) }
    const guardRoom = { id: 'guard_1', ...planifyPlugin.buildRoomZone('guard_room', 0, 0) }

    const sceneNodes: any = {
      plot_1: plot,
      bldg_1: building,
      majlis_1: majlis,
      guard_1: guardRoom,
    }

    expect(majlis.metadata.planifyCategory).toBe('majlis_men')
    expect(guardRoom.metadata.planifyRole).toBe('annex')

    // With guard room annex present, max coverage rises to 70% (320 + 10.5 = 330.5 / 500 = 66.1% -> valid!)
    const report = planifyPlugin.runComplianceCheck(sceneNodes)
    expect(report.metrics.hasAnnex).toBe(true)
    expect(report.metrics.coveragePercentage).toBe(66.1)
    expect(report.isValid).toBe(true)
  })
})

import { describe, expect, test } from 'bun:test'
import { evaluateSceneCompliance, type Point2D } from '../index'

const rect = (x1: number, z1: number, x2: number, z2: number): Point2D[] => [
  [x1, z1],
  [x2, z1],
  [x2, z2],
  [x1, z2],
]

describe('Saudi Building Code Compliance Engine', () => {
  test('flags violation when coverage exceeds 65% without an external annex', () => {
    const mockNodes: any = {
      // Plot: 20m x 25m = 500 sqm
      zone_plot: {
        id: 'zone_plot',
        type: 'zone',
        polygon: rect(0, 0, 20, 25),
        metadata: { planifyRole: 'plot' },
      },
      // Main building: 16m x 22m = 352 sqm (70.4% coverage -> violation without annex)
      zone_building: {
        id: 'zone_building',
        type: 'zone',
        polygon: rect(2, 2, 18, 24),
        metadata: { planifyRole: 'main_building' },
      },
    }

    const report = evaluateSceneCompliance(mockNodes)
    expect(report.isValid).toBe(false)
    expect(report.metrics.coveragePercentage).toBe(70.4)
    expect(report.violations.some((v) => v.ruleId === 'MAX_COVERAGE_RATIO')).toBe(true)
  })

  test('passes compliance when coverage is 64% and setbacks are valid', () => {
    const mockNodes: any = {
      // Plot: 20m x 25m = 500 sqm
      zone_plot: {
        id: 'zone_plot',
        type: 'zone',
        polygon: rect(0, 0, 20, 25),
        metadata: { planifyRole: 'plot' },
      },
      // Main building: 16m x 20m = 320 sqm (64% coverage, 4m front garden, 2m side setbacks)
      zone_building: {
        id: 'zone_building',
        type: 'zone',
        polygon: rect(2, 4, 18, 24),
        metadata: { planifyRole: 'main_building' },
      },
    }

    const report = evaluateSceneCompliance(mockNodes)
    expect(report.isValid).toBe(true)
    expect(report.metrics.coveragePercentage).toBe(64)
    expect(report.violations.length).toBe(0)
  })
})

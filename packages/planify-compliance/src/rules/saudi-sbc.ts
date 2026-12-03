import type { AnyNode, WindowNode, ZoneNode } from '@pascal-app/core'

export type Point2D = readonly [number, number]

export interface BuildingCodeConfig {
  codeName: string
  maxCoverageWithoutAnnex: number
  maxCoverageWithAnnex: number
  minFrontSetback: number
  maxFrontSetback?: number
  minSideSetback: number
  minLightwellArea: number
}

export const SAUDI_RESIDENTIAL_CODE: BuildingCodeConfig = {
  codeName: 'SBC-1101',
  maxCoverageWithoutAnnex: 0.65,
  maxCoverageWithAnnex: 0.70,
  minFrontSetback: 4.0,
  maxFrontSetback: 8.0,
  minSideSetback: 2.0,
  minLightwellArea: 4.0,
}

export interface ComplianceViolation {
  nodeId: string
  ruleId: string
  severity: 'error' | 'warning'
  message: string
}

export interface ComplianceReport {
  codeName: string
  isValid: boolean
  metrics: {
    plotArea: number
    builtArea: number
    coveragePercentage: number
    maxAllowedPercentage: number
    hasAnnex: boolean
  }
  violations: ComplianceViolation[]
}

export function getPolygonArea(polygon: ReadonlyArray<Point2D>): number {
  if (!polygon || polygon.length < 3) return 0
  let area = 0
  for (let i = 0; i < polygon.length; i++) {
    const p1 = polygon.at(i)
    const p2 = polygon.at((i + 1) % polygon.length)
    if (!p1 || !p2) continue
    area += p1.at(0)! * p2.at(1)! - p2.at(0)! * p1.at(1)!
  }
  return Math.abs(area) / 2
}

export function evaluateSceneCompliance(
  nodes: Record<string, AnyNode>,
  config: BuildingCodeConfig = SAUDI_RESIDENTIAL_CODE
): ComplianceReport {
  const violations: ComplianceViolation[] = []
  const allNodes = Object.values(nodes)

  const zones = allNodes.filter((n): n is ZoneNode => n.type === 'zone')
  const windows = allNodes.filter((n): n is WindowNode => n.type === 'window')

  const plot = zones.find((z) => z.metadata?.planifyRole === 'plot')
  const mainBuilding = zones.find((z) => z.metadata?.planifyRole === 'main_building')
  const annexes = zones.filter((z) => z.metadata?.planifyRole === 'annex')
  const lightwells = zones.filter((z) => z.metadata?.planifyCategory === 'lightwell')
  const rooms = zones.filter((z) => z.metadata?.planifyRole === 'room')

  let plotArea = 0
  let builtArea = 0
  let coverageRatio = 0
  const hasAnnex = annexes.length > 0
  const maxAllowedRatio = hasAnnex ? config.maxCoverageWithAnnex : config.maxCoverageWithoutAnnex

  if (plot && mainBuilding) {
    plotArea = getPolygonArea(plot.polygon)
    const mainArea = getPolygonArea(mainBuilding.polygon)
    const annexArea = annexes.reduce((sum, a) => sum + getPolygonArea(a.polygon), 0)
    builtArea = mainArea + annexArea
    coverageRatio = plotArea > 0 ? builtArea / plotArea : 0

    if (coverageRatio > maxAllowedRatio) {
      violations.push({
        nodeId: mainBuilding.id,
        ruleId: 'MAX_COVERAGE_RATIO',
        severity: 'error',
        message: `Building coverage (${(coverageRatio * 100).toFixed(1)}%) exceeds maximum allowed (${maxAllowedRatio * 100}%) ${hasAnnex ? 'with external annex' : 'without external annex'}.`,
      })
    }

    const pBounds = getBounds(plot.polygon)
    const bBounds = getBounds(mainBuilding.polygon)

    const frontGarden = bBounds.minZ - pBounds.minZ
    const leftSetback = bBounds.minX - pBounds.minX
    const rightSetback = pBounds.maxX - bBounds.maxX

    if (frontGarden < config.minFrontSetback) {
      violations.push({
        nodeId: mainBuilding.id,
        ruleId: 'MIN_FRONT_GARDEN',
        severity: 'error',
        message: `Front garden depth (${frontGarden.toFixed(1)}m) is below minimum setback (${config.minFrontSetback}m).`,
      })
    }

    if (config.maxFrontSetback && frontGarden > config.maxFrontSetback) {
      violations.push({
        nodeId: mainBuilding.id,
        ruleId: 'MAX_FRONT_GARDEN',
        severity: 'warning',
        message: `Front garden depth (${frontGarden.toFixed(1)}m) exceeds maximum allowed width (${config.maxFrontSetback}m).`,
      })
    }

    if (leftSetback < config.minSideSetback || rightSetback < config.minSideSetback) {
      violations.push({
        nodeId: mainBuilding.id,
        ruleId: 'MIN_SIDE_SETBACK',
        severity: 'error',
        message: `Side setback is below the required minimum (${config.minSideSetback}m).`,
      })
    }
  }

  for (const lw of lightwells) {
    const lwArea = getPolygonArea(lw.polygon)
    if (lwArea < config.minLightwellArea) {
      violations.push({
        nodeId: lw.id,
        ruleId: 'MIN_LIGHTWELL_AREA',
        severity: 'error',
        message: `Lightwell area (${lwArea.toFixed(1)} sqm) is below minimum required (${config.minLightwellArea} sqm).`,
      })
    }
  }

  for (const room of rooms) {
    const category = room.metadata?.planifyCategory as string | undefined
    if (category === 'corridor' || category === 'storage') continue

    const roomWallIds = (room.metadata?.wallIds as string[]) || []
    const hasWindow = windows.some((w) => w.parentId && roomWallIds.includes(w.parentId))

    if (roomWallIds.length > 0 && !hasWindow) {
      violations.push({
        nodeId: room.id,
        ruleId: 'ROOM_NATURAL_VENTILATION',
        severity: 'error',
        message: `Room (${room.name || room.id}) lacks a window for natural ventilation.`,
      })
    }
  }

  return {
    codeName: config.codeName,
    isValid: violations.filter((v) => v.severity === 'error').length === 0,
    metrics: {
      plotArea,
      builtArea,
      coveragePercentage: Number((coverageRatio * 100).toFixed(1)),
      maxAllowedPercentage: maxAllowedRatio * 100,
      hasAnnex,
    },
    violations,
  }
}

function getBounds(polygon: ReadonlyArray<Point2D>) {
  const xs = polygon.map((p) => p.at(0)!)
  const zs = polygon.map((p) => p.at(1)!)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  }
}

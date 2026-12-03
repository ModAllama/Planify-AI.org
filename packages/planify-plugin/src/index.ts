import type { AnyNode, Plugin } from '@pascal-app/core'
import {
  evaluateSceneCompliance,
  SAUDI_RESIDENTIAL_CODE,
  type BuildingCodeConfig,
  type ComplianceReport,
} from '@planify/compliance'
import {
  buildValidatedGulfZone,
  CreateGulfRoomInputSchema,
  GULF_ROOM_DEFAULTS,
  GulfSpaceUseEnum,
  PlanifyZoneMetadataSchema,
  type CreateGulfRoomInput,
} from './presets/gulf-rooms'

export * from './presets/gulf-rooms'
export { evaluateSceneCompliance, SAUDI_RESIDENTIAL_CODE }

export const planifyPlugin = {
  id: 'planify-gulf-architecture',
  name: 'Planify Gulf Architecture & Compliance',
  apiVersion: 1 as const,
  version: '0.1.0',
  nodes: [],
  defaults: GULF_ROOM_DEFAULTS,
  schemas: {
    metadata: PlanifyZoneMetadataSchema,
    createGulfRoom: CreateGulfRoomInputSchema,
    spaceUse: GulfSpaceUseEnum,
  },

  buildRoomZone(input: CreateGulfRoomInput) {
    return buildValidatedGulfZone(input)
  },

  runComplianceCheck(
    nodes: Record<string, AnyNode>,
    codeConfig: BuildingCodeConfig = SAUDI_RESIDENTIAL_CODE,
  ): ComplianceReport {
    return evaluateSceneCompliance(nodes, codeConfig)
  },
} satisfies Plugin & Record<string, unknown>

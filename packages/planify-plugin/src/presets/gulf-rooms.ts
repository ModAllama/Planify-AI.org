import type { Point2D } from '@planify/compliance'
import { z } from 'zod'

export const GulfSpaceUseEnum = z.enum([
  'mens_majlis',
  'womens_majlis',
  'guard_room',
  'nanny_room',
  'lightwell',
  'living_hall',
  'kitchen',
  'master_bedroom',
])

export type GulfSpaceUse = z.infer<typeof GulfSpaceUseEnum>

export const PlanifyZoneMetadataSchema = z.object({
  planifyVersion: z.literal(1).default(1),
  spaceUse: GulfSpaceUseEnum,
  category: z.enum(['guest', 'family', 'private', 'service', 'outdoor_void']),
  privacy: z.enum(['public', 'semi_private', 'private', 'service']),
  regulatoryRole: z.enum(['plot', 'main_building', 'annex', 'lightwell']).nullable().default(null),
  displayName: z.string().min(1),
  displayNameAr: z.string().min(1),
})

export type PlanifyZoneMetadata = z.infer<typeof PlanifyZoneMetadataSchema>

export interface GulfRoomDefaultSpec {
  spaceUse: GulfSpaceUse
  category: PlanifyZoneMetadata['category']
  defaultPrivacy: PlanifyZoneMetadata['privacy']
  defaultRegulatoryRole: PlanifyZoneMetadata['regulatoryRole']
  displayName: string
  displayNameAr: string
  defaultWidth: number
  defaultDepth: number
  color: string
}

export const GULF_ROOM_DEFAULTS: Record<GulfSpaceUse, GulfRoomDefaultSpec> = {
  mens_majlis: {
    spaceUse: 'mens_majlis',
    category: 'guest',
    defaultPrivacy: 'semi_private',
    defaultRegulatoryRole: null,
    displayName: "Men's Majlis",
    displayNameAr: 'مجلس الرجال',
    defaultWidth: 6.0,
    defaultDepth: 5.0,
    color: '#2563eb',
  },
  womens_majlis: {
    spaceUse: 'womens_majlis',
    category: 'guest',
    defaultPrivacy: 'private',
    defaultRegulatoryRole: null,
    displayName: "Women's Majlis",
    displayNameAr: 'مجلس النساء',
    defaultWidth: 5.5,
    defaultDepth: 4.5,
    color: '#9333ea',
  },
  guard_room: {
    spaceUse: 'guard_room',
    category: 'service',
    defaultPrivacy: 'service',
    defaultRegulatoryRole: null,
    displayName: 'Guard / Driver Room',
    displayNameAr: 'غرفة حارس / سائق',
    defaultWidth: 3.5,
    defaultDepth: 3.0,
    color: '#d97706',
  },
  nanny_room: {
    spaceUse: 'nanny_room',
    category: 'service',
    defaultPrivacy: 'service',
    defaultRegulatoryRole: null,
    displayName: "Nanny's Room",
    displayNameAr: 'غرفة مربية',
    defaultWidth: 3.0,
    defaultDepth: 2.5,
    color: '#0d9488',
  },
  lightwell: {
    spaceUse: 'lightwell',
    category: 'outdoor_void',
    defaultPrivacy: 'service',
    defaultRegulatoryRole: 'lightwell',
    displayName: 'Lightwell',
    displayNameAr: 'منور تهوية',
    defaultWidth: 2.0,
    defaultDepth: 2.0,
    color: '#38bdf8',
  },
  living_hall: {
    spaceUse: 'living_hall',
    category: 'family',
    defaultPrivacy: 'semi_private',
    defaultRegulatoryRole: null,
    displayName: 'Family Living Hall',
    displayNameAr: 'صالة عائلية',
    defaultWidth: 6.0,
    defaultDepth: 5.0,
    color: '#16a34a',
  },
  kitchen: {
    spaceUse: 'kitchen',
    category: 'service',
    defaultPrivacy: 'service',
    defaultRegulatoryRole: null,
    displayName: 'Kitchen',
    displayNameAr: 'مطبخ',
    defaultWidth: 4.5,
    defaultDepth: 4.0,
    color: '#ea580c',
  },
  master_bedroom: {
    spaceUse: 'master_bedroom',
    category: 'private',
    defaultPrivacy: 'private',
    defaultRegulatoryRole: null,
    displayName: 'Master Bedroom',
    displayNameAr: 'غرفة نوم رئيسية',
    defaultWidth: 5.0,
    defaultDepth: 4.5,
    color: '#4f46e5',
  },
}

export const CreateGulfRoomInputSchema = z.object({
  spaceUse: GulfSpaceUseEnum,
  x: z.number().default(0),
  z: z.number().default(0),
  width: z.number().positive().max(50).optional(),
  depth: z.number().positive().max(50).optional(),
  privacy: z.enum(['public', 'semi_private', 'private', 'service']).optional(),
  regulatoryRole: z.enum(['plot', 'main_building', 'annex', 'lightwell']).nullable().optional(),
  customLabel: z.string().min(1).max(100).optional(),
})

export type CreateGulfRoomInput = z.input<typeof CreateGulfRoomInputSchema>

export function buildValidatedGulfZone(rawInput: CreateGulfRoomInput) {
  const input = CreateGulfRoomInputSchema.parse(rawInput)
  const spec = GULF_ROOM_DEFAULTS[input.spaceUse]
  const w = input.width ?? spec.defaultWidth
  const d = input.depth ?? spec.defaultDepth

  const polygon: Point2D[] = [
    [input.x, input.z],
    [input.x + w, input.z],
    [input.x + w, input.z + d],
    [input.x, input.z + d],
  ]

  const metadata = PlanifyZoneMetadataSchema.parse({
    planifyVersion: 1,
    spaceUse: spec.spaceUse,
    category: spec.category,
    privacy: input.privacy ?? spec.defaultPrivacy,
    regulatoryRole:
      input.regulatoryRole !== undefined ? input.regulatoryRole : spec.defaultRegulatoryRole,
    displayName: input.customLabel ?? spec.displayName,
    displayNameAr: spec.displayNameAr,
  })

  return {
    type: 'zone' as const,
    name: metadata.displayName,
    color: spec.color,
    polygon,
    metadata,
  }
}

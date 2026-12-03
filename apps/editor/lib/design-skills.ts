// Skill library for the design agent (agent-dev-60, registry in agent-dev-91): each skill teaches ONE technique.
// The system prompt lists every skill with a one-line description, so the model always knows what exists and
// loads the full text on demand with load_skill. Adding a skill = one new file + one line in SKILL_INDEX.
import { APARTMENT_SKILL } from './design-skill-apartment'
import { CIRCULATION_SKILL } from './design-skill-circulation'
import { GUEST_FLOW_SKILL } from './design-skill-guest-flow'
import { IRREGULAR_SKILL } from './design-skill-irregular'
import { KITCHEN_DINING_SKILL } from './design-skill-kitchen-dining'
import { PRIVATE_WING_SKILL } from './design-skill-private-wing'
import { STAIR_HALL_SKILL } from './design-skill-stair-hall'
import { UPPER_FLOOR_SKILL } from './design-skill-upper-floor'
import { WET_STACKING_SKILL } from './design-skill-wet-stacking'
import { VILLA_SKILL } from './design-skill-villa'

export type SkillInfo = { name: string; line: string }

/** every skill the agent can load, with one line saying what it teaches (shown in the system prompt) */
export const SKILL_INDEX: SkillInfo[] = [
  { name: 'villa', line: 'the full design method and room conventions for a Saudi family villa' },
  { name: 'apartment', line: 'the full design method for an apartment' },
  { name: 'irregular', line: 'designing on angled, rotated or non-rectangular plots' },
  { name: 'guest-flow', line: 'the majlis, guest entrance, guest toilet and dining so guests never cross the family area' },
  { name: 'private-wing', line: 'bedrooms, bathrooms and dressing rooms as the quiet wing' },
  { name: 'wet-stacking', line: 'lining up kitchens, bathrooms and laundry on shared wet walls, stacked across floors' },
  { name: 'stair-hall', line: 'where the stair hall goes and which stair shape (straight, L, U) fits it' },
  { name: 'circulation', line: 'halls and movement: every room reachable, no room through a room' },
  { name: 'upper-floor', line: 'distributing the upper floor: the family private world around the landing hall' },
  { name: 'kitchen-dining', line: 'the kitchen serves the dining room, and the dining room serves guests and family' },
]

/** the full method skills (kept for the older checks); SKILL_INDEX is the whole catalog */
export const SKILL_NAMES = ['villa', 'apartment'] as const
const SKILLS: Record<string, string> = { villa: VILLA_SKILL, apartment: APARTMENT_SKILL, irregular: IRREGULAR_SKILL, 'guest-flow': GUEST_FLOW_SKILL, 'private-wing': PRIVATE_WING_SKILL, 'wet-stacking': WET_STACKING_SKILL, 'stair-hall': STAIR_HALL_SKILL, circulation: CIRCULATION_SKILL, 'upper-floor': UPPER_FLOOR_SKILL, 'kitchen-dining': KITCHEN_DINING_SKILL }

/** plug into the agent as ctx.loadSkill. Unknown names give null, so the tool answers with the list of valid names. */
export const loadSkillText = (name: string): string | null => SKILLS[name.trim().toLowerCase()] ?? null

/** the catalog line the system prompt shows: name (what it teaches); ... so the model knows every skill exists */
export const skillCatalogText = (): string => SKILL_INDEX.map((s) => `${s.name} (${s.line})`).join('; ')

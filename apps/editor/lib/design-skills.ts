// Skill loader for the design agent (agent-dev-60): the text the model gets after load_skill.
import { APARTMENT_SKILL } from './design-skill-apartment'
import { IRREGULAR_SKILL } from './design-skill-irregular'
import { VILLA_SKILL } from './design-skill-villa'

export const SKILL_NAMES = ['villa', 'apartment'] as const
const SKILLS: Record<string, string> = { villa: VILLA_SKILL, apartment: APARTMENT_SKILL, irregular: IRREGULAR_SKILL }

/** plug into the agent as ctx.loadSkill. Unknown names give null, so the tool answers with the list of valid names. */
export const loadSkillText = (name: string): string | null => SKILLS[name.trim().toLowerCase()] ?? null

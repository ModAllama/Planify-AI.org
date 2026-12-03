// Self-test for the skill texts. Run: bun run apps/editor/lib/design-skills.selftest.ts
import { LEVEL_TOOLS, newState, systemFor, TOOL_SPECS } from './design-tools'
import { loadSkillText, SKILL_INDEX, SKILL_NAMES, skillCatalogText } from './design-skills'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
for (const n of SKILL_NAMES) {
  const t = loadSkillText(n) ?? ''
  check(`${n}: loads`, t.length > 500, String(t.length) + ' chars')
  check(`${n}: short enough for a free model (under 7000 chars)`, t.length < 7000)
  for (const h of ['METHOD', 'ROOM CARDS', 'ASK THE USER ONLY WHEN', '1. ZONES', '2. ROOMS', '3. COORDINATES', '4. DIMENSIONS']) check(`${n}: has section ${h}`, t.includes(h))
  check(`${n}: no backticks or template markers`, !t.includes('`') && !t.includes('${'))
  check(`${n}: no curly quotes or em dashes`, !/[\u2018\u2019\u201c\u201d\u2014]/.test(t))
  check(`${n}: no ASCII apostrophe inside Arabic text`, !/[\u0600-\u06FF]'|'[\u0600-\u06FF]/.test(t))
  // the one line that states the USER's own setback rule (marked unverified, apply only on request, agent-dev-72) is exempt
  check(`${n}: no square-metre or building-code numbers`, !/\bm2\b|\b\d+\s?(m|cm|sqm)\b|\bcode\s+\d/i.test(t.replace(/1 cm/g, '').split('\n').filter((l) => !l.startsWith('- Setbacks:')).join('\n')))
  const tools = [...t.matchAll(/\b(get_site|set_zones|propose_rooms|propose_coordinates|submit_dimensions|render_plan|go_back|ask_user_question|check_geometry|load_skill|finish_intake)\b/g)].map((m) => m[1]!)
  check(`${n}: every tool it names exists`, tools.every((x) => !!TOOL_SPECS[x] && Object.values(LEVEL_TOOLS).some((l) => l.includes(x))))
}
const irr = loadSkillText('irregular') ?? ''
check('irregular skill loads, short, no backticks, no code numbers', irr.length > 300 && irr.length < 3000 && !irr.includes('`') && !/\bm2\b|\bcode\s+\d/i.test(irr))
check('irregular skill names the 45 degree default', /45 degrees/.test(irr))
check('unknown skill gives null', loadSkillText('castle') === null)
// agent-dev-91: the library registry
check('the registry lists every loadable skill', SKILL_INDEX.length >= 3 && SKILL_INDEX.every((x) => loadSkillText(x.name) !== null))
check('the catalog line names every skill with its one-liner', SKILL_INDEX.every((x) => skillCatalogText().includes(`${x.name} (`) && skillCatalogText().includes(x.line)))
check('load_skill takes a free name (no enum)', !(TOOL_SPECS.load_skill!.parameters as { properties?: { name?: { enum?: unknown } } }).properties?.name?.enum)
check('the system prompt shows the whole library', SKILL_INDEX.every((x) => systemFor(newState()).includes(x.name)))
check('no skill claims code compliance', SKILL_INDEX.every((x) => !/code-compliant|مطابق للكود/.test(loadSkillText(x.name) ?? '')))
check('names are case-insensitive', loadSkillText(' Villa ') !== null)
// agent-dev-92: the one-technique skills follow the same text hygiene as the full methods
for (const x of SKILL_INDEX.filter((x) => !(SKILL_NAMES as readonly string[]).includes(x.name))) {
  const t = loadSkillText(x.name) ?? ''
  check(`${x.name}: loads, short`, t.length > 300 && t.length < 4000, String(t.length) + ' chars')
  check(`${x.name}: no backticks or template markers`, !t.includes('`') && !t.includes('${'))
  check(`${x.name}: no curly quotes or em dashes`, !/[\u2018\u2019\u201c\u201d\u2014]/.test(t))
  check(`${x.name}: no ASCII apostrophe inside Arabic text`, !/[\u0600-\u06FF]'|'[\u0600-\u06FF]/.test(t))
  check(`${x.name}: no square-metre or building-code numbers`, !/\bm2\b|\b\d+\s?(sqm)\b|\bcode\s+\d/i.test(t))
  const tools = [...t.matchAll(/\b(get_site|set_zones|propose_rooms|propose_coordinates|submit_dimensions|render_plan|go_back|ask_user_question|check_geometry|load_skill|finish_intake|list_elements|set_stair_layout|allocate_floors)\b/g)].map((m) => m[1]!)
  check(`${x.name}: every tool it names exists`, tools.every((y) => !!TOOL_SPECS[y] && Object.values(LEVEL_TOOLS).some((l) => l.includes(y))))
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

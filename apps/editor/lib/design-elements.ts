// The element catalog (agent-dev-90): every element the design agent can place, with WHERE it goes and WHY.
// The model reads this through the list_elements tool, so it always SEES all elements instead of guessing kinds.
// Rule labels (wording matters, never say a plan is "code-compliant"):
//   preference = the user's own stated choice or project rule; he can override it in any project.
//   guidance   = general design practice for ordinary houses; a default, not a rule.
//   verified   = a checked official requirement with edition and clause. NONE is loaded today: never claim one.

export type RuleLabel = 'preference' | 'guidance' | 'verified'

export type ElementInfo = {
  kind: string
  /** Arabic display name (Gulf-friendly MSA) */
  name: string
  /** usual area range m2 (defaults from design-layout.SIZE_RANGE, not code) */
  size?: [number, number]
  /** where to place it and why */
  where: string
  rule: RuleLabel
}

export const ELEMENT_CATALOG: ElementInfo[] = [
  { kind: 'majlis', name: 'مجلس', size: [14, 60], where: 'front, by the entrance, with the guest toilet beside it; guests never cross the family area', rule: 'guidance' },
  { kind: 'guest_toilet', name: 'دورة مياه ضيوف', size: [1.8, 8], where: 'touching the majlis, reachable without entering the family zone', rule: 'guidance' },
  { kind: 'guest_entrance', name: 'مدخل ضيوف', size: [2, 8], where: 'on the street edge when the plot allows a second door; leads to the majlis only', rule: 'guidance' },
  { kind: 'living', name: 'صالة', size: [14, 60], where: 'the centre of the family zone; the family reaches kitchen, stairs and bedrooms without crossing guest rooms', rule: 'guidance' },
  { kind: 'family_living', name: 'صالة عائلية', size: [14, 60], where: 'upper floor centre when asked for; bedrooms open from it', rule: 'guidance' },
  { kind: 'dining', name: 'سفرة', size: [9, 40], where: 'reached from both the majlis side and the family side, next to the kitchen', rule: 'guidance' },
  { kind: 'kitchen', name: 'مطبخ', size: [7, 30], where: 'next to the dining room; a bigger villa may add a closed prep kitchen beside it', rule: 'guidance' },
  { kind: 'hall', name: 'ردهة', size: [3, 40], where: 'the spine that joins front and family rooms so no room is reached only through another', rule: 'guidance' },
  { kind: 'corridor', name: 'ممر', size: [3, 40], where: 'only as wide as needed; rooms opening directly onto each other are fine where it makes sense', rule: 'guidance' },
  { kind: 'bedroom', name: 'غرفة نوم', size: [9, 30], where: 'private zone; a bathroom close by; not reached through the majlis', rule: 'guidance' },
  { kind: 'master_bedroom', name: 'غرفة نوم رئيسية', size: [14, 40], where: 'the back or the upper floor, quiet, with its own bathroom and dressing room', rule: 'guidance' },
  { kind: 'bathroom', name: 'حمام', size: [2.5, 12], where: 'next to a bedroom or the hall; wet rooms stack over wet rooms on two floors', rule: 'guidance' },
  { kind: 'dressing', name: 'غرفة ملابس', size: [3, 10], where: 'between the master bedroom and its bathroom', rule: 'guidance' },
  { kind: 'store', name: 'مخزن', size: [2, 8], where: 'off the kitchen or under the stairs; needs no window', rule: 'guidance' },
  { kind: 'laundry', name: 'غرفة غسيل', size: [3, 9], where: 'upper floor when the house has one (his stated rule, overridable), next to a wet room', rule: 'preference' },
  { kind: 'maid_room', name: 'غرفة خدامة', size: [6, 16], where: 'upper floor (or roof) with a small bathroom beside it — his stated Saudi-custom rule, overridable; on a one-floor house, next to the kitchen or laundry', rule: 'preference' },
  { kind: 'driver_room', name: 'غرفة سائق', size: [6, 16], where: 'ground floor, reached from outside, with its own bathroom', rule: 'guidance' },
  { kind: 'office', name: 'مكتب', size: [8, 30], where: 'a quiet edge; near the majlis when it doubles as a work-from-home office', rule: 'guidance' },
]

/** the stair is one element with three shapes; the model chooses per design (his stated rule: other shapes exist and are chosen per design) */
export const STAIR_SHAPES: { layout: 'straight' | 'l' | 'u'; name: string; where: string; rule: RuleLabel }[] = [
  { layout: 'straight', name: 'سلم مستقيم', where: 'a long, narrow stair hall: one flight along the longer side', rule: 'guidance' },
  { layout: 'l', name: 'سلم حرف L', where: 'a roughly square stair hall: two short flights around one landing, turns at a corner', rule: 'guidance' },
  { layout: 'u', name: 'سلم حرف U', where: 'a compact stair hall: two parallel flights around a landing (or two), needs the least run', rule: 'guidance' },
]

/** defaults for the stair-fit check (NOT code values; tune here). A straight flight needs a run; L and U trade run for width. */
export const STAIR_FIT = {
  /** longest side of the stair hall for a straight flight (m) */
  straightRun: 3.4,
  /** both sides of the hall for an L (m) */
  turnSide: 2.4,
  /** short side of the hall for a U (m) */
  uWidth: 1.9,
  /** long side of the hall for a U (m) */
  uRun: 3.4,
}

/** true when a stair shape fits a hall of sides w x d (m), by the defaults above */
export function stairShapeFits(layout: 'straight' | 'l' | 'u', w: number, d: number): boolean {
  const lo = Math.max(w, d)
  const hi = Math.min(w, d)
  if (layout === 'straight') return lo >= STAIR_FIT.straightRun
  if (layout === 'l') return hi >= STAIR_FIT.turnSide
  return hi >= STAIR_FIT.uWidth && lo >= STAIR_FIT.uRun
}

/** agent-dev-97: when NO shape fits a hall of sides w x d, the exact grows that make one fit (for tool errors and step notes).
 *  The grows are defaults from STAIR_FIT, not code values. */
export function stairFitHint(w: number, d: number): string {
  const lo = Math.max(w, d)
  const hi = Math.min(w, d)
  const opts: string[] = []
  if (hi < STAIR_FIT.turnSide) opts.push(`grow the short side to ${STAIR_FIT.turnSide} m (+${(STAIR_FIT.turnSide - hi).toFixed(1)}) for an L`)
  if (lo < STAIR_FIT.straightRun) opts.push(`grow the long side to ${STAIR_FIT.straightRun} m (+${(STAIR_FIT.straightRun - lo).toFixed(1)}) for a straight flight`)
  const uW = Math.max(0, STAIR_FIT.uWidth - hi)
  const uL = Math.max(0, STAIR_FIT.uRun - lo)
  if (uW > 0 || uL > 0) opts.push([uW > 0 ? `short side +${uW.toFixed(1)}` : '', uL > 0 ? `long side +${uL.toFixed(1)}` : ''].filter(Boolean).join(', ') + ' for a U')
  return `no stair shape fits ${w.toFixed(1)} x ${d.toFixed(1)} m: ${opts.join('; ')}. Grow the hall with resize_room (the neighbour hands over the strip), or call go_back to zones.`
}

/** the code fallback's stair shape for a hall of sides w x d: straight when it is long, U when compact, L when square */
export function defaultStairShape(w: number, d: number): 'straight' | 'l' | 'u' {
  const lo = Math.max(w, d)
  const hi = Math.min(w, d)
  if (lo / Math.max(0.1, hi) >= 1.6 && stairShapeFits('straight', w, d)) return 'straight'
  if (stairShapeFits('u', w, d)) return 'u'
  if (stairShapeFits('l', w, d)) return 'l'
  return 'straight'
}

/** what the model gets from list_elements */
export function elementCatalogText(): string {
  const head =
    'ELEMENTS you can place, with where and why (sizes are usual defaults in m2, not code). rule: preference = the user stated it himself, he may override; guidance = design practice; verified = an official requirement with edition and clause (none loaded today, so never call a plan code-compliant).'
  const rooms = ELEMENT_CATALOG.map((e) => `- ${e.kind} (${e.name})${e.size ? `, usual ${e.size[0]}-${e.size[1]} m2` : ''}: ${e.where}. [${e.rule}]`)
  const stairs = ['Stair shapes (choose with set_stair_layout):', ...STAIR_SHAPES.map((s) => `- ${s.layout} (${s.name}): ${s.where}. [${s.rule}]`)]
  return [head, ...rooms, ...stairs].join('\n')
}

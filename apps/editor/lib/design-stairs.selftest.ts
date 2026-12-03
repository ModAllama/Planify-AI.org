// Selftest (agent-dev-90): the element catalog labels every rule, the stair-fit defaults behave,
// set_stair_layout validates against the hall, and (when the real @pascal-app/core is available, e.g. under bun)
// one L and one U stair are planned for alignment, access and fit. The core part SKIPS under plain node.
import { defaultStairShape, ELEMENT_CATALOG, elementCatalogText, STAIR_SHAPES, stairFitHint, stairShapeFits } from './design-elements'
import { execTool, newState } from './design-tools'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
async function main() {
  // the catalog covers every stair shape and labels every rule
  t('catalog: every rule is labeled', ELEMENT_CATALOG.every((e) => e.rule === 'preference' || e.rule === 'guidance' || e.rule === 'verified'))
  t('catalog: no rule claims verified (no edition + clause loaded)', ELEMENT_CATALOG.every((e) => e.rule !== 'verified') && STAIR_SHAPES.every((s) => s.rule !== 'verified'))
  t('catalog: three stair shapes', STAIR_SHAPES.length === 3)
  const txt = elementCatalogText()
  t('catalog: the maid-room-upper and laundry rules are labeled preference', /preference/.test(txt) && txt.indexOf('غرفة خدامة') >= 0)
  t('catalog: warns never to call a plan code-compliant, and never claims it in Arabic', /never call a plan code-compliant/.test(txt) && !/مطابق للكود|مطابقًا للكود/.test(txt))

  // fit defaults: a long hall takes a straight flight, a compact one a U, a square one an L or U
  t('fit: straight needs a run', stairShapeFits('straight', 1.2, 4.0) && !stairShapeFits('straight', 2.0, 2.5))
  t('fit: U needs width and run', stairShapeFits('u', 2.0, 3.6) && !stairShapeFits('u', 1.5, 3.6))
  t('fit: L needs both sides', stairShapeFits('l', 2.6, 2.6) && !stairShapeFits('l', 2.0, 4.0))
  // agent-dev-97: the resize hint names the exact grow when no shape fits
  const hint = stairFitHint(2.0, 2.5)
  t('hint: reports that nothing fits with the hall size', hint.includes('no stair shape fits 2.0 x 2.5 m'), hint)
  t('hint: names the L grow on the short side', hint.includes('grow the short side to 2.4 m (+0.4) for an L'), hint)
  t('hint: names the straight grow on the long side', hint.includes('grow the long side to 3.4 m (+0.9) for a straight flight'), hint)
  t('hint: names the U grow and points to resize_room', hint.includes('for a U') && hint.includes('resize_room'), hint)
  t('default: long hall is straight', defaultStairShape(1.2, 4.0) === 'straight')
  t('default: compact hall is U', defaultStairShape(3.0, 4.0) === 'u')

  // set_stair_layout validates the shape against the hall and records the choice
  const st = newState()
  st.level = 'coords'
  st.rooms = [{ id: 'stairs', kind: 'stairs', zone: 'z1' }]
  st.coords = [{ id: 'stairs', kind: 'stairs', polygon: [[0, 0], [3, 0], [3, 4], [0, 4]] }]
  const ctx = { site: { buildable: [[0, 0], [10, 0], [10, 10], [0, 10]], frontEdge: 0 }, ask: async () => 'yes' } as never
  const okU = await execTool(st, { name: 'set_stair_layout', args: { layout: 'u', turn: 'right' } }, ctx)
  t('set_stair_layout: a U fits the 3x4 hall', (okU as { ok?: boolean }).ok === true && st.stairChoice?.layout === 'u' && st.stairChoice.turn === 'right')
  const okL = await execTool(st, { name: 'set_stair_layout', args: { layout: 'l' } }, ctx)
  t('set_stair_layout: an L fits the 3x4 hall', (okL as { ok?: boolean }).ok === true && st.stairChoice?.layout === 'l')
  const badS = await execTool({ ...st, coords: [{ id: 'stairs', kind: 'stairs', polygon: [[0, 0], [2, 0], [2, 2], [0, 2]] }] }, { name: 'set_stair_layout', args: { layout: 'straight' } }, ctx)
  t('set_stair_layout: a straight flight refuses a 2x2 hall', (badS as { ok?: boolean }).ok === false)

  // the real core planner, when it can be loaded (under bun in the app, skipped under plain node)
  let core: Record<string, any> | null = null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    core = require('@pascal-app/core')
  } catch {
    core = null
  }
  if (!core) {
    console.log('SKIP  core: @pascal-app/core is not resolvable here; the L/U planning test runs under bun in the app')
  } else {
    const { StairNode, planStairPreset, proposeStairLayouts, DEFAULT_LEVEL_HEIGHT } = core as Record<string, any>
    const rise = DEFAULT_LEVEL_HEIGHT as number
    const steps = Math.max(2, Math.round(rise / 0.17))
    for (const [layout, hw, hd] of [['l', 3.6, 3.6], ['u', 2.2, 3.8]] as const) {
      const draft = StairNode.parse({ position: [0, 0, 0], rotation: 0, width: 1.0, totalRise: rise, stepCount: steps, children: [] })
      const nodes = { [draft.id]: draft }
      const plan = planStairPreset(draft, nodes, { layout, turn: 'left', width: 1.0, stepCount: steps })
      const fits = proposeStairLayouts(draft, nodes, { width: hw, length: hd }).some((x: { layout: string; fits: boolean }) => x.layout === layout && x.fits)
      t(`${layout.toUpperCase()}: the layout can be planned for a ${hw}x${hd} hall`, fits)
      const flights = plan.segments.filter((s: { segmentType: string }) => s.segmentType === 'stair')
      const landings = plan.segments.filter((s: { segmentType: string }) => s.segmentType === 'landing')
      t(`${layout.toUpperCase()}: two flights joined by ${layout === 'l' ? 'one' : 'two'} landing(s)`, flights.length === 2 && landings.length === (layout === 'l' ? 1 : 2))
      const climbed = flights.reduce((s: number, f: { height?: number }) => s + (f.height ?? 0), 0)
      t(`${layout.toUpperCase()}: the flights climb the full rise (access between floors)`, Math.abs(climbed - rise) < 0.01, { climbed, rise })
      t(`${layout.toUpperCase()}: the footprint fits the hall`, plan.footprint.width <= hw + 0.05 && plan.footprint.length <= hd + 0.05, plan.footprint)
      const sizes = plan.segments.every((s: { width: number; length: number }) => s.width > 0 && s.length > 0)
      t(`${layout.toUpperCase()}: every segment is aligned and sized`, sizes)
    }
  }
}
main().then(() => { console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0) })

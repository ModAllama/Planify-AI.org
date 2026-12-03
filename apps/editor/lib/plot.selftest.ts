// Selftest for buildablePolygon (agent-dev-72): node plot.selftest.js, no scene needed.
import { buildablePolygon, polyArea, type Pt } from './plot'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const near = (a: number, b: number, e = 0.01) => Math.abs(a - b) < e
const rect: Pt[] = [[0, 0], [20, 0], [20, 10], [0, 10]]
const info = (points: Pt[], setbacks?: number[]) => ({ points, streetEdges: [0], streetWidth: 20, setbacks })

const none = buildablePolygon(info(rect))
t('no setbacks: the whole plot, nothing thrown away', !!none && near(polyArea(none), 200))
const one = buildablePolygon(info(rect, [3, 0, 0, 0]))
t('one edge 3 m: only that side shrinks (20 x 7)', !!one && near(polyArea(one), 140), one && polyArea(one))
const all = buildablePolygon(info(rect, [2, 2, 2, 2]))
t('all edges 2 m: 16 x 6', !!all && near(polyArea(all), 96), all && polyArea(all))
const cw = buildablePolygon(info([...rect].reverse(), [0, 0, 0, 3].reverse()))
t('winding order does not matter', !!cw && polyArea(cw) > 100, cw && polyArea(cw))
const slant: Pt[] = [[0, 0], [20, 0], [14, 25], [0, 25]]
const sl = buildablePolygon(info(slant))
t('slanted plot keeps its slanted side (area equals the plot)', !!sl && near(polyArea(sl), polyArea(slant)) && sl.length === 4)
const sl2 = buildablePolygon(info(slant, [0, 0, 0, 2]))
t('setback on the slanted-plot back edge only', !!sl2 && sl2.length === 4 && polyArea(sl2) < polyArea(slant) - 30 && polyArea(sl2) > polyArea(slant) - 70, sl2 && polyArea(sl2))
const slx = buildablePolygon(info(slant, [0, 2, 0, 0]))
t('setback on the slanted edge itself is measured square to that edge', !!slx && polyArea(slx) < polyArea(slant) - 40, slx && polyArea(slx))
const L: Pt[] = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]]
const lp = buildablePolygon(info(L, [1, 1, 1, 1, 1, 1]))
t('concave L plot works', !!lp && lp.length >= 6 && polyArea(lp) < polyArea(L) && polyArea(lp) > 150, lp && polyArea(lp))
t('a setback that eats the plot gives null', buildablePolygon(info(rect, [6, 0, 6, 0])) === null)
t('garbage values are treated as 0', !!buildablePolygon(info(rect, [Number.NaN, -3, 0, 0])) && near(polyArea(buildablePolygon(info(rect, [Number.NaN, -3, 0, 0])) as Pt[]), 200))
t('fewer than 3 corners gives null', buildablePolygon(info([[0, 0], [1, 1]])) === null)
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
process.exit(fails ? 1 : 0)

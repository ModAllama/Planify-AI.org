// Self-test for geometry-check.ts. No test framework: run it with `bun run apps/editor/lib/geometry-check.selftest.ts`.
// Prints one line per case and exits with code 1 when any case fails.
import { area, checkGeometry, clipConvex, type GRoom, geometryReport, inscribedWidth, intersectionArea, minInteriorAngle, type Pt, repairGeometry } from './geometry-check'

declare const process: { exit: (code: number) => void }

let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rect = (x: number, z: number, w: number, d: number): Pt[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]]
const room = (id: string, polygon: Pt[]): GRoom => ({ id, polygon })
const codes = (rooms: GRoom[], o = {}) => checkGeometry(rooms, o).errors.map((e) => e.code).sort().join(',')
const near = (a: number, b: number, t = 0.02) => Math.abs(a - b) <= t

// 1. clean plans
check('two rooms sharing a wall are ok', codes([room('a', rect(0, 0, 4, 4)), room('b', rect(4, 0, 3, 4))]) === '')
check('clockwise polygon is ok', codes([room('a', [...rect(0, 0, 4, 4)].reverse()), room('b', rect(4, 0, 3, 4))]) === '')
check('rooms that only touch at a corner are ok', codes([room('a', rect(0, 0, 4, 4)), room('b', rect(4, 4, 3, 3))]) === '')

// 2. overlap
{
  const r = checkGeometry([room('a', rect(0, 0, 4, 4)), room('b', rect(3, 0, 4, 4))])
  const e = r.errors.find((x) => x.code === 'overlap')
  check('overlap found with area 4', !!e && near(e.amount ?? 0, 4), JSON.stringify(e?.fix))
  check('overlap fix says shrink b by 1 on min-x', !!e && e.fix?.kind === 'shrink' && e.fix.room === 'b' && e.fix.side === 'min-x' && near(e.fix.by, 1))
}

// 3. sizes
check('corridor 0.2 m wide is too_narrow', codes([room('c', rect(0, 0, 6, 0.2))]) === 'too_narrow')
check('0.8 m2 room is too_small', codes([room('s', rect(0, 0, 0.8, 1))]) === 'too_small')
check('1.2 x 1.2 closet is ok', codes([room('s', rect(0, 0, 1.2, 1.2))]) === '')
check('bowtie is invalid', codes([room('x', [[0, 0], [4, 4], [4, 0], [0, 4]])]) === 'invalid')
check('two points is invalid', codes([room('x', [[0, 0], [1, 1]])]) === 'invalid')

// 4. gaps and misaligned walls
{
  const gap = [room('a', rect(0, 0, 4, 4)), room('b', rect(4.1, 0, 3, 4))]
  check('0.1 m gap found', codes(gap) === 'gap')
  const fixed = repairGeometry(gap)
  check('repair closes 0.1 m gap', fixed.ok, fixed.changes.join('; '))
  const far = [room('a', rect(0, 0, 4, 4)), room('b', rect(4.6, 0, 3, 4))]
  check('0.6 m between rooms is not a gap (that is a hall or a wall space)', codes(far) === '')
  const tiny = [room('a', rect(0, 0, 4, 4)), room('b', rect(3.97, 0, 3, 4))]
  check('0.03 m overlap is reported', codes(tiny).includes('overlap'))
  const f2 = repairGeometry(tiny)
  check('repair snaps 0.03 m overlap', f2.ok, f2.changes.join('; '))
  const corner = [room('a', rect(0, 0, 4, 4)), room('b', [[4.03, 0.02], [7, 0], [7, 4], [4.02, 3.98]])]
  const f3 = repairGeometry(corner)
  check('repair snaps corners 3 cm apart', f3.ok, f3.changes.join('; '))
  const sharedExact = f3.rooms[1]!.polygon.some((p) => f3.rooms[0]!.polygon.some((q) => q[0] === p[0] && q[1] === p[1]))
  check('snapped corners are identical numbers', sharedExact)
  const g = repairGeometry([room('a', rect(0, 0, 4.003, 4)), room('b', rect(4.003, 0, 3, 4))], { grid: 0.01 })
  check('grid rounding keeps shared corners identical', g.ok)
}
check('repair leaves real overlap for the model', !repairGeometry([room('a', rect(0, 0, 4, 4)), room('b', rect(3, 0, 4, 4))]).ok)

// 5. other shapes
const L: Pt[] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 22], [0, 22]]
check('L polygon area 320', near(area(L), 320))
check('L inscribed width is at least the arm (10 m) and under 12', inscribedWidth(L) >= 9.99 && inscribedWidth(L) < 12, inscribedWidth(L).toFixed(2))
check('rect inscribed width is the short side', near(inscribedWidth(rect(0, 0, 6, 2.5)), 2.5, 0.02))
check('L min angle 90', near(minInteriorAngle(L), 90, 0.01))
check('L room + rect filling the notch: ok', codes([room('l', L), room('n', rect(10, 10, 10, 12))]) === '')
check('rect inside L overlaps by its own area', near(intersectionArea(L, rect(0, 0, 10, 22)), 220))
check('rect in the notch of L: no overlap', near(intersectionArea(L, rect(11, 11, 8, 8)), 0))
check('trapezoid and triangle shapes are accepted', codes([room('t', [[0, 0], [8, 0], [6, 5], [2, 5]]), room('g', [[8, 0], [12, 0], [8, 5]])]) === '')
check('thin wedge is too_narrow', codes([room('w', [[0, 0], [10, 0], [10, 0.5]])]) === 'too_narrow')
check('sharp_angle when minAngleDeg set', codes([room('w', [[0, 0], [10, 0], [10, 3]])], { minAngleDeg: 45 }).includes('sharp_angle'))

// 6. site
{
  const site = rect(0, 0, 10, 10)
  check('room inside site ok', codes([room('a', rect(1, 1, 4, 4))], { site }) === '')
  check('room sticking out of site', codes([room('a', rect(8, 8, 4, 4))], { site }) === 'outside_site')
  const diamond: Pt[] = [[0, -14], [14, 0], [0, 14], [-14, 0]]
  check('square inside diamond ok', codes([room('a', rect(-5, -5, 10, 10))], { site: diamond }) === '')
  check('square corner outside diamond', codes([room('a', rect(-9, -9, 10, 10))], { site: diamond }) === 'outside_site')
}

// 7. floors: rooms on different floors may stack
check('rooms on different floors may overlap', checkGeometry([{ id: 'a', polygon: rect(0, 0, 4, 4), floor: 0 }, { id: 'b', polygon: rect(0, 0, 4, 4), floor: 1 }]).ok)

// 8. plot fixtures: cut each convex plot into 4 vertical bands, they must tile it with no overlap, no gap, same total area
const rot = (pts: Pt[], deg: number): Pt[] => pts.map((p) => [p[0] * Math.cos((deg * Math.PI) / 180) - p[1] * Math.sin((deg * Math.PI) / 180), p[0] * Math.sin((deg * Math.PI) / 180) + p[1] * Math.cos((deg * Math.PI) / 180)])
const PLOTS: Record<string, Pt[]> = {
  rect15x20: rect(0, 0, 15, 20),
  rect10x30: rect(0, 0, 10, 30),
  narrow8x25: rect(0, 0, 8, 25),
  diamond: [[0, -14], [14, 0], [0, 14], [-14, 0]],
  trapezoid: [[0, 0], [24, 0], [20, 22], [4, 22]],
  skewed: [[0, 0], [20, 0], [26, 22], [6, 22]],
  rect16x24at30deg: rot(rect(0, 0, 16, 24), 30),
}
for (const [name, plot] of Object.entries(PLOTS)) {
  const xs = plot.map((p) => p[0])
  const lo = Math.min(...xs)
  const hi = Math.max(...xs)
  const step = (hi - lo) / 4
  const bands: GRoom[] = []
  for (let i = 0; i < 4; i++) {
    const x0 = lo + step * i
    const x1 = lo + step * (i + 1)
    const clip: Pt[] = [[x0, -1e3], [x1, -1e3], [x1, 1e3], [x0, 1e3]]
    const poly = clipConvex(plot.slice().sort(() => 0) as Pt[], clip)
    const ccwPlot = area(plot) > 0 ? poly : poly
    if (ccwPlot.length >= 3) bands.push(room('b' + i, ccwPlot))
  }
  const total = bands.reduce((s, b) => s + area(b.polygon), 0)
  const res = checkGeometry(bands, { site: plot, minWidth: 0.3 })
  const noOverlapGap = res.errors.filter((e) => e.code === 'overlap' || e.code === 'gap' || e.code === 'misaligned' || e.code === 'outside_site')
  check(`${name}: 4 bands tile the plot`, near(total, area(plot), 0.05) && noOverlapGap.length === 0, `area ${total.toFixed(1)}/${area(plot).toFixed(1)} ${noOverlapGap.map((e) => e.code).join(',')}`)
}

console.log(geometryReport(checkGeometry([room('a', rect(0, 0, 4, 4)), room('b', rect(3, 0, 4, 4))])))
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

// Self-test for the harness scorer (agent-dev-71). Run: bun run apps/editor/lib/harness/score.selftest.ts
import { scorePlan, sharedLength } from './score'
import type { GRoom, Pt } from '../geometry-check'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rc = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
const room = (id: string, kind: string, b: [number, number, number, number]): GRoom => ({ id, kind, polygon: rc(...b) })
const site = { buildable: rc(0, 0, 12, 12), frontEdge: 0 }
check('shared wall length of two touching rectangles', Math.abs(sharedLength(rc(0, 0, 4, 4), rc(4, 1, 8, 6)) - 3) < 1e-6)
const good: GRoom[] = [
  room('hall', 'hall', [0, 0, 12, 2]),
  room('majlis', 'majlis', [0, 2, 4, 6]),
  room('dining', 'dining', [4, 2, 8, 6]),
  room('kitchen', 'kitchen', [8, 2, 12, 6]),
  room('hall2', 'hall', [0, 6, 12, 8]),
  room('bed', 'bedroom', [0, 8, 6, 12]),
  room('bath', 'bathroom', [6, 8, 8, 10]),
  room('wc', 'guest_toilet', [8, 8, 10, 10]),
  room('stairs', 'stairs', [10, 8, 12, 12]),
  room('store', 'store', [6, 10, 10, 12]),
]
const g = scorePlan(good, site)
check('a packed, connected plan scores high', g.score >= 80 && g.metrics.coverage > 0.99 && g.metrics.unreachable === 0, JSON.stringify(g.metrics))
const holes = scorePlan(good.slice(0, 3), site)
check('a plan with holes scores lower and shows the gap', holes.score < g.score - 10 && holes.metrics.gapArea > 50)
const overlap = scorePlan([...good, room('x', 'living', [0, 0, 12, 12])], site)
check('an overlapping room costs points', overlap.metrics.overlapArea > 100 && overlap.score < g.score)
check('an empty plan scores low', scorePlan([], site).score < 30)
check('bedroom next to the majlis is reported', scorePlan([room('m', 'majlis', [0, 0, 6, 6]), room('b', 'bedroom', [6, 0, 12, 6])], site).notes.some((n) => /bedroom touches majlis/.test(n)))
// A real bad case (the Dec 3 screenshot "after patch 69": a 161.5 m2 bathroom, big gaps, rooms in the wrong zones) must score low.
{
  const site = { buildable: [[0, 0], [20, 0], [20, 25], [0, 25]] as Pt[], frontEdge: 0 }
  const bad: GRoom[] = [
    room('bath', 'bathroom', [0, 0, 20, 8]),
    room('maid', 'maid_room', [0, 8, 4, 12]),
    room('hall', 'hall', [6, 8, 8, 16]),
    room('majlis', 'majlis', [0, 16, 9, 22]),
    room('driver', 'driver_room', [12, 16, 16, 22]),
  ]
  const s = scorePlan(bad, site)
  check('screenshot bad case scores low and shows the gap', s.score < 65 && s.metrics.gapArea > 50, JSON.stringify(s.metrics))
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

// Self-test for design-layout.ts (agent-dev-67). Run: bun run apps/editor/lib/design-layout.selftest.ts
import { briefFromIntake } from './design-loop-core'
import { layoutReport } from './design-layout'
import type { GRoom, Pt } from './geometry-check'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
const rc = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
const room = (id: string, kind: string, b: [number, number, number, number]): GRoom => ({ id, kind, polygon: rc(...b) })
const site = rc(0, 0, 12, 12)
// agent-dev-88: every room under its usual area cap (SIZE_RANGE) so the fixture stays sane under the size rule
const ok: GRoom[] = [room('liv', 'living', [0, 0, 6, 8]), room('kit', 'kitchen', [6, 0, 9, 8]), room('bath', 'bathroom', [0, 8, 2, 10]), room('bed', 'bedroom', [2, 8, 9, 12]), room('hall', 'hall', [0, 10, 2, 12])]
check('a sane plan passes', layoutReport(ok, site) === null, String(layoutReport(ok, site)))
const thin = [room('liv', 'living', [0, 0, 12, 1.5]), room('bed', 'bedroom', [0, 1.5, 12, 12])]
check('a thin living room is named', /liv .*1\.50 m/.test(layoutReport(thin, site) ?? ''))
const strip = [room('liv', 'living', [0, 0, 12, 2.2]), room('bed', 'bedroom', [0, 2.2, 12, 12])]
check('a long strip is named', /liv .*long strip/.test(layoutReport(strip, site) ?? ''))
const inner = [room('a', 'bedroom', [0, 0, 7, 4]), room('mid', 'living', [3, 4, 9, 8]), room('b', 'bedroom', [5, 8, 12, 12]), room('c', 'kitchen', [0, 4, 3, 8]), room('d', 'kitchen', [9, 4, 12, 8])]
const ri = layoutReport(inner, site) ?? ''
check('a room with no outer wall is named, outer rooms are not', /mid .*no outer wall/.test(ri) && !/ a /.test(ri))
check('stairs and hall may be inner or thin', layoutReport([room('s', 'stairs', [4, 4, 5, 9]), room('h', 'hall', [5, 4, 6, 5])], site) === null)
check('a small thin bathroom is fine at 1.3 m, not at 1.0', layoutReport([room('b', 'bathroom', [0, 0, 1.3, 3])], site) === null && !!layoutReport([room('b', 'bathroom', [0, 0, 1, 3])], site))
check('an angled plot skips the outer wall test', layoutReport([room('mid', 'living', [3, 3, 9, 9])], [[0, 0], [12, 0], [12, 12], [6, 14], [0, 12]]) === null)
check('a villa brief gets one hall, an apartment does not', briefFromIntake({ type: 'villa' }).rooms.filter((x) => x === 'hall').length === 1 && !briefFromIntake({ type: 'apartment' }).rooms.includes('hall'))
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

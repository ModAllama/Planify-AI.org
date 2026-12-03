// Self-test for reference plans. Run: bun run apps/editor/lib/design-references.selftest.ts
import { LEVEL_TOOLS, TOOL_SPECS } from './design-tools'
import { listReferences, loadReference } from './design-references'
import { REFERENCES } from './references'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}
check('two references', REFERENCES.length === 2)
check('list matches data', listReferences().length === REFERENCES.length)
check('unknown id gives null', loadReference('nope') === null)
for (const r of REFERENCES) {
  check(`${r.id}: schema`, r.schema === 'planify-reference/1')
  check(`${r.id}: permission is recorded as the user's statement`, /stated/.test(r.source.permission))
  for (const f of r.floors) for (const x of f.rooms) {
    const [a, b, c, d] = x.rect
    check(`${r.id}/${f.id}/${x.id}: rect ok`, c > a && d > b && c <= r.plot.width + 0.01 && d <= r.plot.depth + 0.01 && x.name_ar.length > 0 && !/[0-9]/.test(x.name_ar))
  }
  for (const f of r.floors) {
    const rs = f.rooms
    let ov = 0
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const A = rs[i]!.rect, B = rs[j]!.rect
      if (Math.min(A[2], B[2]) - Math.max(A[0], B[0]) > 0.1 && Math.min(A[3], B[3]) - Math.max(A[1], B[1]) > 0.1) ov++
    }
    check(`${r.id}/${f.id}: no overlapping rooms`, ov === 0)
  }
}
const g = loadReference(REFERENCES[0]!.id, 'F')
check('floor filter', !!g && g.floors.length === 1 && g.floors[0]!.id === 'F')
check('tools exist and sit in zones level', !!TOOL_SPECS.list_references && !!TOOL_SPECS.load_reference && LEVEL_TOOLS.zones.includes('load_reference'))
check('no curly quotes or ASCII apostrophe in Arabic', !JSON.stringify(REFERENCES).match(/[\u0600-\u06FF]'|'[\u0600-\u06FF]/))
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

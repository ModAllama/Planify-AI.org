// Self-test for model-error-text.ts. Run: bun run apps/editor/lib/model-error-text.selftest.ts
import { whyModelFailed } from './model-error-text'

declare const process: { exit: (code: number) => void }
let failed = 0
const check = (name: string, ok: boolean) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
}
check('nothing known gives null', whyModelFailed([], true) === null && whyModelFailed(undefined, false) === null)
check('last failed attempt decides', whyModelFailed([{ reason: 'rate_limited' }, { reason: 'auth' }], false)?.includes('key') === true)
check('rate limit in Arabic', whyModelFailed([{ reason: 'rate_limited' }], true)?.includes('مشغولة') === true)
check('invalid plan is explained', whyModelFailed([{ reason: 'invalid_plan' }], false)?.includes('could not use') === true)
check('ok attempts are ignored', whyModelFailed([{ reason: 'rate_limited' }, { reason: 'ok' }], false)?.includes('busy') === true)
check('unknown reason gives null', whyModelFailed([{ reason: 'other' }], true) === null)
check('no raw codes or ASCII apostrophes in Arabic text', !/\d{3}/.test(whyModelFailed([{ reason: 'bad_model' }], true) ?? '') && !/[\u0600-\u06FF]'/.test(whyModelFailed([{ reason: 'bad_model' }], true) ?? ''))
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)

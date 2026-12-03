// Self-test for design-questions.ts (the question channel). Run: bun run apps/editor/lib/design-questions.selftest.ts
import { agentLoopEnabled, answerPending, askUser, cancelAll, getAnswered, getPending, isArabicText, onStartRequested, requestStart, resetQuestions, SKIPPED, startButtonEnabled, subscribe } from './design-questions'

declare const process: { exit: (code: number) => void; env: Record<string, string | undefined> }
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
}

async function main() {
  let notes = 0
  const off = subscribe(() => notes++)
  check('nothing pending at start', getPending() === null)

  const p1 = askUser({ type: 'mcq', body: 'Open kitchen?', options: ['open', 'closed'] })
  check('question becomes pending and listeners are told', getPending()?.q.body === 'Open kitchen?' && notes === 1)
  const p2 = askUser({ type: 'yesno', body: 'هل تريد مدخلا منفصلا للضيوف؟' })
  check('second question waits behind the first', getPending()?.q.body === 'Open kitchen?')
  check('answering resolves the waiting promise', answerPending('closed') && (await p1) === 'closed')
  check('the next question shows after the first is answered', getPending()?.q.type === 'yesno')
  check('yes/no answer is returned as given', answerPending('yes') && (await p2) === 'yes')
  check('answers are kept in order', getAnswered().map((a) => a.answer).join(',') === 'closed,yes')
  check('answering with nothing pending returns false', answerPending('x') === false)

  const p3 = askUser({ type: 'text', body: 'Anything special?' })
  answerPending('', true)
  check('skip gives the agent a clear instruction to decide itself', (await p3) === SKIPPED && getAnswered()[2]?.skipped === true)

  const p4 = askUser({ type: 'text', body: 'a' })
  const p5 = askUser({ type: 'text', body: 'b' })
  cancelAll()
  check('cancelAll releases every waiting question', (await p4) === SKIPPED && (await p5) === SKIPPED && getPending() === null && getAnswered().length === 0)

  let started = 0
  const stop = onStartRequested(() => started++)
  requestStart()
  stop()
  requestStart()
  check('start request reaches listeners until they unsubscribe', started === 1)

  check('arabic text detected', isArabicText('هل تريد مجلسين؟') && !isArabicText('Open kitchen?') && !isArabicText('12'))
  check('flags: start button on by default, agent loop off by default', startButtonEnabled() && !agentLoopEnabled())
  process.env.NEXT_PUBLIC_PLANIFY_START_BUTTON = '0'
  process.env.NEXT_PUBLIC_PLANIFY_AGENT_LOOP = '1'
  check('flags can be flipped', !startButtonEnabled() && agentLoopEnabled())
  off()
  resetQuestions()
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
  process.exit(failed ? 1 : 0)
}
main()

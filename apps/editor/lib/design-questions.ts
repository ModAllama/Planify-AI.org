// The question channel between the design agent and the chat (agent-dev-59).
// The agent calls askUser(question) and waits; the chat shows the pending question as buttons or a text box and
// calls answerPending(text). No React in here, so it can be tested in plain node.
// Flags (set in .env.local, reversible):
//   NEXT_PUBLIC_PLANIFY_START_BUTTON=0  hides the centred "Start design" button (the old welcome card returns)
//   NEXT_PUBLIC_PLANIFY_AGENT_LOOP=1    the Start button starts the new tool-driven agent (patch 61). Off by default.
import type { Question } from './design-tools'

export const startButtonEnabled = (): boolean => process.env.NEXT_PUBLIC_PLANIFY_START_BUTTON !== '0'
export const agentLoopEnabled = (): boolean => process.env.NEXT_PUBLIC_PLANIFY_AGENT_LOOP === '1'

export type Pending = { id: number; q: Question; resolve: (answer: string) => void }
export type Answered = { q: Question; answer: string; skipped: boolean }

/** what the agent receives when the user skips a question */
export const SKIPPED = '(the user skipped this question: decide yourself)'

let nextId = 1
let queue: Pending[] = []
let answered: Answered[] = []
let snapshot: Pending | null = null
const listeners = new Set<() => void>()
const startListeners = new Set<() => void>()
const emit = () => {
  snapshot = queue[0] ?? null
  for (const l of [...listeners]) l()
}

export function askUser(q: Question): Promise<string> {
  return new Promise<string>((resolve) => {
    queue.push({ id: nextId++, q, resolve })
    emit()
  })
}
export const getPending = (): Pending | null => snapshot
export const getAnswered = (): Answered[] => answered
export const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** the user answered the question on screen. Returns false when no question is waiting. */
export function answerPending(text: string, skipped = false): boolean {
  const p = queue.shift()
  if (!p) return false
  const clean = text.trim()
  answered.push({ q: p.q, answer: clean, skipped })
  p.resolve(skipped ? SKIPPED : clean)
  emit()
  return true
}
/** a new design or a closed chat: every waiting question is released as skipped */
export function cancelAll(): void {
  const waiting = queue
  queue = []
  answered = []
  for (const p of waiting) p.resolve(SKIPPED)
  emit()
}

export const onStartRequested = (fn: () => void): (() => void) => {
  startListeners.add(fn)
  return () => {
    startListeners.delete(fn)
  }
}
export const requestStart = (): void => {
  for (const l of [...startListeners]) l()
}

export const isArabicText = (s: string): boolean => {
  const ar = (s.match(/[\u0600-\u06FF]/g) ?? []).length
  const la = (s.match(/[A-Za-z]/g) ?? []).length
  return ar > la
}
/** answers the buttons can give for yes/no questions: always these two words, whatever the language shown */
export const YES = 'yes'
export const NO = 'no'
export const resetQuestions = (): void => {
  cancelAll()
  nextId = 1
}

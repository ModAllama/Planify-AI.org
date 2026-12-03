// Agent development 49: the fixed questions are asked by code, not by the model. The answers become
// one sentence of facts that the design run reads with its own fact reader (no extra model request).
// Turn it off with NEXT_PUBLIC_PLANIFY_INTAKE=0 in .env.local.

export type IntakeOption = { v: string; ar: string; en: string }
export type IntakeQuestion = { id: string; ar: string; en: string; options: IntakeOption[]; def: string }
export type IntakeAnswers = Record<string, string>

const yes = { v: 'yes', ar: '\u0646\u0639\u0645', en: 'Yes' }
const no = { v: 'no', ar: '\u0644\u0627', en: 'No' }
const nums = (list: number[]): IntakeOption[] => list.map((n) => ({ v: String(n), ar: String(n), en: String(n) }))

export const INTAKE_QUESTIONS: IntakeQuestion[] = [
  {
    id: 'type',
    ar: '\u0646\u0648\u0639 \u0627\u0644\u0645\u0628\u0646\u0649',
    en: 'Building type',
    def: 'villa',
    options: [
      { v: 'villa', ar: '\u0641\u064a\u0644\u0627', en: 'Villa' },
      { v: 'apartment', ar: '\u0634\u0642\u0629', en: 'Apartment' },
      { v: 'twin', ar: '\u0645\u062a\u0645\u0627\u062b\u0644', en: 'Twin villas (mirrored)' },
    ],
  },
  { id: 'code', ar: '\u062a\u0637\u0628\u064a\u0642 \u0627\u0644\u0643\u0648\u062f \u0627\u0644\u0633\u0639\u0648\u062f\u064a', en: 'Apply the Saudi building code', def: 'yes', options: [yes, no] },
  { id: 'floors', ar: '\u0639\u062f\u062f \u0627\u0644\u0623\u062f\u0648\u0627\u0631', en: 'Floors', def: '1', options: nums([1, 2, 3]) },
  { id: 'bedrooms', ar: '\u063a\u0631\u0641 \u0627\u0644\u0646\u0648\u0645', en: 'Bedrooms', def: '3', options: nums([2, 3, 4, 5]) },
  { id: 'bathrooms', ar: '\u0627\u0644\u062d\u0645\u0627\u0645\u0627\u062a', en: 'Bathrooms', def: '3', options: nums([2, 3, 4, 5]) },
  { id: 'majlis', ar: '\u0645\u062c\u0644\u0633', en: 'Majlis', def: 'yes', options: [yes, no] },
  { id: 'maid', ar: '\u063a\u0631\u0641\u0629 \u062e\u0627\u062f\u0645\u0629', en: 'Maid room', def: 'no', options: [yes, no] },
  { id: 'driver', ar: '\u063a\u0631\u0641\u0629 \u0633\u0627\u0626\u0642', en: 'Driver room', def: 'no', options: [yes, no] },
]

export const intakeEnabled = (): boolean => process.env.NEXT_PUBLIC_PLANIFY_INTAKE !== '0'

export const intakeDefaults = (): IntakeAnswers => Object.fromEntries(INTAKE_QUESTIONS.map((q) => [q.id, q.def]))

/** The answers as one plain English sentence. The design agent's fact reader and the model both understand it. */
export function composeFacts(a: IntakeAnswers): string {
  const get = (id: string) => a[id] ?? INTAKE_QUESTIONS.find((q) => q.id === id)?.def ?? ''
  const feature = (id: string, label: string) => (get(id) === 'yes' ? `With ${label}.` : `No ${label}.`)
  return [
    `${get('type') === 'apartment' ? 'Apartment' : 'Villa'}.`,
    get('code') === 'yes' ? 'Apply the Saudi building code.' : 'Do not apply the Saudi building code.',
    `${get('bedrooms')} bedrooms, ${get('bathrooms')} bathrooms, ${get('floors') === '3' ? '2' : get('floors')} ${get('floors') === '1' ? 'floor' : 'floors'}.`,
    ...(get('floors') === '3' ? ['The user wants 3 floors but the designer handles 2: design 2 floors and say in the notes that a third floor is still to be designed.'] : []),
    feature('majlis', 'majlis'),
    feature('maid', 'maid room'),
    feature('driver', 'driver room'),
  ].join(' ')
}

const KEY = 'planify.intake.v1'
export function loadIntake(): IntakeAnswers {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    const saved = raw ? (JSON.parse(raw) as IntakeAnswers) : {}
    const out = intakeDefaults()
    for (const q of INTAKE_QUESTIONS) if (typeof saved[q.id] === 'string' && q.options.some((o) => o.v === saved[q.id])) out[q.id] = saved[q.id] as string
    return out
  } catch {
    return intakeDefaults()
  }
}
export function saveIntake(a: IntakeAnswers): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(a))
  } catch {
    // Storage can be blocked. The defaults are used next time.
  }
}

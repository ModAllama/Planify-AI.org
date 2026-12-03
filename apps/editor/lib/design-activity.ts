// Activity lines for the design agent (agent-dev-62): what the agent is doing right now, one line per step,
// like a coding agent shows its tool steps. A model request costs a request; a code step does not, and the
// line says which one it is. No React in here (a tiny store), so it can be tested in plain node.

export type StepEvent =
  | { kind: 'model'; level: string; n: number }
  | { kind: 'tool'; name: string; ok: boolean; note?: string }
  | { kind: 'code'; what: 'intake' | 'site' | 'geometry' | 'render' | 'takeover' | 'stop' | 'plan' | 'limits' | 'access' | 'openings' | 'rooms'; ok?: boolean; note?: string }
  | { kind: 'ask'; body: string }
  | { kind: 'done'; requests: number; note?: string }
  | { kind: 'error'; text: string }

export type ActivityLine = {
  id: number
  kind: StepEvent['kind']
  ar: string
  en: string
  /** small technical detail, always English (shown under the line) */
  detail?: string
  ok?: boolean
  /** true while the step is running (a model request waiting for its answer) */
  running?: boolean
  /** true for a step the code did alone (no model request) */
  code?: boolean
}
export type ActivitySnapshot = { lines: ActivityLine[]; requests: number; finished: boolean; version: number }

const LEVEL_AR: Record<string, string> = {
  intake: 'فهم المطلوب',
  zones: 'تقسيم الأرض إلى مناطق',
  rooms: 'توزيع الغرف على المناطق',
  coords: 'رسم الغرف بإحداثيات تقريبية',
  dims: 'تثبيت الأبعاد الدقيقة',
}
const LEVEL_EN: Record<string, string> = {
  intake: 'understanding the brief',
  zones: 'dividing the plot into zones',
  rooms: 'placing the rooms in the zones',
  coords: 'drawing the rooms with approximate coordinates',
  dims: 'fixing the exact dimensions',
}
const TOOL_AR: Record<string, string> = {
  ask_user_question: 'سؤال للمستخدم',
  load_skill: 'تحميل المهارة',
  finish_intake: 'إنهاء المقدمة',
  get_site: 'قراءة الأرض',
  set_zones: 'تقسيم المناطق',
  propose_rooms: 'توزيع الغرف',
  propose_coordinates: 'الإحداثيات التقريبية',
  check_geometry: 'فحص الهندسة',
  submit_dimensions: 'الأبعاد الدقيقة',
  render_plan: 'رسم المخطط',
  go_back: 'الرجوع خطوة',
  reply: 'رد الموديل',
}
const TOOL_EN: Record<string, string> = {
  ask_user_question: 'question to the user',
  load_skill: 'loading the skill',
  finish_intake: 'finishing the intake',
  get_site: 'reading the plot',
  set_zones: 'zones',
  propose_rooms: 'rooms',
  propose_coordinates: 'approximate coordinates',
  check_geometry: 'geometry check',
  submit_dimensions: 'exact dimensions',
  render_plan: 'drawing the plan',
  go_back: 'stepping back',
  reply: 'the model reply',
}

const short = (s: string | undefined, n = 160) => (s ? (s.length > n ? `${s.slice(0, n)}...` : s) : undefined)

/** the line for one event, in both languages. The chat shows the one that matches its language. */
export function describeStep(e: StepEvent): Omit<ActivityLine, 'id'> {
  switch (e.kind) {
    case 'model':
      return {
        kind: 'model',
        ar: `طلب ${e.n} للموديل: ${LEVEL_AR[e.level] ?? e.level}`,
        en: `Request ${e.n} to the model: ${LEVEL_EN[e.level] ?? e.level}`,
        running: true,
      }
    case 'tool': {
      const ar = TOOL_AR[e.name] ?? e.name
      const en = TOOL_EN[e.name] ?? e.name
      return e.ok
        ? { kind: 'tool', ar: `تم: ${ar}`, en: `Done: ${en}`, ok: true, detail: short(e.note) }
        : { kind: 'tool', ar: `مرفوض: ${ar}، الموديل هيصلحه`, en: `Rejected: ${en}, the model will fix it`, ok: false, detail: short(e.note) }
    }
    case 'code': {
      const base = { kind: 'code' as const, code: true, ok: e.ok, detail: short(e.note) }
      switch (e.what) {
        case 'intake':
          return { ...base, ar: 'قراءة المطلوب من الأسئلة بالكود', en: 'Brief read from your answers by code' }
        case 'site':
          return { ...base, ar: 'قراءة الأرض بالكود', en: 'Plot read by code' }
        case 'geometry':
          return e.ok === false
            ? { ...base, ar: 'فحص الهندسة بالكود: فيه مشاكل، النتايج راجعة للموديل', en: 'Geometry check by code: problems found, sent back to the model' }
            : { ...base, ar: 'فحص الهندسة بالكود: سليم', en: 'Geometry check by code: clean' }
        case 'render':
          return e.ok === false
            ? { ...base, ar: 'رسم المخطط على الأرض: فشل', en: 'Drawing the plan on the plot: failed' }
            : { ...base, ar: 'رسم المخطط على الأرض', en: 'Drawing the plan on the plot' }
        case 'takeover':
          return { ...base, ar: 'الكود أكمل المرحلة بنفسه', en: 'Code finished this stage itself' }
        case 'stop':
          return { ...base, ar: 'تم الإيقاف', en: 'Stopped' }
        case 'plan':
          return e.ok === false
            ? { ...base, ar: 'فحص نموذج المخطط بالكود: فيه خلل', en: 'Plan model check by code: a problem' }
            : { ...base, ar: 'فحص نموذج المخطط بالكود: سليم', en: 'Plan model check by code: clean' }
        case 'access':
          return e.ok === false
            ? { ...base, ar: 'فحص الوصول بالكود: فيه غرف بدون مدخل، النتايج راجعة للموديل', en: 'Access check by code: rooms with no way in, sent back to the model' }
            : { ...base, ar: 'فحص الوصول بالكود: كل الغرف ليها مدخل', en: 'Access check by code: every room can be reached' }
        case 'rooms':
          return { ...base, ar: 'الكود أضاف غرف ناقصة من قايمة الطلب', en: 'Code added rooms the model left out' }
        case 'openings':
          return { ...base, ar: 'الأبواب والشبابيك والسلم بالكود', en: 'Doors, windows and stairs by code' }
        case 'limits':
          return e.ok === false
            ? { ...base, ar: 'فحص الحدود بالكود: فيه تحذير', en: 'Limits check by code: a warning' }
            : { ...base, ar: 'فحص الحدود بالكود: سليم', en: 'Limits check by code: clean' }
      }
      break
    }
    case 'ask':
      return { kind: 'ask', ar: `سؤال ليك: ${short(e.body, 90)}`, en: `Question for you: ${short(e.body, 90)}` }
    case 'done':
      return { kind: 'done', ar: `تم التصميم في ${e.requests} طلب`, en: `Design finished in ${e.requests} request${e.requests === 1 ? '' : 's'}`, ok: true, detail: short(e.note) }
    case 'error':
      return { kind: 'error', ar: 'توقف التصميم', en: 'The design stopped', ok: false, detail: short(e.text) }
  }
  return { kind: 'error', ar: '', en: '' }
}

let lines: ActivityLine[] = []
let requests = 0
let finished = false
let nextId = 1
let version = 0
let snap: ActivitySnapshot = { lines, requests, finished, version }
const listeners = new Set<() => void>()
const emit = () => {
  version++
  snap = { lines, requests, finished, version }
  for (const l of [...listeners]) l()
}

/** the line that was waiting for an answer is complete now */
const settle = () => {
  if (lines.some((l) => l.running)) lines = lines.map((l) => (l.running ? { ...l, running: false } : l))
}

export function pushStep(e: StepEvent): void {
  settle()
  if (e.kind === 'model') requests = Math.max(requests, e.n)
  if (e.kind === 'done' || e.kind === 'error') finished = true
  lines = [...lines, { id: nextId++, ...describeStep(e) }]
  emit()
}
export const getActivity = (): ActivitySnapshot => snap
export const subscribeActivity = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function resetActivity(): void {
  lines = []
  requests = 0
  finished = false
  emit()
}

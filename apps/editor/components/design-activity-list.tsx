'use client'

import { useState, useSyncExternalStore } from 'react'
import { type FloorSection, getActivity, subscribeActivity } from '../lib/design-activity'

/** agent-dev-78: only the last VISIBLE steps show while it runs; older ones collapse behind a toggle. NEXT_PUBLIC_PLANIFY_UI=0 shows all, as before. */
const UI_NEW = process.env.NEXT_PUBLIC_PLANIFY_UI !== '0'
const VISIBLE = process.env.NEXT_PUBLIC_PLANIFY_UI === '0' ? Number.POSITIVE_INFINITY : 5

/** agent-dev-98: one floor's steps window. A rejected step is Sanad still working: no red, its detail lives in the console. */
function FloorSteps({ ar, sec, named, last, onStop, running }: { ar: boolean; sec: FloorSection; named: boolean; last: boolean; onStop?: () => void; running: boolean }) {
  // null = follow the default: steps show while the floor runs and collapse when it finishes; the toggle overrides
  const [open, setOpen] = useState<boolean | null>(null)
  const [older, setOlder] = useState(false)
  const failed = sec.lines[sec.lines.length - 1]?.kind === 'error'
  const done = sec.finished && !failed
  const collapsed = open === null ? done : !open
  const title = failed
    ? named
      ? ar
        ? `${sec.ar}: توقف بعد ${sec.requests} طلب`
        : `${sec.en}: stopped after ${sec.requests} request${sec.requests === 1 ? '' : 's'}`
      : ar
        ? `توقف التصميم بعد ${sec.requests} طلب`
        : `Stopped after ${sec.requests} request${sec.requests === 1 ? '' : 's'}`
    : done
      ? named
        ? ar
          ? `${sec.ar}: تم في ${sec.requests} طلب`
          : `${sec.en}: done in ${sec.requests} request${sec.requests === 1 ? '' : 's'}`
        : ar
          ? `تم التصميم في ${sec.requests} طلب`
          : `Designed in ${sec.requests} request${sec.requests === 1 ? '' : 's'}`
      : named
        ? ar
          ? `${sec.ar}: سند يصمم الآن، الخطوة ${sec.requests}`
          : `${sec.en}: Sanad is designing, step ${sec.requests}`
        : ar
          ? `سند يصمم الآن، الخطوة ${sec.requests}`
          : `Sanad is designing, step ${sec.requests}`
  return (
    <div dir={ar ? 'rtl' : 'ltr'} className={`mx-2 my-2 rounded-xl border border-white/10 bg-white/5 p-2 text-xs ${UI_NEW ? (ar ? 'border-r-2 border-r-[#29A9E1]' : 'border-l-2 border-l-[#29A9E1]') : ''}`} data-testid="activity-list">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        {done || failed ? (
          <button type="button" className="underline" onClick={() => setOpen(collapsed)}>
            {collapsed ? (ar ? 'عرض الخطوات' : 'Show steps') : ar ? 'إخفاء الخطوات' : 'Hide steps'}
          </button>
        ) : last && running && onStop ? (
          <button type="button" className="rounded border border-white/20 px-2 py-0.5" onClick={onStop}>
            {ar ? 'إيقاف' : 'Stop'}
          </button>
        ) : null}
      </div>
      {collapsed ? null : (
        <ul className="space-y-0.5">
          {sec.lines.length > VISIBLE ? (
            <li>
              <button type="button" className="text-muted-foreground underline" onClick={() => setOlder((v) => !v)}>
                {older ? (ar ? 'إخفاء الخطوات الأقدم' : 'Hide earlier steps') : ar ? `${sec.lines.length - VISIBLE} خطوات أقدم` : `${sec.lines.length - VISIBLE} earlier steps`}
              </button>
            </li>
          ) : null}
          {(older ? sec.lines : sec.lines.slice(-VISIBLE)).map((l) => (
            <li key={l.id}>
              <span aria-hidden="true">{l.running ? '… ' : l.kind === 'error' ? '! ' : l.code ? '· ' : '› '}</span>
              {ar ? l.ar : l.en}
              {l.detail ? <div className="opacity-60" dir="ltr">{l.detail}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** One window per floor of the design agent (agent-dev-98); a one-floor design keeps the single list it always had. */
export function ActivityList({ ar, onStop, running }: { ar: boolean; onStop?: () => void; running: boolean }) {
  const snap = useSyncExternalStore(subscribeActivity, getActivity, getActivity)
  if (snap.lines.length === 0) return null
  const multi = snap.sections.length > 1
  return (
    <>
      {snap.sections.map((sec, i) => (
        <FloorSteps key={sec.id} ar={ar} sec={sec} named={multi} last={i === snap.sections.length - 1} onStop={onStop} running={running} />
      ))}
    </>
  )
}

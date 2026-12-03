'use client'

import { useState, useSyncExternalStore } from 'react'
import { getActivity, subscribeActivity } from '../lib/design-activity'

/** One line per step of the design agent, like a coding agent shows its steps. Counts requests, no limit shown. */
export function ActivityList({ ar, onStop, running }: { ar: boolean; onStop?: () => void; running: boolean }) {
  const snap = useSyncExternalStore(subscribeActivity, getActivity, getActivity)
  const [open, setOpen] = useState(false)
  if (snap.lines.length === 0) return null
  const failed = snap.lines[snap.lines.length - 1]?.kind === 'error'
  const done = snap.finished && !failed
  const collapsed = done && !open
  return (
    <div dir={ar ? 'rtl' : 'ltr'} className="mx-2 my-2 rounded-xl border border-white/10 bg-white/5 p-2 text-xs" data-testid="activity-list">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-medium">
          {failed ? (ar ? `توقف التصميم بعد ${snap.requests} طلب` : `Stopped after ${snap.requests} request${snap.requests === 1 ? '' : 's'}`) : done ? (ar ? `تم التصميم في ${snap.requests} طلب` : `Designed in ${snap.requests} request${snap.requests === 1 ? '' : 's'}`) : ar ? `الطلبات المستخدمة: ${snap.requests}` : `Requests used: ${snap.requests}`}
        </span>
        {done ? (
          <button type="button" className="underline" onClick={() => setOpen((v) => !v)}>
            {open ? (ar ? 'إخفاء الخطوات' : 'Hide steps') : ar ? 'عرض الخطوات' : 'Show steps'}
          </button>
        ) : running && onStop ? (
          <button type="button" className="rounded border border-white/20 px-2 py-0.5" onClick={onStop}>
            {ar ? 'إيقاف' : 'Stop'}
          </button>
        ) : null}
      </div>
      {collapsed ? null : (
        <ul className="space-y-0.5">
          {snap.lines.map((l) => (
            <li key={l.id} className={l.ok === false ? 'text-red-300' : ''}>
              <span aria-hidden="true">{l.running ? '… ' : l.ok === false ? '! ' : l.code ? '· ' : '› '}</span>
              {ar ? l.ar : l.en}
              {l.detail ? <div className="opacity-60" dir="ltr">{l.detail}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

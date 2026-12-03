'use client'

import { useLocale } from '@pascal-app/core'
import { useEffect, useState } from 'react'
import { uiFlag } from './../../../lib/ui-flags'

/** Side menu entry "Uploaded files". It asks the uploads panel (apps/editor) to open. Flag: uploads. */
export const UPLOADS_TOGGLE_EVENT = 'sanad-uploads-toggle'

export function UploadsMenuEntry() {
  const ar = useLocale().startsWith('ar')
  const [shown, setShown] = useState(false)
  useEffect(() => {
    setShown(uiFlag('uploads') && /\/project\//.test(window.location.pathname))
  }, [])
  if (!shown) return null
  const label = ar ? 'ملفاتي' : 'Files'
  return (
    <div className="flex flex-col gap-0.5">
      <button
        aria-label={label}
        className="flex h-9 w-full shrink-0 items-center gap-2 rounded-xl px-1.5 text-muted-foreground transition-colors duration-200 hover:bg-sidebar-accent/50 hover:text-foreground"
        data-uploads-trigger
        onClick={() => window.dispatchEvent(new CustomEvent(UPLOADS_TOGGLE_EVENT))}
        type="button"
      >
        <span className="flex size-7 shrink-0 items-center justify-center">
          <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="18">
            <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.8-8.8a3.3 3.3 0 0 1 4.7 4.7l-8.9 8.8a1.7 1.7 0 0 1-2.4-2.4l8.2-8.2" />
          </svg>
        </span>
        <span className="truncate font-medium text-sm">{label}</span>
      </button>
    </div>
  )
}

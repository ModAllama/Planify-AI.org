'use client'

import { useLocale } from '@pascal-app/core'
import { toggleEditorTheme, useEditorTheme } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { useEffect } from 'react'

/** Scene looks used by the switch: a white studio by day, a dark soft night by night. */
const DAY_SCENE = 'studio'
const NIGHT_SCENE = 'night'

/**
 * Day / night pill switch, in the top bar next to the project name. It flips the whole view: the
 * panels AND the canvas (white background by day, dark by night, in 3D and in the 2D plan), and the
 * choice is kept in localStorage. The scene look can still be changed afterwards from the display
 * menu. If the user already chose a side before, the canvas follows it on load.
 */
export function ThemeToggleButton() {
  const theme = useEditorTheme()
  const setSceneTheme = useViewer((state) => state.setSceneTheme)
  const ar = useLocale().startsWith('ar')
  const night = theme === 'dark'

  useEffect(() => {
    try {
      if (window.localStorage.getItem('planify-theme')) setSceneTheme(night ? NIGHT_SCENE : DAY_SCENE)
    } catch {}
    // only on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const label = night ? (ar ? 'التبديل إلى النهار' : 'Switch to day') : ar ? 'التبديل إلى الليل' : 'Switch to night'
  return (
    <button
      aria-checked={night}
      aria-label={label}
      className="mx-1.5 my-1 flex w-12 items-center rounded-full border border-border bg-muted/60 p-0.5 transition-colors"
      dir="ltr"
      onClick={() => {
        toggleEditorTheme()
        setSceneTheme(night ? DAY_SCENE : NIGHT_SCENE)
      }}
      role="switch"
      title={label}
      type="button"
    >
      <span
        className={`flex size-5 items-center justify-center rounded-full bg-foreground text-background transition-transform duration-200 ${night ? 'translate-x-6' : 'translate-x-0'}`}
      >
        <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="12">
          {night ? (
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          ) : (
            <>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </>
          )}
        </svg>
      </span>
    </button>
  )
}

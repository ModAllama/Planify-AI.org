'use client'

import { cn } from '../lib/cn'
import { Button } from '../primitives/button'

/** Planify brand colours: navy ground, cyan mark. */
const NAVY = '#0B0B33'
const CYAN = '#29A9E1'

/** The cyan dots of the Planify mark (a 6 x 6 dot grid that draws a P), as [x, y]. */
const MARK_DOTS: Array<[number, number]> = [
  [60, 58], [128, 58], [196, 58], [264, 58], [332, 58],
  [60, 126], [400, 126],
  [60, 192], [400, 192],
  [60, 262], [128, 262], [196, 262], [264, 262], [332, 262],
  [60, 330],
  [60, 398],
]

interface SceneLoaderProps {
  className?: string
  fullScreen?: boolean
}

/**
 * Planify loader: the dot mark on the brand navy, each dot lighting up in turn, with the caption in
 * Arabic first (right to left) and English quiet below. The animation is in theme.css
 * (planify-dot) and stops for people who ask for reduced motion.
 */
export function SceneLoader({ className, fullScreen = false }: SceneLoaderProps) {
  return (
    <div
      aria-live="polite"
      className={cn(
        'z-100 flex flex-col items-center justify-center gap-6 transition-opacity duration-300',
        fullScreen ? 'fixed inset-0' : 'absolute inset-0',
        className,
      )}
      role="status"
      style={{ backgroundColor: NAVY }}
    >
      <svg aria-hidden="true" height="72" viewBox="20 18 420 420" width="72">
        {MARK_DOTS.map(([x, y], index) => (
          <circle
            className="planify-dot"
            cx={x}
            cy={y}
            fill={CYAN}
            key={`${x}-${y}`}
            r="30"
            style={{ animationDelay: `${index * 90}ms`, transformOrigin: `${x}px ${y}px` }}
          />
        ))}
      </svg>
      <div className="flex flex-col items-center gap-1">
        <span dir="rtl" lang="ar" style={{ color: '#e3e7f1', fontSize: 15, fontWeight: 500 }}>
          جارٍ تحميل المشهد…
        </span>
        <span style={{ color: '#98a1bb', fontSize: 12 }}>Loading scene…</span>
      </div>
    </div>
  )
}

interface SceneLoadFailedProps {
  className?: string
  onRetry: () => void
}

/**
 * Replaces the loader when the host could not deliver the scene. Rendered
 * INSTEAD of falling back to an empty default scene: a session that shows
 * scaffold nodes after a failed load autosaves that scaffold over the real
 * project (prod scene-wipe class, 2026-09-02).
 */
export function SceneLoadFailed({ className, onRetry }: SceneLoadFailedProps) {
  return (
    <div
      className={cn(
        'z-100 flex flex-col items-center justify-center gap-4 bg-background/90 px-6 text-center backdrop-blur-md',
        'absolute inset-0',
        className,
      )}
      role="alert"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium text-foreground text-sm" dir="rtl" lang="ar">
          تعذّر تحميل هذا المشروع
        </p>
        <p className="text-muted-foreground text-sm" dir="rtl" lang="ar">
          لم يتغير شيء. تحقق من الاتصال ثم أعد المحاولة.
        </p>
        <p className="text-muted-foreground text-xs">This project couldn't be loaded. Nothing was changed.</p>
      </div>
      <Button className="rounded-full" onClick={onRetry} size="sm" type="button">
        إعادة المحاولة · Try again
      </Button>
    </div>
  )
}

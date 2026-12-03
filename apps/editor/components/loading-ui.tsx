import { cn } from '@/lib/utils'

/** Brand colours, from the Planify palette. */
const BRAND_CYAN = '#29A9E1'
const BRAND_NAVY = '#0B0B33'

/** The cyan dots of the Planify mark (a dot grid that draws a P), as [x, y]. */
const MARK_DOTS: Array<[number, number]> = [
  [60, 58], [128, 58], [196, 58], [264, 58], [332, 58],
  [60, 126], [400, 126],
  [60, 192], [400, 192],
  [60, 262], [128, 262], [196, 262], [264, 262], [332, 262],
  [60, 330],
  [60, 398],
]

/** A small spinning arc in the brand cyan. Pure SVG, no text, works in both directions. */
export function BrandSpinner({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn('h-6 w-6 animate-spin', className)}
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle className="opacity-15" cx="12" cy="12" r="9" stroke={BRAND_CYAN} strokeWidth="2.5" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke={BRAND_CYAN}
        strokeLinecap="round"
        strokeWidth="2.5"
      />
    </svg>
  )
}

/** A pulsing placeholder block for skeleton screens. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-lg bg-foreground/10', className)} />
}

/** Bilingual loading caption: Arabic first, English quiet below. */
export function LoadingCaption({ className }: { className?: string }) {
  return (
    <span className={cn('flex flex-col items-center gap-1', className)}>
      <span className="font-medium text-foreground text-sm" dir="rtl" lang="ar">
        جارٍ التحميل…
      </span>
      <span className="text-muted-foreground text-xs">Loading…</span>
    </span>
  )
}

/** Full-screen boot state: the Planify dot mark on navy, dots lighting up in turn, bilingual caption. */
export function BootLoading({ className }: { className?: string }) {
  return (
    <div
      aria-live="polite"
      className={cn('relative flex min-h-screen flex-col items-center justify-center gap-6', className)}
      role="status"
      style={{ backgroundColor: BRAND_NAVY }}
    >
      <style>{`@keyframes planify-boot-dot { 0%, 100% { opacity: .25; transform: scale(.8); } 50% { opacity: 1; transform: scale(1); } } .planify-boot-dot { animation: planify-boot-dot 1.4s ease-in-out infinite; } @media (prefers-reduced-motion: reduce) { .planify-boot-dot { animation: none; } }`}</style>
      <svg aria-hidden="true" height="72" viewBox="20 18 420 420" width="72">
        {MARK_DOTS.map(([x, y], index) => (
          <circle
            className="planify-boot-dot"
            cx={x}
            cy={y}
            fill={BRAND_CYAN}
            key={`${x}-${y}`}
            r="30"
            style={{ animationDelay: `${index * 90}ms`, transformOrigin: `${x}px ${y}px` }}
          />
        ))}
      </svg>
      <span className="flex flex-col items-center gap-1">
        <span dir="rtl" lang="ar" style={{ color: '#e3e7f1', fontSize: 15, fontWeight: 500 }}>
          جارٍ التحميل…
        </span>
        <span style={{ color: '#98a1bb', fontSize: 12 }}>Loading…</span>
      </span>
    </div>
  )
}

/** Skeleton for one project card in the home grid. */
function ProjectCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border/60">
      <Skeleton className="aspect-video rounded-none" />
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
      </div>
    </div>
  )
}

/** Skeleton for the home page body: title row plus the project grid. */
export function HomeGridSkeleton() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-10" role="status">
      <div className="mb-6 flex items-center justify-between">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-8 w-32" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <ProjectCardSkeleton key={i} />
        ))}
      </div>
    </main>
  )
}

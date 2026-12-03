import { Box, LayoutGrid, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { PascalMark } from '@/components/app-shell'

const FEATURES = [
  {
    icon: LayoutGrid,
    ar: 'مخطط ثنائي الأبعاد',
    en: '2D floor plan',
  },
  {
    icon: Box,
    ar: 'عرض ثلاثي الأبعاد',
    en: '3D view',
  },
  {
    icon: Sparkles,
    ar: 'اسأل سند',
    en: 'Ask Sanad',
  },
]

export function LandingHero({ children }: { children?: ReactNode }) {
  return (
    <section className="flex flex-col items-center gap-8 px-4 py-20 text-center sm:py-28">
      <PascalMark className="h-12 w-12" />
      <div className="flex max-w-xl flex-col gap-3">
        <h1 className="font-semibold text-3xl tracking-tight sm:text-4xl" dir="rtl" lang="ar">
          صمّم مخطط بيتك بسهولة
        </h1>
        <p className="text-base text-muted-foreground" dir="ltr" lang="en">
          Design your home plan in 2D and 3D, and ask Sanad to help.
        </p>
      </div>
      <ul className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
        {FEATURES.map(({ icon: Icon, ar, en }) => (
          <li
            className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card/50 p-4 transition-colors hover:border-primary/50"
            key={en}
          >
            <Icon className="h-5 w-5 text-primary" />
            <span className="font-medium text-sm" dir="rtl" lang="ar">
              {ar}
            </span>
            <span className="text-muted-foreground text-xs">{en}</span>
          </li>
        ))}
      </ul>
      {children}
    </section>
  )
}

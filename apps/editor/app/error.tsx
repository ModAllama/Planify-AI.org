'use client'

import { useEffect } from 'react'
import { AppCard, PRIMARY_PILL, SECONDARY_PILL } from '@/components/app-shell'

/** Planify error page. The full technical error goes to the console, never to the screen. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.warn('[planify] page error:', error)
  }, [error])
  return (
    <AppCard>
      <h1 className="mt-6 font-semibold text-lg" dir="rtl" lang="ar">
        حدث خطأ غير متوقع
      </h1>
      <p className="mt-1 text-muted-foreground text-sm" dir="rtl" lang="ar">
        لم يضِع شيء من عملك. أعد المحاولة، وإن تكرر الأمر ارجع إلى مشاريعك.
      </p>
      <p className="mt-1 text-muted-foreground text-xs">Something went wrong. Your work was not changed.</p>
      <div className="mt-5 flex gap-2">
        <button className={PRIMARY_PILL} onClick={() => reset()} type="button">
          <span dir="rtl" lang="ar">
            إعادة المحاولة
          </span>
        </button>
        <a className={SECONDARY_PILL} href="/">
          <span dir="rtl" lang="ar">
            مشاريعي
          </span>
        </a>
      </div>
    </AppCard>
  )
}

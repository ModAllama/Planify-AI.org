import type { Metadata } from 'next'
import { AppCard, PRIMARY_PILL } from '@/components/app-shell'

export const metadata: Metadata = { title: 'الصفحة غير موجودة · Planify' }

export default function NotFound() {
  return (
    <AppCard>
      <h1 className="mt-6 font-semibold text-lg" dir="rtl" lang="ar">
        لم نجد هذه الصفحة
      </h1>
      <p className="mt-1 text-muted-foreground text-sm" dir="rtl" lang="ar">
        قد يكون الرابط قديمًا أو المشروع محذوفًا.
      </p>
      <p className="mt-1 text-muted-foreground text-xs">This page could not be found.</p>
      <a className={`${PRIMARY_PILL} mt-5`} href="/">
        <span dir="rtl" lang="ar">
          العودة إلى مشاريعي
        </span>
      </a>
    </AppCard>
  )
}

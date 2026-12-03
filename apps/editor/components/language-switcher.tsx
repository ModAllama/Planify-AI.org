'use client'

import { Languages } from 'lucide-react'
import { useEffect, useState } from 'react'
import { LOCALE_COOKIE } from '@/lib/ui-locale'

/**
 * Switches between Arabic and English. The choice is stored in a cookie that the
 * proxy reads, and any `?lang=` in the address is dropped so it cannot override it.
 * Language names are shown in their own language on purpose.
 */
export function LanguageSwitcher() {
  const [current, setCurrent] = useState('en')
  useEffect(() => setCurrent(document.documentElement.lang), [])
  const toArabic = !current.toLowerCase().startsWith('ar')
  const target = toArabic ? 'ar' : 'en'

  const switchLanguage = () => {
    document.cookie = `${LOCALE_COOKIE}=${target}; path=/; max-age=31536000; samesite=lax`
    const url = new URL(window.location.href)
    url.searchParams.delete('lang')
    window.location.assign(url.toString())
  }

  return (
    <button
      className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-medium text-sm transition-colors hover:bg-accent"
      lang={target}
      onClick={switchLanguage}
      type="button"
    >
      <Languages className="h-4 w-4 shrink-0" />
      <span>{toArabic ? 'العربية' : 'English'}</span>
    </button>
  )
}

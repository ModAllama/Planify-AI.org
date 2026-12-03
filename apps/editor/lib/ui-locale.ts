export const PASCAL_LOCALE_HEADER = 'x-pascal-locale'

export function resolveUiLocale(value: string | null | undefined): string {
  const requested = value?.trim()
  if (!requested) return 'en'
  try {
    return Intl.getCanonicalLocales(requested)[0] ?? 'en'
  } catch {
    return 'en'
  }
}

const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur'])

/** Text direction for a UI locale tag such as `ar` or `ar-EG`. */
export function uiDirection(locale: string): 'rtl' | 'ltr' {
  const language = locale.split('-')[0]?.toLowerCase() ?? ''
  return RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'
}

/** Cookie that remembers the chosen UI language between pages. `?lang=` still wins. */
export const LOCALE_COOKIE = 'pascal-lang'

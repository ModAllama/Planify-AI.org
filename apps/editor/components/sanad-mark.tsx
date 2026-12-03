'use client'

import { Reem_Kufi } from 'next/font/google'

// The wordmark font: Reem Kufi, a geometric Kufi style that suits a logo. If the font cannot be
// downloaded, the browser falls back to the system Arabic font and nothing breaks.
const kufi = Reem_Kufi({ subsets: ['arabic', 'latin'], display: 'swap' })
// The side menu uses the same font through this variable.
if (typeof document !== 'undefined') document.documentElement.style.setProperty('--font-sanad', kufi.style.fontFamily)

/** The assistant's name as a brand wordmark: Arabic "\u0633\u0646\u062f" in Planify cyan, with a small navy and cyan mark. */
export function SanadMark({ ar }: { ar: boolean }) {
  return (
    <span className="flex items-center gap-2" dir={ar ? 'rtl' : 'ltr'}>
      <span
        className={kufi.className}
        style={{ color: 'var(--sanad-ink, #29A9E1)', fontSize: '1.7rem', fontWeight: 700, lineHeight: 1, letterSpacing: ar ? 0 : '0.02em' }}
      >
        {ar ? '\u0633\u0646\u062f' : 'Sanad'}
      </span>
      <span aria-hidden="true" className="flex h-2 w-2 rounded-full" style={{ background: 'var(--sanad-ink, #29A9E1)' }} />
    </span>
  )
}

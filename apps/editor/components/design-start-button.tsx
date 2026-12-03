'use client'

import { SanadIcon } from './sanad-icon'

/**
 * The calm first screen of a new chat: two buttons in the middle. "Start design" opens the opening questions (nothing is
 * sent to the model first). "Just chat" goes straight to the chat for questions or edits to an uploaded design.
 */
export function DesignStartButton({ ar, onStart, onChat }: { ar: boolean; onStart: () => void; onChat: () => void }) {
  return (
    <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-3 py-6 text-center" dir={ar ? 'rtl' : 'ltr'}>
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-foreground">
        <SanadIcon size={26} />
      </span>
      <p className="max-w-60 text-muted-foreground text-xs leading-relaxed">
        {ar ? 'ابدأ التصميم بأسئلة قصيرة، أو تحدث مع سند مباشرة.' : 'Start a design with a few short questions, or just talk to Sanad.'}
      </p>
      <button
        className="rounded-xl bg-primary px-6 py-2.5 font-medium text-primary-foreground text-sm shadow-sm transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onClick={onStart}
        type="button"
      >
        {ar ? 'ابدأ التصميم' : 'Start design'}
      </button>
      <button
        className="rounded-xl border border-border px-6 py-2 text-muted-foreground text-sm transition hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onClick={onChat}
        type="button"
      >
        {ar ? 'محادثة حرة' : 'Just chat'}
      </button>
    </div>
  )
}

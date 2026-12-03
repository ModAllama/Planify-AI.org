'use client'

import { useState, useSyncExternalStore } from 'react'
import { answerPending, getPending, isArabicText, NO, subscribe, YES } from '@/lib/design-questions'

const T = {
  ar: { yes: 'نعم', no: 'لا', skip: 'تخطي', send: 'إرسال', hint: 'اكتب إجابتك هنا', from: 'سؤال من سند' },
  en: { yes: 'Yes', no: 'No', skip: 'Skip', send: 'Send', hint: 'Type your answer', from: 'A question from Sanad' },
}

/**
 * The question the design agent is waiting on: choice buttons (mcq), Yes / No, or a text box.
 * Language and direction follow the question text. Shows nothing when no question is waiting.
 */
export function DesignQuestionCard() {
  const pending = useSyncExternalStore(subscribe, getPending, () => null)
  if (!pending) return null
  return <QuestionBody key={pending.id} />
}

function QuestionBody() {
  const pending = getPending()
  const [text, setText] = useState('')
  if (!pending) return null
  const { q } = pending
  const ar = isArabicText(q.body)
  const t = ar ? T.ar : T.en
  const submit = () => {
    if (text.trim()) answerPending(text)
  }
  const choice = 'rounded-lg border border-primary/50 bg-background px-3 py-1.5 text-sm hover:bg-primary hover:text-primary-foreground focus-visible:outline-2 focus-visible:outline-primary'
  return (
    <div aria-live="polite" className="rounded-xl border border-primary/40 bg-card p-3 text-sm" dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'} role="group">
      <div className="mb-1 text-muted-foreground text-xs">{t.from}</div>
      <div className="mb-2 font-medium leading-relaxed" dir="auto">
        {q.body}
      </div>
      {q.type === 'mcq' ? (
        <div className="flex flex-wrap gap-2">
          {(q.options ?? []).map((o) => (
            <button className={choice} key={o} onClick={() => answerPending(o)} type="button">
              {o}
            </button>
          ))}
        </div>
      ) : q.type === 'yesno' ? (
        <div className="flex gap-2">
          <button className={choice} onClick={() => answerPending(YES)} type="button">
            {t.yes}
          </button>
          <button className={choice} onClick={() => answerPending(NO)} type="button">
            {t.no}
          </button>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <textarea
            autoFocus
            className="min-h-9 w-full resize-none rounded-lg border border-border bg-background px-2 py-1.5 text-sm focus:border-primary focus:outline-none"
            dir="auto"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={t.hint}
            rows={2}
            value={text}
          />
          <button className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50" disabled={!text.trim()} onClick={submit} type="button">
            {t.send}
          </button>
        </div>
      )}
      <div className="mt-2 flex">
        <button className="text-muted-foreground text-xs underline-offset-2 hover:underline" onClick={() => answerPending('', true)} type="button">
          {t.skip}
        </button>
      </div>
    </div>
  )
}

'use client'

import { useState } from 'react'
import { currentFront, plotInfo } from '@/lib/apply-plan'
import { composeFacts, type IntakeAnswers, INTAKE_QUESTIONS, loadIntake, saveIntake } from '@/lib/design-intake'
import { PlotDimsMode } from './plot-dims'
import { PlotCard } from './plot-card'

const SIDE_EN: Record<string, string> = { n: 'north', s: 'south', e: 'east', w: 'west' }

/**
 * The opening steps of a design, asked by code (no model request): the plot first (shape, typed
 * dimensions, street entrance), then one question per step. The answers are saved as defaults and
 * become one sentence of facts for the design run.
 */
export function DesignIntakeCard({ ar, onStart, onSkip }: { ar: boolean; onStart: (facts: string) => void; onSkip: () => void }) {
  const [answers, setAnswers] = useState<IntakeAnswers>(() => loadIntake())
  const hasPlot = plotInfo() !== null
  // agent-dev-78: building type first, the plot after the questions (NEXT_PUBLIC_PLANIFY_UI=0 keeps the old order: plot first).
  const newOrder = process.env.NEXT_PUBLIC_PLANIFY_UI !== '0'
  const ids = INTAKE_QUESTIONS.map((q) => q.id).filter((id) => !(newOrder && answers.type === 'apartment' && id === 'floors'))
  const steps = newOrder ? [...ids, ...(hasPlot ? ['plot'] : []), 'done'] : [...(hasPlot ? ['plot'] : []), ...ids, 'done']
  const [i, setI] = useState(0)
  const step = steps[i] as string
  const total = steps.length - 1
  const q = INTAKE_QUESTIONS.find((x) => x.id === step)
  const next = () => setI((v) => Math.min(steps.length - 1, v + 1))
  const back = () => setI((v) => Math.max(0, v - 1))
  const front = currentFront()
  const factsText = () => `${composeFacts(answers)}${hasPlot && front ? ` The entrance faces ${SIDE_EN[front]}.` : ''}`
  const btn = 'rounded-lg border border-border px-3 py-1.5 hover:bg-accent'
  return (
    <div className="@container rounded-xl border border-border bg-card p-3 text-xs" dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'}>
      {hasPlot && step === 'plot' ? <PlotDimsMode /> : null}
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium">
          {ar ? '\u0642\u0628\u0644 \u0627\u0644\u062a\u0635\u0645\u064a\u0645' : 'Before the design'}
        </span>
        <span className="text-muted-foreground" dir="ltr">
          {step === 'done' ? total : i + 1} / {total}
        </span>
      </div>
      <div className="mb-3 h-1 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-[#29A9E1] transition-all" style={{ width: `${(Math.min(i + 1, total) / total) * 100}%` }} />
      </div>
      {step === 'plot' ? (
        <PlotCard ar={ar} />
      ) : q ? (
        <div>
          <div className="mb-2 text-sm font-medium">{ar ? q.ar : q.en}</div>
          <div className="flex flex-wrap gap-2">
            {q.options.map((o) => (
              <button
                className={`min-w-12 rounded-lg border px-3 py-2 text-sm ${answers[q.id] === o.v ? 'border-[#29A9E1] bg-[#29A9E1] text-[#0B0B33]' : 'border-border hover:bg-accent'}`}
                key={o.v}
                onClick={() => {
                  setAnswers((cur) => ({ ...cur, [q.id]: o.v }))
                  setTimeout(next, 120)
                }}
                type="button"
              >
                {ar ? o.ar : o.en}
              </button>
            ))}
          </div>
          {q.id === 'floors' && answers.floors === '3' ? (
            <div className="mt-2 text-muted-foreground">
              {ar ? '\u0627\u0644\u0645\u0635\u0645\u0645 \u064a\u0639\u0645\u0644 \u062f\u0648\u0631\u064a\u0646 \u062d\u0627\u0644\u064a\u0627\u064b. \u0633\u0623\u0635\u0645\u0645 \u062f\u0648\u0631\u064a\u0646 \u0648\u0623\u0630\u0643\u0631 \u0623\u0646 \u0627\u0644\u062b\u0627\u0644\u062b \u0644\u0627 \u064a\u0632\u0627\u0644 \u0645\u0637\u0644\u0648\u0628\u0627\u064b.' : 'The designer handles 2 floors for now. It will design 2 and note that the third is still needed.'}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-1">
          <div className="mb-1 text-sm font-medium">{ar ? '\u0645\u0644\u062e\u0635 \u0627\u0644\u0645\u062f\u062e\u0644\u0627\u062a' : 'Summary'}</div>
          {INTAKE_QUESTIONS.map((x) => (
            <div className="flex justify-between gap-2" key={x.id}>
              <span className="text-muted-foreground">{ar ? x.ar : x.en}</span>
              <span>{(() => { const o = x.options.find((y) => y.v === answers[x.id]); return o ? (ar ? o.ar : o.en) : '' })()}</span>
            </div>
          ))}
          {hasPlot && front ? (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{ar ? '\u062c\u0647\u0629 \u0627\u0644\u0645\u062f\u062e\u0644' : 'Entrance side'}</span>
              <span>{ar ? { n: '\u0634\u0645\u0627\u0644', s: '\u062c\u0646\u0648\u0628', e: '\u0634\u0631\u0642', w: '\u063a\u0631\u0628' }[front] : SIDE_EN[front]}</span>
            </div>
          ) : null}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {i > 0 ? (
          <button className={btn} onClick={back} type="button">
            {ar ? '\u0631\u062c\u0648\u0639' : 'Back'}
          </button>
        ) : null}
        {step === 'plot' ? (
          <button className="rounded-lg bg-[#29A9E1] px-3 py-1.5 font-medium text-[#0B0B33]" onClick={next} type="button">
            {ar ? '\u062a\u0623\u0643\u064a\u062f \u0627\u0644\u0642\u0637\u0639\u0629' : 'Confirm plot'}
          </button>
        ) : null}
        {step === 'done' ? (
          <button
            className="rounded-lg bg-[#29A9E1] px-3 py-1.5 font-medium text-[#0B0B33]"
            onClick={() => {
              saveIntake(answers)
              onStart(factsText())
            }}
            type="button"
          >
            {ar ? '\u0627\u0628\u062f\u0623 \u0627\u0644\u062a\u0635\u0645\u064a\u0645' : 'Start design'}
          </button>
        ) : q ? (
          <button className={btn} onClick={next} type="button">
            {ar ? '\u0627\u0644\u062a\u0627\u0644\u064a' : 'Next'}
          </button>
        ) : null}
        <button className={`${btn} ms-auto`} onClick={onSkip} type="button">
          {ar ? '\u062a\u062e\u0637\u064a' : 'Skip'}
        </button>
      </div>
    </div>
  )
}

'use client'

import { useScene } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useState } from 'react'
import { currentFront, plotBuildable, plotFit, setFrontSide } from '@/lib/apply-plan'
import { orientedCorners } from '@/lib/plot'
import { polyArea } from '@/lib/plot'
import { DEFAULT_STREET_WIDTH_M, SETBACK_FRONT_RATIO, SETBACK_OTHER_M } from '@/lib/plot'

/** Flag: NEXT_PUBLIC_PLANIFY_PLOT=0 hides the plot card. */
export const plotEnabled = () => process.env.NEXT_PUBLIC_PLANIFY_PLOT !== '0'

const T = {
  ar: {
    title: '\u0627\u0644\u0642\u0637\u0639\u0629 \u0648\u0627\u0644\u0645\u062f\u0627\u062e\u0644',
    none: '\u0644\u0627 \u062a\u0648\u062c\u062f \u0642\u0637\u0639\u0629 \u0641\u064a \u0627\u0644\u0645\u0634\u0647\u062f.',
    hint: '\u0627\u0636\u063a\u0637 \u0639\u0644\u0649 \u062d\u0627\u0641\u0629 \u0644\u062a\u062c\u0639\u0644\u0647\u0627 \u0645\u062f\u062e\u0644\u0627\u064b \u0645\u0646 \u0627\u0644\u0634\u0627\u0631\u0639.',
    street: '\u0639\u0631\u0636 \u0627\u0644\u0634\u0627\u0631\u0639 (\u0645)',
    edit: '\u062a\u0639\u062f\u064a\u0644 \u0634\u0643\u0644 \u0627\u0644\u0642\u0637\u0639\u0629',
    mention: '\u0625\u0636\u0627\u0641\u0629 \u0625\u0644\u0649 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629',
    box: '\u0645\u0633\u0627\u062d\u0629 \u0627\u0644\u0628\u0646\u0627\u0621 \u0628\u0639\u062f \u0627\u0644\u0627\u0631\u062a\u062f\u0627\u062f\u0627\u062a',
    rule: '\u0627\u0644\u0627\u0631\u062a\u062f\u0627\u062f: \u0627\u0644\u0648\u0627\u062c\u0647\u0629 5% \u0645\u0646 \u0639\u0631\u0636 \u0627\u0644\u0634\u0627\u0631\u0639\u060c \u0628\u0627\u0642\u064a \u0627\u0644\u062d\u0648\u0627\u0641 2 \u0645. \u0647\u0630\u0647 \u0642\u0627\u0639\u062f\u062a\u0643 \u0648\u0644\u0645 \u062a\u064f\u0631\u0627\u062c\u0639 \u0645\u0639 \u0627\u0644\u0643\u0648\u062f \u0627\u0644\u0631\u0633\u0645\u064a.',
  },
  en: {
    title: 'Plot and entrances',
    none: 'The scene has no plot.',
    hint: 'Click an edge to mark it as a street entrance.',
    street: 'Street width (m)',
    edit: 'Edit plot shape',
    mention: 'Add to chat',
    box: 'Building area after setbacks',
    rule: `Setbacks: front ${SETBACK_FRONT_RATIO * 100}% of street width, other edges ${SETBACK_OTHER_M} m. Your rule, not checked against the official code.`,
  },
}

export function PlotCard({ ar }: { ar: boolean }) {
  useScene((s) => s.nodes) // redraw when the plot is edited
  const [width, setWidth] = useState(() => {
    try {
      return globalThis.localStorage?.getItem('planify.streetWidth') || String(DEFAULT_STREET_WIDTH_M)
    } catch {
      return String(DEFAULT_STREET_WIDTH_M)
    }
  })
  const L = ar ? T.ar : T.en
  const pb = plotBuildable()
  if (!pb) return <div className="mb-1 rounded-xl border border-border bg-card p-2.5 text-xs">{L.none}</div>
  const { info, result } = pb
  const fit = result.ok ? plotFit() : null
  const xs = info.points.map((p) => p[0])
  const zs = info.points.map((p) => p[1])
  const minX = Math.min(...xs)
  const minZ = Math.min(...zs)
  const w = Math.max(...xs) - minX || 1
  const d = Math.max(...zs) - minZ || 1
  const k = 220 / Math.max(w, d)
  const sx = (x: number) => 10 + (x - minX) * k
  const sz = (z: number) => 10 + (z - minZ) * k
  const toggle = (i: number) => {
    const cur = info.streetEdges
    const next = cur.includes(i) ? cur.filter((e) => e !== i) : [...cur, i].sort((a, b) => a - b)
    useScene.getState().updateNode(info.siteId as never, { streetEdges: next } as never)
  }
  return (
    <div className="mb-1 rounded-xl border border-border bg-card p-2.5 text-xs" dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'}>
      <div className="mb-1 font-medium">{L.title}</div>
      <svg className="mx-auto block" height={20 + d * k} viewBox={`0 0 ${20 + w * k} ${20 + d * k}`} width={20 + w * k}>
        <polygon fill="rgba(41,169,225,0.08)" points={info.points.map((p) => `${sx(p[0])},${sz(p[1])}`).join(' ')} stroke="#29A9E1" strokeDasharray="4 3" />
        {fit && fit.angle !== 0 ? (
          <polygon fill="rgba(41,169,225,0.25)" points={orientedCorners(fit).map((p) => `${sx(p[0])},${sz(p[1])}`).join(' ')} />
        ) : result.ok ? (
          <rect fill="rgba(41,169,225,0.25)" height={result.box.depth * k} width={result.box.width * k} x={sx(result.box.minX)} y={sz(result.box.minZ)} />
        ) : null}
        {info.points.map((p, i) => {
          const q = info.points[(i + 1) % info.points.length] as [number, number]
          const street = info.streetEdges.includes(i)
          return (
            <g key={`${p[0]}-${p[1]}-${i}`} onClick={() => toggle(i)} style={{ cursor: 'pointer' }}>
              <line stroke="transparent" strokeWidth={14} x1={sx(p[0])} x2={sx(q[0])} y1={sz(p[1])} y2={sz(q[1])} />
              <line stroke={street ? '#F59E0B' : 'transparent'} strokeWidth={4} x1={sx(p[0])} x2={sx(q[0])} y1={sz(p[1])} y2={sz(q[1])} />
            </g>
          )
        })}
      </svg>
      <div className="mt-1 text-muted-foreground">{L.hint}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">{ar ? '\u062c\u0647\u0629 \u0627\u0644\u0645\u062f\u062e\u0644' : 'Entrance side'}</span>
        {(['n', 's', 'e', 'w'] as const).map((v) => (
          <button
            className={`rounded-lg border px-2 py-0.5 ${currentFront() === v ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'}`}
            key={v}
            onClick={() => setFrontSide(v)}
            type="button"
          >
            {ar ? { n: '\u0634\u0645\u0627\u0644', s: '\u062c\u0646\u0648\u0628', e: '\u0634\u0631\u0642', w: '\u063a\u0631\u0628' }[v] : { n: 'North', s: 'South', e: 'East', w: 'West' }[v]}
          </button>
        ))}
      </div>
      <div className="mt-1 text-muted-foreground">
        {ar
          ? `\u0645\u0633\u0627\u062d\u0629 \u0627\u0644\u0642\u0637\u0639\u0629: ${Math.round(polyArea(info.points))} m2. \u0627\u0636\u063a\u0637 \u0639\u0644\u0649 \u0631\u0642\u0645 \u0623\u064a \u062d\u0627\u0641\u0629 \u0641\u064a \u0627\u0644\u0645\u062e\u0637\u0637 (\u0639\u0631\u0636 \u0627\u0644\u0645\u0633\u0642\u0637) \u0644\u062a\u0643\u062a\u0628 \u0637\u0648\u0644\u0647\u0627.`
          : `Plot area: ${Math.round(polyArea(info.points))} m2. Click the number on any edge in the plan view to type its length.`}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          {L.street}
          <input
            className="w-14 rounded-lg border border-border bg-transparent px-1.5 py-0.5"
            dir="ltr"
            inputMode="decimal"
            onChange={(e) => {
              setWidth(e.target.value)
              try {
                const v = Number(e.target.value)
                if (v > 0 && v < 200) globalThis.localStorage?.setItem('planify.streetWidth', String(v))
              } catch {}
            }}
            value={width}
          />
        </label>
        <button
          className="rounded-lg border border-border px-2 py-0.5 hover:bg-accent"
          onClick={() => {
            const ed = useEditor.getState()
            ed.setPhase('site')
            ed.setMode('build')
            ed.setTool('property-line')
          }}
          type="button"
        >
          {L.edit}
        </button>
      </div>
      <div className="mt-1.5">
        {result.ok ? `${L.box}: ${(fit ?? result.box).width.toFixed(1)} x ${(fit ?? result.box).depth.toFixed(1)} m${fit && fit.angle !== 0 ? ` (${Math.round((fit.angle * 180) / Math.PI)}\u00b0)` : ''}` : result.error}
      </div>
      <div className="mt-1 text-muted-foreground">{L.rule}</div>
    </div>
  )
}

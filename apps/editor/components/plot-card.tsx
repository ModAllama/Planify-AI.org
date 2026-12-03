'use client'

import { useScene } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { useState } from 'react'
import { currentFront, plotBuildable, plotFit, plotPolygon, polyEnabled, setEdgeSetback, setEntrance, setFrontSide } from '@/lib/apply-plan'
import { orientedCorners } from '@/lib/plot'
import { polyArea } from '@/lib/plot'
import { DEFAULT_STREET_WIDTH_M } from '@/lib/plot'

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
    box: 'مساحة البناء بعد الارتدادات',
    multi: 'أكثر من مدخل',
    multiHint: 'الأول هو المدخل الرئيسي والباقي مداخل ثانوية.',
    modeEntrance: 'مدخل',
    modeSetback: 'ارتداد',
    setbackHint: 'اضغط على أي حافة واكتب ارتدادها بالمتر. الافتراضي صفر، ولا يُضاف ارتداد إلا إذا طلبته.',
    edge: 'حافة',
    main: 'رئيسي',
    plotArea: 'مساحة القطعة',
    buildArea: 'مساحة البناء',
  },
  en: {
    title: 'Plot and entrances',
    none: 'The scene has no plot.',
    hint: 'Click an edge to mark it as a street entrance.',
    street: 'Street width (m)',
    edit: 'Edit plot shape',
    mention: 'Add to chat',
    box: 'Building area after setbacks',
    multi: 'More than one entrance',
    multiHint: 'The first is the main entrance, the others are secondary.',
    modeEntrance: 'Entrance',
    modeSetback: 'Setback',
    setbackHint: 'Click any edge and type its setback in metres. Default is 0; a setback is only added when you ask for one.',
    edge: 'Edge',
    main: 'main',
    plotArea: 'Plot area',
    buildArea: 'Building area',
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
  const [multi, setMulti] = useState(() => {
    try {
      return globalThis.localStorage?.getItem('planify.multiEntrance') === '1'
    } catch {
      return false
    }
  })
  const [mode, setMode] = useState<'entrance' | 'setback'>('entrance')
  const [sel, setSel] = useState<number | null>(null)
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
  const poly = polyEnabled() ? plotPolygon() : null
  const sbs = info.setbacks ?? []
  const toggle = (i: number) => {
    if (mode === 'setback') setSel(i)
    else setEntrance(i, multi)
  }
  return (
    <div className="mb-1 rounded-xl border border-border bg-card p-2.5 text-xs" dir={ar ? 'rtl' : 'ltr'} lang={ar ? 'ar' : 'en'}>
      <div className="mb-1 font-medium">{L.title}</div>
      <svg className="mx-auto block" height={20 + d * k} viewBox={`0 0 ${20 + w * k} ${20 + d * k}`} width={20 + w * k}>
        <polygon fill="rgba(41,169,225,0.08)" points={info.points.map((p) => `${sx(p[0])},${sz(p[1])}`).join(' ')} stroke="#29A9E1" strokeDasharray="4 3" />
        {poly ? (
          <polygon fill="rgba(41,169,225,0.25)" points={poly.map((p) => `${sx(p[0])},${sz(p[1])}`).join(' ')} stroke="#29A9E1" />
        ) : fit && fit.angle !== 0 ? (
          <polygon fill="rgba(41,169,225,0.25)" points={orientedCorners(fit).map((p) => `${sx(p[0])},${sz(p[1])}`).join(' ')} />
        ) : result.ok ? (
          <rect fill="rgba(41,169,225,0.25)" height={result.box.depth * k} width={result.box.width * k} x={sx(result.box.minX)} y={sz(result.box.minZ)} />
        ) : null}
        {info.points.map((p, i) => {
          const q = info.points[(i + 1) % info.points.length] as [number, number]
          const street = info.streetEdges.includes(i)
          const sbv = sbs[i] ?? 0
          const mx = (sx(p[0]) + sx(q[0])) / 2
          const mz = (sz(p[1]) + sz(q[1])) / 2
          return (
            <g key={`${p[0]}-${p[1]}-${i}`} onClick={() => toggle(i)} style={{ cursor: 'pointer' }}>
              <line stroke="transparent" strokeWidth={14} x1={sx(p[0])} x2={sx(q[0])} y1={sz(p[1])} y2={sz(q[1])} />
              <line stroke={street ? '#F59E0B' : sbv > 0 ? '#A78BFA' : sel === i && mode === 'setback' ? '#FFFFFF' : 'transparent'} strokeDasharray={street ? undefined : '5 3'} strokeWidth={4} x1={sx(p[0])} x2={sx(q[0])} y1={sz(p[1])} y2={sz(q[1])} />
              {street ? (
                <text fill="#F59E0B" fontSize={10} textAnchor="middle" x={mx} y={mz - 6}>
                  {info.streetEdges[0] === i ? L.main : info.streetEdges.indexOf(i) + 1}
                </text>
              ) : null}
              {sbv > 0 ? (
                <text fill="#A78BFA" fontSize={10} textAnchor="middle" x={mx} y={mz + 12}>
                  {sbv} m
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {(['entrance', 'setback'] as const).map((m) => (
          <button
            className={`rounded-lg border px-2 py-0.5 ${mode === m ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'}`}
            key={m}
            onClick={() => setMode(m)}
            type="button"
          >
            {m === 'entrance' ? L.modeEntrance : L.modeSetback}
          </button>
        ))}
        {mode === 'entrance' ? (
          <label className="flex items-center gap-1">
            <input
              checked={multi}
              onChange={(e) => {
                setMulti(e.target.checked)
                try {
                  globalThis.localStorage?.setItem('planify.multiEntrance', e.target.checked ? '1' : '0')
                } catch {}
              }}
              type="checkbox"
            />
            {L.multi}
          </label>
        ) : null}
      </div>
      <div className="mt-1 text-muted-foreground">{mode === 'setback' ? L.setbackHint : multi ? L.multiHint : L.hint}</div>
      {mode === 'setback' && sel !== null && sel < info.points.length ? (
        <label className="mt-1 flex items-center gap-1.5">
          {L.edge} {sel + 1}
          <input
            className="w-16 rounded-lg border border-border bg-transparent px-1.5 py-0.5"
            dir="ltr"
            inputMode="decimal"
            key={`${sel}-${sbs[sel] ?? 0}`}
            defaultValue={sbs[sel] ? String(sbs[sel]) : ''}
            onBlur={(e) => setEdgeSetback(sel, Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setEdgeSetback(sel, Number((e.target as HTMLInputElement).value))
            }}
            placeholder="0"
          />
          m
        </label>
      ) : null}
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
        {poly ? `${L.plotArea}: ${Math.round(polyArea(info.points))} m2 | ${L.buildArea}: ${Math.round(polyArea(poly))} m2` : result.ok ? `${L.box}: ${(fit ?? result.box).width.toFixed(1)} x ${(fit ?? result.box).depth.toFixed(1)} m${fit && fit.angle !== 0 ? ` (${Math.round((fit.angle * 180) / Math.PI)}\u00b0)` : ''}` : result.error}
      </div>
    </div>
  )
}

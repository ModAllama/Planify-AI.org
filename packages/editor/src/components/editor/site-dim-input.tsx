'use client'

import { useScene } from '@pascal-app/core'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

/**
 * Typed plot dimensions on the drawing (Planify). While the opening "plot" step is open, the edge
 * labels of the plot are clickable; clicking one opens an input right on that label. Typing a length
 * and pressing Enter moves the plot corner(s) so that edge has that length. The step switches this on
 * and off with a window event.
 */
export const SITE_DIM_EVENT = 'planify-plot-dims'

let dimOn = false
const subs = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener(SITE_DIM_EVENT, (e) => {
    dimOn = Boolean((e as CustomEvent).detail?.on)
    for (const f of subs) f()
  })
}

export function useSiteDimMode(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => {
        subs.delete(cb)
      }
    },
    () => dimOn,
    () => false,
  )
}

const r2 = (v: number) => Math.round(v * 100) / 100
type Pt = [number, number]

function isAxisRect(p: Pt[]): boolean {
  if (p.length !== 4) return false
  const e = 0.01
  const axis = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < e || Math.abs(a[1] - b[1]) < e
  return axis(p[0] as Pt, p[1] as Pt) && axis(p[1] as Pt, p[2] as Pt) && axis(p[2] as Pt, p[3] as Pt) && axis(p[3] as Pt, p[0] as Pt)
}

/** Sets edge i of the site polygon to len metres. A rectangle stays a rectangle; other shapes move the next corner. */
export function applySiteEdgeLength(siteId: string, edgeIndex: number, len: number): boolean {
  if (!(len >= 3 && len <= 500)) return false
  const node = useScene.getState().nodes[siteId as never] as { polygon?: { points?: number[][] } } | undefined
  const pts = (node?.polygon?.points ?? []).map((p) => [p[0] as number, p[1] as number] as Pt)
  if (pts.length < 3 || edgeIndex < 0 || edgeIndex >= pts.length) return false
  const n = pts.length
  const a = pts[edgeIndex] as Pt
  const j = (edgeIndex + 1) % n
  const b = pts[j] as Pt
  const cur = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (cur < 1e-6) return false
  const dx = ((b[0] - a[0]) / cur) * (len - cur)
  const dz = ((b[1] - a[1]) / cur) * (len - cur)
  const next = pts.map((p) => [p[0], p[1]] as Pt)
  const move = (k: number) => {
    const q = next[k] as Pt
    next[k] = [r2(q[0] + dx), r2(q[1] + dz)]
  }
  move(j)
  if (isAxisRect(pts)) move((j + 1) % n)
  useScene.getState().updateNode(siteId as never, { polygon: { type: 'polygon', points: next } } as never)
  return true
}

export type SiteDimTarget = { siteId: string; edgeIndex: number; length: number; rect: { left: number; top: number; width: number; height: number } }

export function SiteDimInput({ target, onClose }: { target: SiteDimTarget; onClose: () => void }) {
  const [text, setText] = useState(String(r2(target.length)))
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const commit = () => {
    const v = Number(text.replace(',', '.'))
    if (Number.isFinite(v) && Math.abs(v - target.length) > 0.004) applySiteEdgeLength(target.siteId, target.edgeIndex, v)
    onClose()
  }
  const w = Math.max(72, target.rect.width)
  return createPortal(
    <input
      className="fixed z-50 rounded-md border border-primary bg-background px-1.5 py-0.5 text-center font-bold font-mono text-foreground text-xs shadow-lg outline-none"
      dir="ltr"
      inputMode="decimal"
      onBlur={commit}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') onClose()
      }}
      ref={ref}
      style={{ left: target.rect.left + target.rect.width / 2 - w / 2, top: target.rect.top + target.rect.height / 2 - 12, width: w }}
      value={text}
    />,
    document.body,
  )
}

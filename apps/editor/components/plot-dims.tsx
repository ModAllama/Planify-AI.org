'use client'

import { useEffect } from 'react'

/**
 * Switches typed plot dimensions on for the drawing while the plot step is open: the edge labels of
 * the plot become clickable and take a typed length (see site-dim-input.tsx in the editor package).
 * Shows nothing itself.
 */
export function PlotDimsMode() {
  useEffect(() => {
    const send = (on: boolean) => window.dispatchEvent(new CustomEvent('planify-plot-dims', { detail: { on } }))
    send(true)
    return () => send(false)
  }, [])
  return null
}

import polygonClipping from 'polygon-clipping'
import type { SiteInfo } from './design-tools'
import type { GRoom, Pt } from './geometry-check'

/** agent-dev-80: the ground-floor outline = the union of the verified rooms (the real outline, also for an angled plot).
 *  Falls back to the box around the rooms when the union is not one clean ring. Same street edge. */
export function outlineSite(rooms: GRoom[], frontEdge: number, original?: Pt[]): SiteInfo {
  const xs = rooms.flatMap((r) => r.polygon.map((p) => p[0]))
  const zs = rooms.flatMap((r) => r.polygon.map((p) => p[1]))
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const box: Pt[] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
  const A = (p: Pt[]) => Math.abs(p.reduce((t, a, i) => { const q = p[(i + 1) % p.length] as Pt; return t + a[0] * q[1] - q[0] * a[1] }, 0) / 2)
  const sum = rooms.reduce((t, r) => t + A(r.polygon), 0)
  // the ground floor fills (almost) the whole buildable polygon: the upper floor is exactly that polygon, same street edge
  if (original && original.length >= 3 && sum >= 0.9 * A(original) && sum <= 1.02 * A(original)) return { buildable: original, frontEdge }
  try {
    const polys = rooms.map((r) => [[...r.polygon.map((p) => [p[0], p[1]] as [number, number])]] as [number, number][][])
    const u = polygonClipping.union(polys[0] as never, ...(polys.slice(1) as never[]))
    let best: Pt[] | null = null
    let bestA = 0
    for (const poly of u) {
      const ring = (poly[0] ?? []).slice(0, -1) as Pt[]
      const a = Math.abs(ring.reduce((t, p, i) => { const q = ring[(i + 1) % ring.length] as Pt; return t + p[0] * q[1] - q[0] * p[1] }, 0) / 2)
      if (a > bestA) { bestA = a; best = ring }
    }
    // drop points that sit on a straight line, so the outline has only its real corners
    const clean = (best ?? []).filter((p, i, r) => {
      const a = r[(i + r.length - 1) % r.length] as Pt
      const b = r[(i + 1) % r.length] as Pt
      return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 0.02
    })
    if (clean.length >= 3 && clean.length <= 12 && bestA >= 0.97 * sum) {
      // the street edge of the outline = the edge whose middle is nearest the middle of the plot's own street edge
      let fe = Math.min(frontEdge, clean.length - 1)
      if (original && original.length > frontEdge) {
        const a = original[frontEdge] as Pt
        const b = original[(frontEdge + 1) % original.length] as Pt
        const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        let bd = Number.POSITIVE_INFINITY
        clean.forEach((p, i) => {
          const q = clean[(i + 1) % clean.length] as Pt
          const d = Math.hypot((p[0] + q[0]) / 2 - m[0], (p[1] + q[1]) / 2 - m[1])
          if (d < bd) { bd = d; fe = i }
        })
      }
      return { buildable: clean, frontEdge: fe }
    }
  } catch {
    // use the box
  }
  return { buildable: box, frontEdge }
}


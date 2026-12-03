// Selftest for packZones and the config store (agent-dev-73): node design-pack.selftest.js
import { packZones, seedCoordinates, type RoomDef, type ZoneRow } from './design-tools'
import { loadConfig } from './planify-config'
import { area, checkGeometry, type Pt } from './geometry-check'
let fails = 0
const t = (name: string, ok: boolean, info?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`)
  if (!ok) fails++
}
const plots: Record<string, Pt[]> = {
  rect: [[0, 0], [20, 0], [20, 25], [0, 25]],
  slant: [[0, 0], [20, 0], [14, 25], [0, 25]],
  ell: [[0, 0], [20, 0], [20, 12], [10, 12], [10, 25], [0, 25]],
}
const rows: ZoneRow[] = [
  { share: 0.3, zones: [{ id: 'front_l', kind: 'public', share: 0.5 }, { id: 'front_r', kind: 'public', share: 0.5 }] },
  { share: 0.4, zones: [{ id: 'mid', kind: 'family', share: 1 }] },
  { share: 0.3, zones: [{ id: 'back', kind: 'private', share: 1 }] },
]
const rooms: RoomDef[] = [
  { id: 'majlis_1', kind: 'majlis', zone: 'front_l', size: 'large' },
  { id: 'living_1', kind: 'living', zone: 'mid', size: 'large' },
  { id: 'kitchen_1', kind: 'kitchen', zone: 'mid', size: 'medium' },
  { id: 'bedroom_1', kind: 'bedroom', zone: 'back', size: 'medium' },
  { id: 'bath_1', kind: 'bathroom', zone: 'back', size: 'small' },
]
for (const [name, poly] of Object.entries(plots)) {
  const site = { buildable: poly, frontEdge: 0 }
  const pk = packZones(site, rows, rooms)
  const total = pk.zonePolys.reduce((s, z) => s + area(z.polygon), 0)
  t(`${name}: zones tile the whole plot (${total.toFixed(1)} of ${area(poly).toFixed(1)} m2)`, Math.abs(total - area(poly)) < 0.1, total)
  t(`${name}: the empty zone front_r is dropped`, !pk.zonePolys.some((z) => z.id === 'front_r'))
  const coords = seedCoordinates(pk.zonePolys, rooms)
  const sum = coords.reduce((s, r) => s + area(r.polygon), 0)
  t(`${name}: seeded rooms cover the plot with no hole (${sum.toFixed(1)})`, Math.abs(sum - area(poly)) / area(poly) < 0.02, sum)
  const g = checkGeometry(coords, { site: poly, minAngleDeg: 0 })
  t(`${name}: geometry check passes`, g.ok || g.errors.every((e) => e.code === 'outside_site' && (e.amount ?? 0) < 0.05), g)
}
const same = packZones({ buildable: plots.rect as Pt[], frontEdge: 0 }, [rows[1] as ZoneRow], [rooms[1] as RoomDef])
t('one zone one room: fills the plot', same.zonePolys.length === 1 && Math.abs(area(same.zonePolys[0]!.polygon) - 500) < 0.1)
t('bad config JSON falls back to defaults', loadConfig({ NEXT_PUBLIC_PLANIFY_CONFIG: '{nope' }).pack.minZoneShare === 0.08)
t('bad config value falls back to defaults', loadConfig({ NEXT_PUBLIC_PLANIFY_CONFIG: '{"pack":{"minZoneShare":9}}' }).pack.minZoneShare === 0.08)
t('config override works', loadConfig({ NEXT_PUBLIC_PLANIFY_CONFIG: '{"pack":{"minZoneShare":0.1}}' }).pack.minZoneShare === 0.1)
t('PACK=0 switches packing off', loadConfig({ NEXT_PUBLIC_PLANIFY_PACK: '0' }).pack.packZones === false)
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
process.exit(fails ? 1 : 0)

// Arabic names for the Build tiles and the Elements category tabs, and the list of Build tiles a
// Saudi home does not need. They are looked up directly by tile id, so they show in Arabic even when
// the message catalog does not reach a label. Flag saudiBuild (ui-flags.ts) off = every tile again,
// with the catalog names. To show one tile back, remove its id from HIDDEN_BUILD_TILES.
import { uiFlag } from './ui-flags'

export const BUILD_TILE_AR: Readonly<Record<string, string>> = {
  wall: 'جدار',
  door: 'باب',
  window: 'نافذة',
  stair: 'سلالم',
  roof: 'سطح',
  ceiling: 'سقف',
  slab: 'بلاطة',
  column: 'عمود',
  post: 'دعامة',
  shelf: 'رف',
  kitchen: 'مطبخ',
  elevator: 'مصعد',
  fence: 'سور',
  hedge: 'سياج نباتي',
  rock: 'صخرة',
  planting: 'حوض زراعة',
  tree: 'شجرة',
  lawn: 'عشب',
  terrain: 'تضاريس',
  terrace: 'شرفة',
  road: 'طريق',
  beam: 'كمرة',
  block: 'بلوك',
  spawn: 'نقطة البداية',
  mep: 'كهرباء وسباكة',
}

export const ELEMENT_TAB_AR: Readonly<Record<string, string>> = {
  furniture: 'أثاث',
  appliance: 'أجهزة',
  kitchen: 'مطبخ',
  bathroom: 'حمام',
  outdoor: 'خارجي',
}

/** Build tiles a Saudi home does not need: roads, structural blocks and beams, spawn point, MEP. */
export const HIDDEN_BUILD_TILES: ReadonlySet<string> = new Set(['road', 'block', 'beam', 'spawn', 'mep'])

export function buildTileLabel(tile: { id: string; kind?: string }, fallback: string, arabic: boolean): string {
  if (!arabic) return fallback
  return BUILD_TILE_AR[tile.id] ?? (tile.kind ? BUILD_TILE_AR[tile.kind] : undefined) ?? fallback
}

export function elementTabLabel(category: string, fallback: string, arabic: boolean): string {
  return arabic ? (ELEMENT_TAB_AR[category] ?? fallback) : fallback
}

export function keepBuildTile<T extends { id: string }>(tile: T): boolean {
  return !uiFlag('saudiBuild') || !HIDDEN_BUILD_TILES.has(tile.id)
}

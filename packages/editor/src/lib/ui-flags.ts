/**
 * Planify keeps a few Pascal features out of the default UI. Each one is only
 * hidden, not removed: flip the default here, or in one browser run
 * `localStorage.setItem('planify:ui:<flag>', '1')` (and reload) to bring it back.
 */
export const UI_FLAG_DEFAULTS = {
  /** The Paint tab in the left sidebar. */
  paintTab: false,
  /** The Plugins entry (plugin directory) in the side menu and rail. */
  pluginsManager: false,
  /** New projects start with only the plugins listed in apps/editor/lib/plugin-defaults.ts. */
  pluginStore: true,
  /** The scans / guide images / references control in the bottom action menu. */
  referenceUploads: false,
  /** The "Expert" floor plan mode in the display menu. */
  expertFloorplanMode: false,
  /** Elements panel for Saudi homes: hides items that do not fit, puts everyday ones first, Arabic names. */
  saudiCatalog: true,
  /** Build panel for Saudi homes: Arabic tile names, and no road, block, beam, spawn point or MEP tiles. */
  saudiBuild: true,
  /** The uploaded-files button (top right toolbar) and the attach-image button in the chat. */
  uploads: true,
  /** Open the Assistant chat as the column beside the canvas on project load. */
  assistantFirst: false,
} as const

export type UiFlag = keyof typeof UI_FLAG_DEFAULTS

export function uiFlag(flag: UiFlag): boolean {
  try {
    const stored = globalThis.localStorage?.getItem(`planify:ui:${flag}`)
    if (stored === '1') return true
    if (stored === '0') return false
  } catch {}
  return UI_FLAG_DEFAULTS[flag]
}

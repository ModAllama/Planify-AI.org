// Which plugins a NEW project starts with. Everything else is in the plugin directory (the "+" in the
// side rail, "Browse plugins") and is installed per project from there. Existing projects keep what
// they already have installed. Flag pluginStore (ui-flags.ts) off = each plugin's own default again.
//
// To add a plugin for everyone: add the package, add its two lines in bootstrap.ts (discovery and
// registerEditorHostPanel), and wrap the panel with withPluginDefault('yourKey', panel). It shows up in
// the directory as Available. Put its key in DEFAULT_INSTALLED_PLUGINS only if new projects should have it on.
import { type EditorHostPanel, uiFlag } from '@pascal-app/editor'

export type PluginKey =
  | 'trees'
  | 'environment'
  | 'bones'
  | 'mint'
  | 'pool'
  | 'landscape'
  | 'bathSpace'
  | 'streetscape'
  | 'webxr'

/** Installed in a new project. Change this list to change the defaults. */
export const DEFAULT_INSTALLED_PLUGINS: readonly PluginKey[] = ['trees', 'bathSpace']

export function withPluginDefault<T extends EditorHostPanel>(key: PluginKey, panel: T): T {
  if (!uiFlag('pluginStore')) return panel
  return { ...panel, defaultInstalled: DEFAULT_INSTALLED_PLUGINS.includes(key) }
}

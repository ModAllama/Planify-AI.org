'use client'

import { useSyncExternalStore } from 'react'

export type EditorTheme = 'dark' | 'light'

const STORAGE_KEY = 'planify-theme'

let current: EditorTheme | null = null
const listeners = new Set<() => void>()

function read(): EditorTheme {
  if (current !== null) return current
  if (typeof window === 'undefined') return 'dark'
  current = window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  return current
}

/** The chrome theme: dark by default, light when the user picks it. Kept in localStorage. */
export function getEditorTheme(): EditorTheme {
  return read()
}

export function setEditorTheme(theme: EditorTheme): void {
  current = theme
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {}
  for (const listener of listeners) listener()
}

export function toggleEditorTheme(): void {
  setEditorTheme(read() === 'dark' ? 'light' : 'dark')
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** React binding: re-renders when the theme flips. Server render is always dark. */
export function useEditorTheme(): EditorTheme {
  return useSyncExternalStore(subscribe, read, () => 'dark')
}

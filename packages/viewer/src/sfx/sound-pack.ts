'use client'

import { useSyncExternalStore } from 'react'

/** 'soft' plays short synthesized cues (WebAudio); 'classic' plays the original recorded files. */
export type SoundPack = 'soft' | 'classic'

const STORAGE_KEY = 'planify-sound-pack'
let current: SoundPack | null = null
const listeners = new Set<() => void>()

export function getSoundPack(): SoundPack {
  if (current !== null) return current
  if (typeof window === 'undefined') return 'soft'
  try {
    current = window.localStorage.getItem(STORAGE_KEY) === 'classic' ? 'classic' : 'soft'
  } catch {
    current = 'soft'
  }
  return current
}

export function setSoundPack(pack: SoundPack): void {
  current = pack
  try {
    window.localStorage.setItem(STORAGE_KEY, pack)
  } catch {}
  for (const listener of listeners) listener()
}

export function useSoundPack(): SoundPack {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSoundPack,
    () => 'soft',
  )
}

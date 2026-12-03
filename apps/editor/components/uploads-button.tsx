'use client'

import { useLocale } from '@pascal-app/core'
import { uiFlag } from '@pascal-app/editor'
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  formatSize,
  isImage,
  listUploads,
  removeUpload,
  type UploadRecord,
  UPLOADS_EVENT,
} from '@/lib/uploads-store'

/** The panel docks against the side menu, full height, like the tool panels. */
function dock(): CSSProperties {
  const nav = document.querySelector('[data-surface="icon-rail"]')?.getBoundingClientRect()
  if (!nav) return { top: 64, insetInlineStart: 192, maxHeight: '60dvh' }
  const rtl = document.documentElement.dir === 'rtl' || getComputedStyle(document.body).direction === 'rtl'
  return rtl
    ? { top: nav.top, height: nav.height, right: window.innerWidth - nav.left }
    : { top: nav.top, height: nav.height, left: nav.right }
}

function projectIdFromPath(): string | null {
  const match = window.location.pathname.match(/\/project\/([A-Za-z0-9_-]{1,100})/)
  return match?.[1] ?? null
}

function Thumb({ file }: { file: UploadRecord }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!isImage(file.type)) return
    const objectUrl = URL.createObjectURL(file.blob)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return url ? (
    // biome-ignore lint/performance/noImgElement: a local blob URL, not a remote image
    <img alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" src={url} />
  ) : (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted font-medium text-[10px] text-muted-foreground">
      PDF
    </span>
  )
}

/**
 * Top-right button that opens a small list of the files uploaded to this project through the chat.
 * Closed by default, it sits over the canvas only while open. The list is read-only: files are
 * added from the chat and can be deleted here. Files stay in this browser. Flag: uploads.
 */
export function UploadsButton() {
  const ar = useLocale().startsWith('ar')
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<UploadRecord[]>([])
  const [projectId, setProjectId] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  const refresh = useCallback(async (pid: string | null) => {
    if (!pid) return
    try {
      setFiles(await listUploads(pid))
    } catch (cause) {
      console.warn('[sanad] could not read uploads:', cause)
    }
  }, [])

  useEffect(() => {
    const pid = projectIdFromPath()
    setProjectId(pid)
    void refresh(pid)
    const onChange = () => void refresh(pid)
    window.addEventListener(UPLOADS_EVENT, onChange)
    return () => window.removeEventListener(UPLOADS_EVENT, onChange)
  }, [refresh])

  useEffect(() => {
    const toggle = () => setOpen((v) => !v)
    window.addEventListener('sanad-uploads-toggle', toggle)
    return () => window.removeEventListener('sanad-uploads-toggle', toggle)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onDown = (e: PointerEvent) => {
      const hit = e.target as Node
      if (hit instanceof Element && hit.closest('[data-uploads-trigger]')) return
      if (!root.current?.contains(hit) && !panel.current?.contains(hit)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  if (!uiFlag('uploads') || !projectId) return null

  const label = ar ? 'ملفاتي' : 'Uploaded files'
  return (
    <div className="hidden" ref={root}>
      <button
        aria-expanded={open}
        aria-label={label}
        className="flex w-8 items-center justify-center text-muted-foreground/80 transition-colors hover:bg-white/8 hover:text-foreground/90"
        onClick={() => setOpen((v) => !v)}
        title={label}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
          <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.8-8.8a3.3 3.3 0 0 1 4.7 4.7l-8.9 8.8a1.7 1.7 0 0 1-2.4-2.4l8.2-8.2" />
        </svg>
        {files.length > 0 ? <span className="sr-only">{files.length}</span> : null}
      </button>
      {open
        ? createPortal(
        <div
          ref={panel}
          className="fixed z-50 flex w-[min(20rem,calc(100vw-4rem))] flex-col gap-2 border-border border-x bg-sidebar p-3 text-foreground text-sm shadow-2xl"
          style={dock()}
          dir={ar ? 'rtl' : 'ltr'}
        >
          <div className="flex shrink-0 items-center justify-between gap-2">
            <span className="font-medium">{label}</span>
          </div>
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
            {files.length === 0 ? (
              <li className="py-4 text-center text-muted-foreground text-xs">
                {ar ? 'الملفات التي ترسلها في المحادثة تظهر هنا.' : 'Files you send in the chat show up here.'}
              </li>
            ) : null}
            {files.map((f) => (
              <li className="flex items-center gap-2 rounded-xl border border-border/60 p-1.5" key={f.id}>
                <Thumb file={f} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs" dir="auto">
                    {f.name}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{formatSize(f.size)}</span>
                </span>
                <button
                  aria-label={ar ? 'حذف' : 'Delete'}
                  className="shrink-0 rounded-lg px-1.5 py-1 text-muted-foreground text-xs hover:bg-accent hover:text-foreground"
                  onClick={() => void removeUpload(f.id)}
                  type="button"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>,
            // Rendered outside the toolbar (its blur would clip a fixed child), inside the themed root so colours match.
            (root.current?.closest('.dark') as HTMLElement | null) ?? document.body,
          )
        : null}
    </div>
  )
}

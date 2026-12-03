// Files the user uploads into a project (plan images, sketches, PDFs). They stay in this browser
// (IndexedDB), never on the server. Only an image the user attaches to a chat message is sent, and only
// as a downscaled copy. Browser-only: import this from client components.

export type UploadRecord = {
  id: string
  projectId: string
  name: string
  type: string
  size: number
  createdAt: number
  blob: Blob
}

export const UPLOADS_EVENT = 'sanad-uploads-changed'
export const ATTACH_EVENT = 'sanad-attach'
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const DB_NAME = 'sanad-uploads'
const STORE = 'files'

export function isImage(type: string): boolean {
  return IMAGE_TYPES.includes(type)
}

export function isAcceptedFile(file: { type: string; name: string }): boolean {
  return isImage(file.type) || file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'id' })
      store.createIndex('projectId', 'projectId')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = work(tx.objectStore(STORE))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
        tx.oncomplete = () => db.close()
      }),
  )
}

function changed() {
  window.dispatchEvent(new CustomEvent(UPLOADS_EVENT))
}

export async function listUploads(projectId: string): Promise<UploadRecord[]> {
  const all = await run<UploadRecord[]>('readonly', (s) => s.index('projectId').getAll(projectId))
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getUpload(id: string): Promise<UploadRecord | undefined> {
  return run<UploadRecord | undefined>('readonly', (s) => s.get(id))
}

export async function addUpload(projectId: string, file: File): Promise<UploadRecord> {
  if (!isAcceptedFile(file)) throw new Error('unsupported_type')
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('too_large')
  const record: UploadRecord = {
    id: `up_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    projectId,
    name: file.name,
    type: file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : ''),
    size: file.size,
    createdAt: Date.now(),
    blob: file,
  }
  await run('readwrite', (s) => s.put(record))
  changed()
  return record
}

export async function removeUpload(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id))
  changed()
}

/** A JPEG copy no larger than maxSide pixels, as a data URL. Keeps the request small for the model. */
export async function toVisionDataUrl(blob: Blob, maxSide = 1280): Promise<string> {
  const bitmap = await createImageBitmap(blob)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.82)
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

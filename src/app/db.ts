import type { Doc } from './types'

const DB_NAME = 'sensnap'
const DB_VERSION = 1
const DOC_STORE = 'doc'
const BLOB_STORE = 'blobs'

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(DOC_STORE)) db.createObjectStore(DOC_STORE)
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = run(t.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

export async function loadDoc(): Promise<Doc | null> {
  try {
    const doc = await tx<Doc | undefined>(DOC_STORE, 'readonly', (s) => s.get('current') as IDBRequest<Doc | undefined>)
    return doc ?? null
  } catch {
    return null
  }
}

export async function saveDoc(doc: Doc): Promise<void> {
  try {
    await tx(DOC_STORE, 'readwrite', (s) => s.put(doc, 'current'))
  } catch {
    /* storage may be unavailable (private mode) — the editor still works in memory */
  }
}

export async function putBlob(id: string, blob: Blob): Promise<void> {
  try {
    await tx(BLOB_STORE, 'readwrite', (s) => s.put(blob, id))
  } catch {
    /* ignore */
  }
}

export async function getBlob(id: string): Promise<Blob | null> {
  try {
    const b = await tx<Blob | undefined>(BLOB_STORE, 'readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)
    return b ?? null
  } catch {
    return null
  }
}

export async function clearAll(): Promise<void> {
  try {
    await open().then(
      (db) =>
        new Promise<void>((resolve) => {
          const t = db.transaction([DOC_STORE, BLOB_STORE], 'readwrite')
          t.objectStore(DOC_STORE).clear()
          t.objectStore(BLOB_STORE).clear()
          t.oncomplete = () => resolve()
          t.onerror = () => resolve()
        }),
    )
  } catch {
    /* ignore */
  }
}

export async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* ignore */
  }
}

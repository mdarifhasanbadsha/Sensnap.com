import { useCallback, useEffect, useRef, useState } from 'react'
import { clearAll, getBlob, loadDoc, putBlob, requestPersistence, saveDoc } from './db'
import { PALETTE, emptyDoc, normalizeDoc, uid, type ClassDef, type Doc, type ImageMeta, type ImageStatus, type ProjectType } from './types'

export type SaveState = 'idle' | 'saving' | 'saved'

export type Editor = {
  doc: Doc
  ready: boolean
  saveState: SaveState
  saveLabel: string
  imageEl: HTMLImageElement | null
  activeImage: ImageMeta | null
  addFiles: (files: FileList | File[]) => Promise<void>
  startProject: (files: FileList | File[], type: ProjectType, classNames: string[]) => Promise<void>
  toggleLabel: (classId: string) => void
  update: (mutator: (d: Doc) => void, history?: boolean) => void
  pushSnapshot: (snap: Doc) => void
  snapshot: () => Doc
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  setActive: (id: string) => void
  setStatus: (status: ImageStatus) => void
  setActiveClass: (id: string) => void
  addClass: (name: string) => void
  renameClass: (id: string, name: string) => void
  removeClass: (id: string) => void
  deleteImage: (id: string) => void
  reset: () => Promise<void>
  thumbUrl: (id: string) => string | undefined
  getBlobById: (id: string) => Promise<Blob | null>
  reloadImage: () => void
}

function makeClass(name: string, index: number): ClassDef {
  return { id: uid(), name, color: PALETTE[index % PALETTE.length] }
}

export function useEditor(): Editor {
  const [doc, setDoc] = useState<Doc>(emptyDoc)
  const [ready, setReady] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveLabel, setSaveLabel] = useState('')
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null)
  const [, forceRender] = useState(0)

  const docRef = useRef<Doc>(doc)
  const past = useRef<Doc[]>([])
  const future = useRef<Doc[]>([])
  const urls = useRef(new Map<string, string>())
  const hydrated = useRef(false)
  const saveTimer = useRef<number | null>(null)
  const imageTimer = useRef<number | null>(null)

  const apply = useCallback((next: Doc) => {
    docRef.current = next
    setDoc(next)
  }, [])

  /* ---------------------------------------------------------------- persistence */

  const scheduleSave = useCallback(() => {
    setSaveState('saving')
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(async () => {
      await saveDoc(docRef.current)
      setSaveState('saved')
      const t = new Date()
      setSaveLabel(t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
    }, 400)
  }, [])

  /* -------------------------------------------------------------------- restore */

  useEffect(() => {
    if (hydrated.current) return
    hydrated.current = true
    void (async () => {
      // Never let a slow or blocked IndexedDB trap the app on "Loading…".
      const saved = await Promise.race([
        loadDoc(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ])
      if (saved && saved.images.length) {
        for (const img of saved.images) {
          const blob = await getBlob(img.id)
          if (blob) urls.current.set(img.id, URL.createObjectURL(blob))
        }
        apply(normalizeDoc(saved))
      }
      setReady(true)
      forceRender((n) => n + 1)
    })()
  }, [apply])

  /* --------------------------------------------------------------- active image */

  const activeImage = doc.images.find((i) => i.id === doc.activeId) ?? null
  const activeId = activeImage?.id ?? null

  useEffect(() => {
    if (!activeId) {
      setImageEl(null)
      return
    }
    let cancelled = false
    const load = (url: string) => {
      const img = new Image()
      img.onload = () => {
        if (!cancelled) setImageEl(img)
      }
      img.src = url
    }
    const existing = urls.current.get(activeId)
    if (existing) load(existing)
    else {
      void (async () => {
        const blob = await getBlob(activeId)
        if (!blob || cancelled) return
        const url = URL.createObjectURL(blob)
        urls.current.set(activeId, url)
        load(url)
      })()
    }
    return () => {
      cancelled = true
    }
  }, [activeId])

  /* --------------------------------------------------------------- unload guard */

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (docRef.current.images.length === 0) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])

  /* ------------------------------------------------------------------- actions */

  const update = useCallback(
    (mutator: (d: Doc) => void, history = true) => {
      const prev = docRef.current
      const next = structuredClone(prev) as Doc
      mutator(next)
      if (history) {
        past.current.push(prev)
        if (past.current.length > 100) past.current.shift()
        future.current = []
      }
      apply(next)
      scheduleSave()
    },
    [apply, scheduleSave],
  )

  const snapshot = useCallback(() => structuredClone(docRef.current) as Doc, [])

  const pushSnapshot = useCallback(
    (snap: Doc) => {
      past.current.push(snap)
      if (past.current.length > 100) past.current.shift()
      future.current = []
      forceRender((n) => n + 1)
    },
    [],
  )

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(docRef.current)
    apply(prev)
    scheduleSave()
    forceRender((n) => n + 1)
  }, [apply, scheduleSave])

  const redo = useCallback(() => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(docRef.current)
    apply(next)
    scheduleSave()
    forceRender((n) => n + 1)
  }, [apply, scheduleSave])

  const prepareFiles = useCallback(async (files: FileList | File[]): Promise<ImageMeta[]> => {
    const list = Array.from(files).filter((f) => /image\/(png|jpe?g|webp|gif|bmp)/.test(f.type))
    if (!list.length) return []
    await requestPersistence()
    const metas: ImageMeta[] = []
    for (const file of list) {
      let width = 0
      let height = 0
      try {
        const bitmap = await createImageBitmap(file)
        width = bitmap.width
        height = bitmap.height
        bitmap.close?.()
      } catch {
        width = 0
        height = 0
      }
      const id = uid()
      await putBlob(id, file)
      urls.current.set(id, URL.createObjectURL(file))
      metas.push({ id, fileName: file.name, width, height, status: 'unlabeled', shapes: [], labelIds: [] })
    }
    return metas
  }, [])

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const metas = await prepareFiles(files)
      if (!metas.length) return
      update((d) => {
        if (d.classes.length === 0) d.classes.push(makeClass('object', 0))
        d.activeClassId = d.activeClassId ?? d.classes[0]?.id ?? null
        d.images.push(...metas)
        if (!d.activeId) d.activeId = metas[0].id
      })
      forceRender((n) => n + 1)
    },
    [prepareFiles, update],
  )

  const startProject = useCallback(
    async (files: FileList | File[], type: ProjectType, classNames: string[]) => {
      const metas = await prepareFiles(files)
      if (!metas.length) return
      const classes = classNames
        .map((n) => n.trim())
        .filter(Boolean)
        .filter((n, i, arr) => arr.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i)
        .map((n, i) => makeClass(n, i))
      const next: Doc = {
        ...emptyDoc(),
        name: 'untitled-dataset',
        type,
        classes,
        images: metas,
        activeId: metas[0].id,
        activeClassId: classes[0]?.id ?? null,
      }
      past.current = []
      future.current = []
      apply(next)
      scheduleSave()
      forceRender((n) => n + 1)
    },
    [prepareFiles, apply, scheduleSave],
  )

  const toggleLabel = useCallback(
    (classId: string) => {
      update((d) => {
        const img = d.images.find((i) => i.id === d.activeId)
        if (!img) return
        const has = img.labelIds.includes(classId)
        img.labelIds = has ? img.labelIds.filter((id) => id !== classId) : [...img.labelIds, classId]
        img.status = img.labelIds.length ? 'done' : 'unlabeled'
      })
    },
    [update],
  )

  const setActive = useCallback(
    (id: string) => {
      update((d) => {
        d.activeId = id
      }, false)
    },
    [update],
  )

  const setStatus = useCallback(
    (status: ImageStatus) => {
      update((d) => {
        const img = d.images.find((i) => i.id === d.activeId)
        if (img) img.status = status
      })
    },
    [update],
  )

  const setActiveClass = useCallback(
    (id: string) => {
      update((d) => {
        d.activeClassId = id
      }, false)
    },
    [update],
  )

  const addClass = useCallback(
    (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      update((d) => {
        const lower = trimmed.toLowerCase()
        if (d.classes.some((c) => c.name.toLowerCase() === lower)) return
        const cls = makeClass(trimmed, d.classes.length)
        d.classes.push(cls)
        d.activeClassId = cls.id
      })
    },
    [update],
  )

  const renameClass = useCallback(
    (id: string, name: string) => {
      update((d) => {
        const c = d.classes.find((x) => x.id === id)
        if (c) c.name = name
      })
    },
    [update],
  )

  const removeClass = useCallback(
    (id: string) => {
      update((d) => {
        d.classes = d.classes.filter((c) => c.id !== id)
        for (const img of d.images) img.shapes = img.shapes.filter((s) => s.classId !== id)
        if (d.activeClassId === id) d.activeClassId = d.classes[0]?.id ?? null
      })
    },
    [update],
  )

  const deleteImage = useCallback(
    (id: string) => {
      update((d) => {
        d.images = d.images.filter((i) => i.id !== id)
        if (d.activeId === id) d.activeId = d.images[0]?.id ?? null
      })
      const url = urls.current.get(id)
      if (url) URL.revokeObjectURL(url)
      urls.current.delete(id)
    },
    [update],
  )

  const reset = useCallback(async () => {
    past.current = []
    future.current = []
    for (const url of urls.current.values()) URL.revokeObjectURL(url)
    urls.current.clear()
    await clearAll()
    apply(emptyDoc())
    setImageEl(null)
  }, [apply])

  const thumbUrl = useCallback((id: string) => urls.current.get(id), [])

  const getBlobById = useCallback((id: string) => getBlob(id), [])

  const reloadImage = useCallback(() => {
    if (imageTimer.current) window.clearTimeout(imageTimer.current)
    imageTimer.current = window.setTimeout(() => forceRender((n) => n + 1), 0)
  }, [])

  return {
    doc,
    ready,
    saveState,
    saveLabel,
    imageEl,
    activeImage,
    addFiles,
    startProject,
    toggleLabel,
    update,
    pushSnapshot,
    snapshot,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    setActive,
    setStatus,
    setActiveClass,
    addClass,
    renameClass,
    removeClass,
    deleteImage,
    reset,
    thumbUrl,
    getBlobById,
    reloadImage,
  }
}

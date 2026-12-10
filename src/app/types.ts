export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; w: number; h: number }

export type ClassDef = { id: string; name: string; color: string }

export type ShapeType = 'rect' | 'polygon'

export type Shape = {
  id: string
  classId: string
  type: ShapeType
  rect?: Rect
  points?: Point[]
}

export type ImageStatus = 'unlabeled' | 'done' | 'review' | 'empty'

export type ImageMeta = {
  id: string
  fileName: string
  width: number
  height: number
  status: ImageStatus
  shapes: Shape[]
  /** class ids assigned to the whole image (classification projects) */
  labelIds: string[]
}

export type ProjectType = 'detection' | 'classification'

export type Doc = {
  version: number
  name: string
  type: ProjectType
  classes: ClassDef[]
  images: ImageMeta[]
  activeId: string | null
  activeClassId: string | null
}

export type Tool = 'select' | 'rect' | 'polygon'

export const PALETTE = [
  '#2af598', '#009efd', '#ffb21d', '#ff5c8a', '#a879ff',
  '#00d4bb', '#ff8a3d', '#7ee787', '#4d9fff', '#f778ba',
]

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)

export function emptyDoc(): Doc {
  return {
    version: 2,
    name: 'untitled-dataset',
    type: 'detection',
    classes: [],
    images: [],
    activeId: null,
    activeClassId: null,
  }
}

/** Brings older saved projects up to the current shape. */
export function normalizeDoc(input: Partial<Doc> | null): Doc {
  const base = emptyDoc()
  if (!input) return base
  return {
    ...base,
    ...input,
    version: 2,
    type: input.type === 'classification' ? 'classification' : 'detection',
    classes: input.classes ?? [],
    images: (input.images ?? []).map((img) => ({
      ...img,
      shapes: img.shapes ?? [],
      labelIds: img.labelIds ?? [],
      status: img.status ?? 'unlabeled',
    })),
  }
}

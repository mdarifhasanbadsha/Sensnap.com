import type { Doc, ImageMeta, Shape } from '../types'
import { createZip, download, type ZipEntry } from './zip'

const bboxOf = (s: Shape): number[] => {
  if (s.type === 'rect' && s.rect) return [s.rect.x, s.rect.y, s.rect.w, s.rect.h]
  const pts = s.points ?? []
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y]
}

export function toCoco(doc: Doc): string {
  const categories = doc.classes.map((c, i) => ({ id: i + 1, name: c.name, supercategory: 'none' }))
  const classIndex = new Map(doc.classes.map((c, i) => [c.id, i + 1]))

  const images = doc.images.map((img, i) => ({
    id: i + 1,
    file_name: img.fileName,
    width: img.width,
    height: img.height,
    sensnap_status: img.status,
  }))

  let annId = 1
  const annotations = doc.images.flatMap((img, i) =>
    img.shapes
      .filter((s) => classIndex.has(s.classId))
      .map((s) => {
        const bbox = bboxOf(s)
        const segmentation =
          s.type === 'polygon' && s.points ? [s.points.flatMap((p) => [p.x, p.y])] : []
        const area = s.type === 'polygon' && s.points ? Math.abs(areaOf(s.points)) : bbox[2] * bbox[3]
        return {
          id: annId++,
          image_id: i + 1,
          category_id: classIndex.get(s.classId)!,
          bbox: bbox.map((n) => Math.round(n * 100) / 100),
          area: Math.round(area * 100) / 100,
          segmentation,
          iscrowd: 0,
        }
      }),
  )

  return JSON.stringify(
    {
      info: {
        description: doc.name,
        version: '1.0',
        year: new Date().getFullYear(),
        date_created: new Date().toISOString(),
        contributor: 'Sensnap',
      },
      licenses: [],
      images,
      annotations,
      categories,
    },
    null,
    2,
  )
}

function areaOf(pts: { x: number; y: number }[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

export async function exportCoco(doc: Doc): Promise<void> {
  download(new Blob([toCoco(doc)], { type: 'application/json' }), `${doc.name || 'dataset'}-coco.json`)
}

export function toCsv(doc: Doc): string {
  const cls = new Map(doc.classes.map((c) => [c.id, c.name]))

  if (doc.type === 'classification') {
    const rows = ['image_name,labels']
    for (const img of doc.images) {
      const names = img.labelIds.map((id) => cls.get(id)).filter(Boolean)
      rows.push(`${img.fileName},"${names.join(';')}"`)
    }
    return rows.join('\n')
  }

  const rows = ['label_name,bbox_x,bbox_y,bbox_width,bbox_height,image_name,image_width,image_height']
  for (const img of doc.images) {
    for (const s of img.shapes) {
      const [x, y, w, h] = bboxOf(s)
      rows.push(
        [cls.get(s.classId) ?? '', Math.round(x), Math.round(y), Math.round(w), Math.round(h), img.fileName, img.width, img.height].join(
          ',',
        ),
      )
    }
  }
  return rows.join('\n')
}

export function exportCsv(doc: Doc): void {
  download(new Blob([toCsv(doc)], { type: 'text/csv' }), `${doc.name || 'dataset'}.csv`)
}

export async function exportYolo(doc: Doc, getBlob: (id: string) => Promise<Blob | null>): Promise<void> {
  const entries: ZipEntry[] = []
  const encoder = new TextEncoder()
  const classIndex = new Map(doc.classes.map((c, i) => [c.id, i]))
  const names = doc.classes.map((c) => c.name)

  entries.push({
    name: 'data.yaml',
    data: encoder.encode(
      [
        `path: .`,
        `train: images`,
        `val: images`,
        `nc: ${names.length}`,
        `names:`,
        ...names.map((n, i) => `  ${i}: ${n}`),
        '',
      ].join('\n'),
    ),
  })
  entries.push({ name: 'classes.txt', data: encoder.encode(names.join('\n') + '\n') })

  for (const img of doc.images) {
    const lines = img.shapes
      .filter((s) => classIndex.has(s.classId))
      .map((s) => {
        const [x, y, w, h] = bboxOf(s)
        const cx = (x + w / 2) / img.width
        const cy = (y + h / 2) / img.height
        const nw = w / img.width
        const nh = h / img.height
        const f = (n: number) => Math.max(0, Math.min(1, n)).toFixed(6)
        return `${classIndex.get(s.classId)} ${f(cx)} ${f(cy)} ${f(nw)} ${f(nh)}`
      })
    const base = img.fileName.replace(/\.[^.]+$/, '')
    if (lines.length) entries.push({ name: `labels/${base}.txt`, data: encoder.encode(lines.join('\n') + '\n') })

    const blob = await getBlob(img.id)
    if (blob) {
      // only include the image when it is small enough to keep the zip sane
      if (blob.size < 8_000_000) {
        entries.push({ name: `images/${img.fileName}`, data: new Uint8Array(await blob.arrayBuffer()) })
      }
    }
  }

  const manifest = {
    tool: 'Sensnap',
    version: '0.2.0',
    exported: new Date().toISOString(),
    format: 'yolo',
    images: doc.images.length,
    annotations: doc.images.reduce((n, i) => n + i.shapes.length, 0),
    classes: names,
  }
  entries.push({ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) })

  download(createZip(entries), `${doc.name || 'dataset'}-yolo.zip`)
}

export function imageStats(img: ImageMeta): number {
  return img.shapes.length
}

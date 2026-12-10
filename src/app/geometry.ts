import type { Point, Rect, Shape } from './types'

export type View = { scale: number; tx: number; ty: number }

/** Zoom is relative to the fitted view: 1 = fit, 4 = 400 % of fit (same as make-sense). */
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
export const ZOOM_STEP = 0.1
/** Padding around the image when fitting (6 % of the shorter axis). */
const FIT_PADDING = 0.94

export function fitScale(imgW: number, imgH: number, cw: number, ch: number): number {
  if (!imgW || !imgH || !cw || !ch) return 1
  return Math.min(cw / imgW, ch / imgH, 1) * FIT_PADDING
}

export function fitView(imgW: number, imgH: number, cw: number, ch: number): View {
  if (!imgW || !imgH || !cw || !ch) return { scale: 1, tx: 0, ty: 0 }
  const scale = fitScale(imgW, imgH, cw, ch)
  return {
    scale,
    tx: (cw - imgW * scale) / 2,
    ty: (ch - imgH * scale) / 2,
  }
}

/**
 * Keeps the image inside the viewport: never shows the background past an edge,
 * and centres the axis where the image is smaller than the canvas.
 */
export function clampView(v: View, imgW: number, imgH: number, cw: number, ch: number): View {
  const w = imgW * v.scale
  const h = imgH * v.scale
  const tx = w <= cw ? (cw - w) / 2 : Math.min(0, Math.max(cw - w, v.tx))
  const ty = h <= ch ? (ch - h) / 2 : Math.min(0, Math.max(ch - h, v.ty))
  return { scale: v.scale, tx, ty }
}

export const toScreen = (v: View, p: Point): Point => ({
  x: p.x * v.scale + v.tx,
  y: p.y * v.scale + v.ty,
})

export const toImage = (v: View, x: number, y: number): Point => ({
  x: (x - v.tx) / v.scale,
  y: (y - v.ty) / v.scale,
})

/**
 * Zooms so that `zoom` is a multiplier on the fitted view (make-sense semantics:
 * 1 = fit, 4 = 400 % of fit). Anchored on a canvas point, then clamped to the image.
 */
export function zoomView(
  zoom: number,
  base: number,
  anchorX: number,
  anchorY: number,
  v: View,
  imgW: number,
  imgH: number,
  cw: number,
  ch: number,
): View {
  const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
  const scale = base * nextZoom
  if (Math.abs(scale - v.scale) < 1e-6) return v
  const k = scale / v.scale
  const next = { scale, tx: anchorX - (anchorX - v.tx) * k, ty: anchorY - (anchorY - v.ty) * k }
  return clampView(next, imgW, imgH, cw, ch)
}

export function rectFromCorners(a: Point, b: Point): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

export const rectCorners = (r: Rect): Point[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
]

export function pointInRect(p: Point, r: Rect, pad = 0): boolean {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad
}

export function pointInPolygon(p: Point, pts: Point[]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = dx * dx + dy * dy
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** True when the point is inside the shape or within `tol` image-pixels of its outline. */
export function hitShape(shape: Shape, p: Point, tol: number): boolean {
  if (shape.type === 'rect' && shape.rect) {
    const r = shape.rect
    if (pointInRect(p, r, tol)) return true
    const edges = rectCorners(r)
    for (let i = 0; i < 4; i++) {
      if (distToSegment(p, edges[i], edges[(i + 1) % 4]) <= tol) return true
    }
    return false
  }
  if (shape.type === 'polygon' && shape.points) {
    if (pointInPolygon(p, shape.points)) return true
    const pts = shape.points
    for (let i = 0; i < pts.length; i++) {
      if (distToSegment(p, pts[i], pts[(i + 1) % pts.length]) <= tol) return true
    }
    return false
  }
  return false
}

export function nearestCorner(r: Rect, p: Point, tol: number): number {
  const cs = rectCorners(r)
  for (let i = 0; i < cs.length; i++) {
    if (Math.hypot(p.x - cs[i].x, p.y - cs[i].y) <= tol) return i
  }
  return -1
}

export function nearestVertex(pts: Point[], p: Point, tol: number): number {
  for (let i = 0; i < pts.length; i++) {
    if (Math.hypot(p.x - pts[i].x, p.y - pts[i].y) <= tol) return i
  }
  return -1
}

export function nudgeRect(r: Rect, corner: number, p: Point): Rect {
  const x2 = r.x + r.w
  const y2 = r.y + r.h
  switch (corner) {
    case 0:
      return { x: Math.min(p.x, x2 - 1), y: Math.min(p.y, y2 - 1), w: Math.abs(x2 - p.x), h: Math.abs(y2 - p.y) }
    case 1:
      return { x: Math.min(r.x, p.x - 1), y: Math.min(p.y, y2 - 1), w: Math.abs(p.x - r.x), h: Math.abs(y2 - p.y) }
    case 2:
      return { x: Math.min(r.x, p.x - 1), y: Math.min(r.y, p.y - 1), w: Math.abs(p.x - r.x), h: Math.abs(p.y - r.y) }
    default:
      return { x: Math.min(p.x, x2 - 1), y: Math.min(r.y, p.y - 1), w: Math.abs(x2 - p.x), h: Math.abs(p.y - r.y) }
  }
}

export function clampPoint(p: Point, w: number, h: number): Point {
  return {
    x: Math.max(0, Math.min(w, p.x)),
    y: Math.max(0, Math.min(h, p.y)),
  }
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  clampPoint,
  clampView,
  fitScale,
  fitView,
  hitShape,
  nearestCorner,
  nearestVertex,
  nudgeRect,
  rectCorners,
  rectFromCorners,
  toImage,
  toScreen,
  zoomAt,
  type View,
} from './geometry'
import type { Doc, ImageMeta, Point, Rect, Shape, Tool } from './types'
import { uid } from './types'

type Props = {
  doc: Doc
  image: HTMLImageElement | null
  meta: ImageMeta | null
  tool: Tool
  selectedId: string | null
  onSelect: (id: string | null) => void
  update: (mutator: (d: Doc) => void, history?: boolean) => void
  pushSnapshot: (snap: Doc) => void
  snapshot: () => Doc
  onCursor: (p: Point | null) => void
  onZoom: (scale: number) => void
  fitSignal: number
}

type Drag =
  | { kind: 'none' }
  | { kind: 'draw'; anchor: Point; current: Point }
  | { kind: 'move'; id: string; start: Point; original: Shape }
  | { kind: 'resize'; id: string; corner: number }
  | { kind: 'vertex'; id: string; index: number }

const HANDLE = 7

export function Canvas(props: Props) {
  const { doc, image, meta, tool, selectedId, onSelect, update, pushSnapshot, snapshot, onCursor, onZoom, fitSignal } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag>({ kind: 'none' })
  const dragSnapshot = useRef<Doc | null>(null)
  const userMoved = useRef(false)

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 })
  const [draftRect, setDraftRect] = useState<Rect | null>(null)
  const [draftPoly, setDraftPoly] = useState<Point[]>([])
  const [hover, setHover] = useState(false)

  const classColor = useCallback(
    (id: string) => doc.classes.find((c) => c.id === id)?.color ?? '#ffffff',
    [doc.classes],
  )
  const className = useCallback(
    (id: string) => doc.classes.find((c) => c.id === id)?.name ?? '',
    [doc.classes],
  )

  /* ------------------------------------------------------------------ geometry */

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      setSize({ w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A new image always starts fitted, even if the previous one was zoomed by hand.
  useEffect(() => {
    userMoved.current = false
  }, [meta?.id])

  useEffect(() => {
    if (!image || !meta) return
    if (size.w < 40 || size.h < 40) return
    // While the user has not zoomed by hand, keep the view fitted. This covers the
    // first layout pass (canvas still 0×0 or tiny), panel resizes and image changes.
    if (userMoved.current) {
      // Layout changed while zoomed: re-clamp so no empty space appears at the edges.
      setView((v) => clampView(v, image.naturalWidth, image.naturalHeight, size.w, size.h))
      return
    }
    setView(fitView(image.naturalWidth, image.naturalHeight, size.w, size.h))
  }, [image, meta, size])

  useEffect(() => {
    if (!image || !meta || size.w < 40 || size.h < 40) return
    userMoved.current = false
    setView(fitView(image.naturalWidth, image.naturalHeight, size.w, size.h))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal])

  useEffect(() => {
    onZoom(view.scale)
  }, [view.scale, onZoom])

  /* -------------------------------------------------------------------- render */

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !size.w || !size.h) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(size.w * dpr)
    canvas.height = Math.round(size.h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, size.h)

    // image
    if (image) {
      ctx.imageSmoothingEnabled = view.scale < 2
      ctx.drawImage(image, view.tx, view.ty, image.naturalWidth * view.scale, image.naturalHeight * view.scale)
    }

    const shapes = meta?.shapes ?? []
    const zoomScale = Math.max(0.6, Math.min(1, 1 / Math.sqrt(view.scale)))

    for (const s of shapes) {
      const color = classColor(s.classId)
      const isSelected = s.id === selectedId
      ctx.save()
      ctx.lineWidth = isSelected ? 2.5 : 2
      ctx.strokeStyle = color
      ctx.fillStyle = hexA(color, 0.14)
      ctx.setLineDash([])

      if (s.type === 'rect' && s.rect) {
        const a = toScreen(view, { x: s.rect.x, y: s.rect.y })
        ctx.fillRect(a.x, a.y, s.rect.w * view.scale, s.rect.h * view.scale)
        ctx.strokeRect(a.x, a.y, s.rect.w * view.scale, s.rect.h * view.scale)
        drawLabel(ctx, className(s.classId), a.x, a.y, color, zoomScale)
        if (isSelected) {
          ctx.setLineDash([4, 3])
          ctx.strokeRect(a.x - 3, a.y - 3, s.rect.w * view.scale + 6, s.rect.h * view.scale + 6)
          ctx.setLineDash([])
          for (const c of rectCorners(s.rect)) {
            const p = toScreen(view, c)
            ctx.fillStyle = '#0a0c10'
            ctx.fillRect(p.x - HANDLE / 2, p.y - HANDLE / 2, HANDLE, HANDLE)
            ctx.strokeRect(p.x - HANDLE / 2, p.y - HANDLE / 2, HANDLE, HANDLE)
          }
        }
      } else if (s.type === 'polygon' && s.points) {
        ctx.beginPath()
        s.points.forEach((p, i) => {
          const sp = toScreen(view, p)
          if (i === 0) ctx.moveTo(sp.x, sp.y)
          else ctx.lineTo(sp.x, sp.y)
        })
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
        const first = toScreen(view, s.points[0])
        drawLabel(ctx, className(s.classId), first.x, first.y, color, zoomScale)
        if (isSelected) {
          ctx.fillStyle = '#0a0c10'
          for (const p of s.points) {
            const sp = toScreen(view, p)
            ctx.fillRect(sp.x - HANDLE / 2, sp.y - HANDLE / 2, HANDLE, HANDLE)
            ctx.strokeRect(sp.x - HANDLE / 2, sp.y - HANDLE / 2, HANDLE, HANDLE)
          }
        }
      }
      ctx.restore()
    }

    // drafts
    ctx.save()
    ctx.strokeStyle = '#ffffff'
    ctx.setLineDash([5, 4])
    ctx.lineWidth = 1.5
    if (draftRect) {
      const a = toScreen(view, { x: draftRect.x, y: draftRect.y })
      ctx.strokeRect(a.x, a.y, draftRect.w * view.scale, draftRect.h * view.scale)
    }
    if (draftPoly.length) {
      ctx.beginPath()
      draftPoly.forEach((p, i) => {
        const sp = toScreen(view, p)
        if (i === 0) ctx.moveTo(sp.x, sp.y)
        else ctx.lineTo(sp.x, sp.y)
      })
      ctx.stroke()
      for (const p of draftPoly) {
        const sp = toScreen(view, p)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(sp.x - 3, sp.y - 3, 6, 6)
      }
    }
    ctx.restore()
  }, [doc, meta, image, view, size, selectedId, draftRect, draftPoly, classColor, className])

  /* ------------------------------------------------------------------- pointer */

  const pointOf = (e: React.PointerEvent | React.MouseEvent | React.WheelEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const imgPoint = (e: React.PointerEvent | React.MouseEvent): Point => {
    const p = pointOf(e)
    return toImage(view, p.x, p.y)
  }

  const tol = 8 / Math.max(view.scale, 0.0001)

  const onPointerDown = (e: React.PointerEvent) => {
    if (!meta) return
    const p = imgPoint(e)
    try {
      canvasRef.current?.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic pointers (automated tests) cannot be captured */
    }

    if (tool === 'rect') {
      const anchor = clampPoint(p, meta.width, meta.height)
      drag.current = { kind: 'draw', anchor, current: anchor }
      setDraftRect({ x: p.x, y: p.y, w: 0, h: 0 })
      return
    }

    if (tool === 'polygon') {
      const cp = clampPoint(p, meta.width, meta.height)
      setDraftPoly((prev) => (prev.length > 2 && near(prev[0], cp, tol) ? prev : [...prev, cp]))
      return
    }

    // select tool
    const selected = meta.shapes.find((s) => s.id === selectedId)
    if (selected?.type === 'rect' && selected.rect) {
      const corner = nearestCorner(selected.rect, p, tol)
      if (corner >= 0) {
        dragSnapshot.current = snapshot()
        drag.current = { kind: 'resize', id: selected.id, corner }
        return
      }
    }
    if (selected?.type === 'polygon' && selected.points) {
      const vi = nearestVertex(selected.points, p, tol)
      if (vi >= 0) {
        dragSnapshot.current = snapshot()
        drag.current = { kind: 'vertex', id: selected.id, index: vi }
        return
      }
    }
    const hit = [...meta.shapes].reverse().find((s) => hitShape(s, p, tol))
    if (hit) {
      onSelect(hit.id)
      dragSnapshot.current = snapshot()
      drag.current = { kind: 'move', id: hit.id, start: p, original: structuredClone(hit) }
    } else {
      onSelect(null)
      drag.current = { kind: 'none' }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = imgPoint(e)
    onCursor(meta ? clampPoint(p, meta.width, meta.height) : null)
    if (!meta) return
    const d = drag.current

    if (d.kind === 'draw') {
      const cur = clampPoint(p, meta.width, meta.height)
      d.current = cur
      setDraftRect(rectFromCorners(d.anchor, cur))
    } else if (d.kind === 'move') {
      const dx = p.x - d.start.x
      const dy = p.y - d.start.y
      update((doc2) => {
        const img = doc2.images.find((i) => i.id === doc2.activeId)
        const s = img?.shapes.find((x) => x.id === d.id)
        if (!s) return
        if (s.type === 'rect' && d.original.rect) {
          s.rect = { ...d.original.rect, x: d.original.rect.x + dx, y: d.original.rect.y + dy }
        } else if (s.type === 'polygon' && d.original.points) {
          s.points = d.original.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }))
        }
      }, false)
    } else if (d.kind === 'resize') {
      update((doc2) => {
        const img = doc2.images.find((i) => i.id === doc2.activeId)
        const s = img?.shapes.find((x) => x.id === d.id)
        if (s?.rect) s.rect = nudgeRect(s.rect, d.corner, clampPoint(p, meta.width, meta.height))
      }, false)
    } else if (d.kind === 'vertex') {
      update((doc2) => {
        const img = doc2.images.find((i) => i.id === doc2.activeId)
        const s = img?.shapes.find((x) => x.id === d.id)
        if (s?.points?.[d.index]) s.points[d.index] = clampPoint(p, meta.width, meta.height)
      }, false)
    }
  }

  const onPointerUp = () => {
    const d = drag.current
    if (d.kind === 'draw' && meta) {
      const r = rectFromCorners(d.anchor, d.current)
      if (r.w > 2 && r.h > 2 && doc.activeClassId) {
        const shape: Shape = { id: uid(), classId: doc.activeClassId, type: 'rect', rect: r }
        update((doc2) => {
          const img = doc2.images.find((i) => i.id === doc2.activeId)
          img?.shapes.push(shape)
        })
        onSelect(shape.id)
      }
      setDraftRect(null)
    }
    if (d.kind === 'move' || d.kind === 'resize' || d.kind === 'vertex') {
      if (dragSnapshot.current) pushSnapshot(dragSnapshot.current)
      dragSnapshot.current = null
    }
    drag.current = { kind: 'none' }
    canvasRef.current?.releasePointerCapture?.(1)
  }

  const closePolygon = useCallback(() => {
    if (draftPoly.length >= 3 && meta && doc.activeClassId) {
      const shape: Shape = { id: uid(), classId: doc.activeClassId, type: 'polygon', points: draftPoly }
      update((doc2) => {
        const img = doc2.images.find((i) => i.id === doc2.activeId)
        img?.shapes.push(shape)
      })
      onSelect(shape.id)
    }
    setDraftPoly([])
  }, [draftPoly, meta, doc.activeClassId, update, onSelect])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDraftPoly([])
      if (e.key === 'Enter' && draftPoly.length >= 3) {
        e.preventDefault()
        closePolygon()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draftPoly, closePolygon])

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    if (!image || !meta) return
    const p = pointOf(e)
    // 7 %-ish per mouse notch, finer for trackpad deltas; can never zoom out past fit.
    const delta = Math.max(-120, Math.min(120, e.deltaY))
    const factor = Math.exp(-delta * 0.0008)
    userMoved.current = true
    // Functional update: several wheel events can fire in one frame, and each must
    // build on the previous scale instead of overwriting it with a stale value.
    setView((v) => {
      const floor = fitScale(image.naturalWidth, image.naturalHeight, size.w, size.h)
      return zoomAt(v, factor, p.x, p.y, image.naturalWidth, image.naturalHeight, size.w, size.h, floor)
    })
  }

  const onDoubleClick = () => {
    if (tool === 'polygon' && draftPoly.length >= 3) closePolygon()
  }

  // React attaches wheel listeners as passive, so preventDefault() there cannot stop
  // the browser's own Ctrl+wheel page zoom. A manual non-passive listener can.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const stopBrowserZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    }
    el.addEventListener('wheel', stopBrowserZoom, { passive: false })
    return () => el.removeEventListener('wheel', stopBrowserZoom)
  }, [])

  /* --------------------------------------------------------------------- view */

  return (
    <div
      ref={hostRef}
      className="canvas-host"
      style={{ cursor: !meta ? 'default' : tool === 'select' ? (hover ? 'move' : 'default') : 'crosshair' }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <canvas
        ref={canvasRef}
        className="canvas-el"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      {!meta && (
        <div className="canvas-empty">
          <div className="empty-card">
            <div className="empty-icon">⌗</div>
            <h3>Drop images to start</h3>
            <p>PNG, JPG, WebP — they are read locally and never uploaded.</p>
          </div>
        </div>
      )}
      {tool === 'polygon' && draftPoly.length > 0 && (
        <div className="canvas-tip">Click to add points · <b>Enter</b> to close · <b>Esc</b> to cancel</div>
      )}
    </div>
  )
}

function near(a: Point, b: Point, tol: number) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tol
}

function hexA(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r},${g},${b},${alpha})`
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, scale: number) {
  if (!text) return
  ctx.save()
  ctx.font = `${Math.round(11 * scale)}px ui-monospace, Menlo, monospace`
  const w = ctx.measureText(text).width + 10
  const h = 15 * scale
  ctx.fillStyle = color
  ctx.globalAlpha = 0.92
  roundRect(ctx, x, y - h, w, h, 3)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.fillStyle = '#04110c'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + 5, y - h / 2)
  ctx.restore()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

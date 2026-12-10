import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import {
  ZOOM_STEP,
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
  zoomView,
  type View,
} from './geometry'
import type { Doc, ImageMeta, Point, Rect, Shape, Tool } from './types'
import { uid } from './types'

export type CanvasHandle = {
  zoomIn: () => void
  zoomOut: () => void
  fit: () => void
}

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
  onZoom: (zoom: number) => void
}

type Drag =
  | { kind: 'none' }
  | { kind: 'draw'; anchor: Point; current: Point }
  | { kind: 'pan'; startX: number; startY: number; tx: number; ty: number }
  | { kind: 'move'; id: string; start: Point; original: Shape }
  | { kind: 'resize'; id: string; corner: number }
  | { kind: 'vertex'; id: string; index: number }

const HANDLE = 7

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(props, ref) {
  const { doc, image, meta, tool, selectedId, onSelect, update, pushSnapshot, snapshot, onCursor, onZoom } = props

  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag>({ kind: 'none' })
  const dragSnapshot = useRef<Doc | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const dragged = useRef(false)

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 })
  const [draftRect, setDraftRect] = useState<Rect | null>(null)
  const [draftPoly, setDraftPoly] = useState<Point[]>([])
  const [hover, setHover] = useState(false)
  const [tagMenu, setTagMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  const colorOf = useCallback((id: string) => doc.classes.find((c) => c.id === id)?.color ?? '#ffffff', [doc.classes])
  const nameOf = useCallback((id: string) => doc.classes.find((c) => c.id === id)?.name ?? '', [doc.classes])

  const base = meta && size.w > 0 ? fitScale(meta.width, meta.height, size.w, size.h) : 1
  const zoom = base > 0 ? view.scale / base : 1

  /* ------------------------------------------------------------------ layout */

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

  /* -------------------------------------------------------------------- zoom */

  const applyFit = useCallback(() => {
    if (!image || !meta || size.w < 40 || size.h < 40) return
    setView(fitView(image.naturalWidth, image.naturalHeight, size.w, size.h))
  }, [image, meta, size])

  // New image, or a settled layout, always starts fitted.
  useEffect(() => {
    applyFit()
  }, [applyFit, meta?.id])

  useEffect(() => {
    if (!image || !meta || size.w < 40 || size.h < 40) return
    setView((v) => clampView(v, image.naturalWidth, image.naturalHeight, size.w, size.h))
  }, [size, image, meta])

  useEffect(() => {
    onZoom(zoom)
  }, [zoom, onZoom])

  // Relative zoom: several wheel events can land in one frame, so each step reads the
  // latest view from the updater instead of a possibly stale render value.
  const zoomStep = useCallback(
    (steps: number, ax: number, ay: number) => {
      if (!image || !meta || size.w < 40 || size.h < 40) return
      setView((v) => {
        const currentZoom = base > 0 ? v.scale / base : 1
        return zoomView(currentZoom + steps, base, ax, ay, v, image.naturalWidth, image.naturalHeight, size.w, size.h)
      })
    },
    [image, meta, size, base],
  )

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomStep(ZOOM_STEP, size.w / 2, size.h / 2),
      zoomOut: () => zoomStep(-ZOOM_STEP, size.w / 2, size.h / 2),
      fit: () => applyFit(),
    }),
    [zoomStep, applyFit, size],
  )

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

    if (image) {
      ctx.imageSmoothingEnabled = view.scale < 2
      ctx.drawImage(image, view.tx, view.ty, image.naturalWidth * view.scale, image.naturalHeight * view.scale)
    }

    const shapes = meta?.shapes ?? []

    for (const s of shapes) {
      const color = colorOf(s.classId)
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
  }, [doc, meta, image, view, size, selectedId, draftRect, draftPoly, colorOf, nameOf, zoom])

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
    setTagMenu(null)
    const p = imgPoint(e)
    const screen = pointOf(e)
    try {
      canvasRef.current?.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic pointers (automated tests) cannot be captured */
    }

    // Panning: middle mouse, Space+drag, or dragging empty space with the select tool.
    const wantsPan = e.button === 1 || e.button === 2 || spaceHeld
    if (wantsPan) {
      drag.current = { kind: 'pan', startX: screen.x, startY: screen.y, tx: view.tx, ty: view.ty }
      return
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
      // Empty space: pan the image; a click without movement clears the selection.
      dragged.current = false
      drag.current = { kind: 'pan', startX: screen.x, startY: screen.y, tx: view.tx, ty: view.ty }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = imgPoint(e)
    const screen = pointOf(e)
    onCursor(meta ? clampPoint(p, meta.width, meta.height) : null)
    if (!meta) return
    const d = drag.current

    if (d.kind === 'pan' && image) {
      const dx = screen.x - d.startX
      const dy = screen.y - d.startY
      if (Math.abs(dx) + Math.abs(dy) > 3) dragged.current = true
      setView((v) =>
        clampView(
          { scale: v.scale, tx: d.tx + dx, ty: d.ty + dy },
          image.naturalWidth,
          image.naturalHeight,
          size.w,
          size.h,
        ),
      )
      return
    }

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
    if (d.kind === 'pan' && !dragged.current) onSelect(null)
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
    // Continuous, exponential zoom: a mouse notch (~100) ≈ 11 %, trackpad deltas are fine-grained.
    const factor = Math.exp(-e.deltaY * 0.0012)
    setView((v) => {
      const currentZoom = base > 0 ? v.scale / base : 1
      return zoomView(currentZoom * factor, base, p.x, p.y, v, image.naturalWidth, image.naturalHeight, size.w, size.h)
    })
  }

  // Space toggles a temporary pan mode (like a hand tool), without hijacking typing.
  useEffect(() => {
    const isTextInput = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    }
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTextInput(e.target)) return
      e.preventDefault()
      setSpaceHeld(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      setSpaceHeld(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // React wheel listeners are passive; this non-passive one stops browser page zoom.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const stopBrowserZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    }
    el.addEventListener('wheel', stopBrowserZoom, { passive: false })
    return () => el.removeEventListener('wheel', stopBrowserZoom)
  }, [])

  const onDoubleClick = () => {
    if (tool === 'polygon' && draftPoly.length >= 3) closePolygon()
  }

  useEffect(() => {
    if (!tagMenu) return
    const close = () => setTagMenu(null)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [tagMenu])

  const tags = (meta?.shapes ?? []).map((s) => {
    const anchor = s.type === 'rect' && s.rect ? { x: s.rect.x, y: s.rect.y } : s.points?.[0] ?? { x: 0, y: 0 }
    const p = toScreen(view, anchor)
    return { shape: s, x: p.x, y: p.y - 18, color: colorOf(s.classId), name: nameOf(s.classId) }
  })

  return (
    <div
      ref={hostRef}
      className="canvas-host"
      style={{
        cursor: !meta
          ? 'default'
          : spaceHeld
            ? 'grab'
            : tool === 'select'
              ? hover
                ? 'grab'
                : 'default'
              : 'crosshair',
      }}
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

      <div className="tag-layer">
        {tags.map((t) => (
          <button
            key={t.shape.id}
            className={t.shape.id === selectedId ? 'shape-tag on' : 'shape-tag'}
            style={{ left: t.x, top: t.y, background: t.color }}
            onPointerDown={(e) => {
              e.stopPropagation()
              onSelect(t.shape.id)
              setTagMenu({ id: t.shape.id, x: t.x, y: t.y + 16 })
            }}
            title="Change label"
          >
            {t.name || 'unlabeled'}
            <span className="tag-caret">▾</span>
          </button>
        ))}
      </div>

      {tagMenu && (
        <div
          className="tag-menu"
          style={{
            left: Math.min(tagMenu.x, Math.max(8, size.w - 190)),
            top: Math.min(tagMenu.y, Math.max(8, size.h - 40 - doc.classes.length * 30)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {doc.classes.map((c, i) => (
            <button
              key={c.id}
              className="tag-option"
              onClick={() => {
                update((doc2) => {
                  const img = doc2.images.find((i2) => i2.id === doc2.activeId)
                  const s = img?.shapes.find((x) => x.id === tagMenu.id)
                  if (s) s.classId = c.id
                })
                setTagMenu(null)
              }}
            >
              <span className="swatch" style={{ background: c.color }} />
              {c.name}
              <kbd>{i < 9 ? i + 1 : ''}</kbd>
            </button>
          ))}
        </div>
      )}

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
        <div className="canvas-tip">
          Click to add points · <b>Enter</b> to close · <b>Esc</b> to cancel
        </div>
      )}
    </div>
  )
})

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

import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, type CanvasHandle } from './Canvas'
import { StartScreen } from './StartScreen'
import { useBlockBrowserZoom } from './useBlockBrowserZoom'
import { useEditor } from './useEditor'
import { exportCoco, exportCsv, exportYolo } from './io/export'
import type { ImageStatus, Point, Tool } from './types'

const STATUSES: Array<{ id: ImageStatus; label: string }> = [
  { id: 'unlabeled', label: 'Unlabeled' },
  { id: 'done', label: 'Done' },
  { id: 'review', label: 'Review' },
  { id: 'empty', label: 'Empty' },
]

export function App() {
  const ed = useEditor()
  useBlockBrowserZoom()
  const [tool, setTool] = useState<Tool>('rect')
  const [selected, setSelected] = useState<string | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [zoom, setZoom] = useState(1)
  const [menu, setMenu] = useState(false)
  const [newClass, setNewClass] = useState('')
  const canvasRef = useRef<CanvasHandle>(null)
  const [dragging, setDragging] = useState(false)
  const [help, setHelp] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const { doc, activeImage } = ed
  const isClassification = doc.type === 'classification'
  const activeId = doc.activeId
  const shapes = activeImage?.shapes ?? []

  const gotoIndex = useCallback(
    (index: number) => {
      const next = doc.images[index]
      if (next) {
        ed.setActive(next.id)
        setSelected(null)
      }
    },
    [doc.images, ed],
  )

  const gotoNextUnlabeled = useCallback(() => {
    const startIndex = doc.images.findIndex((i) => i.id === activeId)
    const order = [...doc.images.slice(startIndex + 1), ...doc.images.slice(0, Math.max(0, startIndex + 1))]
    const found = order.find((i) => i.shapes.length === 0 && i.status !== 'empty')
    if (found) {
      ed.setActive(found.id)
      setSelected(null)
    }
  }, [doc.images, activeId, ed])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return

      const mod = e.ctrlKey || e.metaKey

      if (mod && (e.key === '+' || e.key === '=')) {
        e.preventDefault()
        canvasRef.current?.zoomIn()
        return
      }
      if (mod && (e.key === '-' || e.key === '_')) {
        e.preventDefault()
        canvasRef.current?.zoomOut()
        return
      }

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) ed.redo()
        else ed.undo()
        return
      }
      if (e.key === '?') {
        setHelp((v) => !v)
        return
      }
      if (help && e.key === 'Escape') {
        setHelp(false)
        return
      }

      switch (e.key) {
        case 'v':
        case 'V':
          setTool('select')
          return
        case 'r':
        case 'R':
          setTool('rect')
          return
        case 'p':
        case 'P':
          setTool('polygon')
          return
        case 'f':
        case 'F':
          canvasRef.current?.fit()
          return
        case 'ArrowRight':
          e.preventDefault()
          gotoIndex(doc.images.findIndex((i) => i.id === activeId) + 1)
          return
        case 'ArrowLeft':
          e.preventDefault()
          gotoIndex(doc.images.findIndex((i) => i.id === activeId) - 1)
          return
        case 'Tab':
          e.preventDefault()
          gotoNextUnlabeled()
          return
        case 'Delete':
        case 'Backspace':
          if (selected) {
            e.preventDefault()
            ed.update((d) => {
              const img = d.images.find((i) => i.id === d.activeId)
              if (img) img.shapes = img.shapes.filter((s) => s.id !== selected)
            })
            setSelected(null)
          }
          return
        case 'Enter': {
          if (tool === 'polygon') return // handled by the canvas
          const img = doc.images.find((i) => i.id === activeId)
          if (!img) return
          ed.update((d) => {
            const target = d.images.find((i) => i.id === d.activeId)
            if (target) target.status = target.shapes.length ? 'done' : 'empty'
          })
          const index = doc.images.findIndex((i) => i.id === activeId)
          gotoIndex(index + 1)
          return
        }
        default:
          break
      }

      const num = Number(e.key)
      if (num >= 1 && num <= 9) {
        const cls = doc.classes[num - 1]
        if (!cls) return
        if (doc.type === 'classification') {
          ed.toggleLabel(cls.id)
        } else if (selected) {
          // Same as make-sense: a digit re-labels the selected shape.
          ed.update((d) => {
            const img = d.images.find((i) => i.id === d.activeId)
            const s = img?.shapes.find((x) => x.id === selected)
            if (s) s.classId = cls.id
          })
        } else {
          ed.setActiveClass(cls.id)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [doc, activeId, selected, help, tool, ed, gotoIndex, gotoNextUnlabeled])

  /* ---------------------------------------------------------------- file intake */

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files?.length) await ed.addFiles(e.dataTransfer.files)
  }

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) await ed.addFiles(e.target.files)
    e.target.value = ''
  }

  const progress = (() => {
    if (!doc.images.length) return 0
    const done = doc.images.filter((i) => i.status === 'done' || i.status === 'empty').length
    return Math.round((done / doc.images.length) * 100)
  })()

  const index = doc.images.findIndex((i) => i.id === activeId)

  /* -------------------------------------------------------------------- export */

  const doExport = async (kind: 'coco' | 'yolo' | 'csv') => {
    setMenu(false)
    if (kind === 'coco') await exportCoco(doc)
    if (kind === 'csv') exportCsv(doc)
    if (kind === 'yolo') await exportYolo(doc, ed.getBlobById)
  }

  if (!ed.ready) return <div className="splash">Loading…</div>
  if (!doc.images.length) return <StartScreen onStart={ed.startProject} />

  return (
    <div
      className={dragging ? 'shell drag' : 'shell'}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="topbar">
        <a className="brand" href="../">
          <span className="mark">S</span> Sensnap
        </a>
        <div className="sep" />
        <div className="menu-wrap">
          <button className="ghost" onClick={() => setMenu((v) => !v)}>
            Actions ▾
          </button>
          {menu && (
            <div className="menu" onMouseLeave={() => setMenu(false)}>
              {doc.type === 'detection' ? (
                <>
                  <button onClick={() => void doExport('coco')}>Export COCO JSON</button>
                  <button onClick={() => void doExport('yolo')}>Export YOLO (.zip)</button>
                </>
              ) : (
                <button onClick={() => void doExport('csv')}>Export labels CSV</button>
              )}
              <button onClick={() => void doExport('csv')}>Export CSV</button>
              <div className="menu-sep" />
              <button onClick={() => fileInput.current?.click()}>Add images…</button>
              <button
                className="danger"
                onClick={() => {
                  setMenu(false)
                  if (confirm('Delete this project and all its annotations?')) void ed.reset()
                }}
              >
                New project
              </button>
            </div>
          )}
        </div>
        <div className="project">
          <span className="muted">Project</span>
          <input
            value={doc.name}
            spellCheck={false}
            onChange={(e) =>
              ed.update((d) => {
                d.name = e.target.value
              }, false)
            }
          />
        </div>
        <div className="right">
          <span className={ed.saveState === 'saving' ? 'pill saving' : 'pill'}>
            {ed.saveState === 'saving' ? 'Saving…' : ed.saveLabel ? `Saved ${ed.saveLabel}` : 'Autosave on'}
          </span>
          <button className="ghost" onClick={() => fileInput.current?.click()}>
            Add images
          </button>
          <button className="primary" onClick={() => setMenu((v) => !v)}>
            Export
          </button>
        </div>
      </header>

      <div className="body">
        <aside className="rail">
          <div className="rail-head">{doc.images.length} img</div>
          {doc.images.map((img, i) => (
            <div
              key={img.id}
              className={img.id === activeId ? 'thumb active' : 'thumb'}
              onClick={() => {
                ed.setActive(img.id)
                setSelected(null)
              }}
            >
              <img className="thumb-art" src={ed.thumbUrl(img.id)} alt="" draggable={false} />
              <span className="thumb-idx">{i + 1}</span>
              <span className={`thumb-dot s-${img.status}`} />
            </div>
          ))}
          <button className="add" onClick={() => fileInput.current?.click()}>
            +
          </button>
        </aside>

        <main className="canvas-wrap">
          <div className="canvas-toolbar">
            {isClassification ? (
              <span className="mode-tag">Classification · tag the whole image</span>
            ) : (
              (['select', 'rect', 'polygon'] as Tool[]).map((t) => (
                <button key={t} className={tool === t ? 'tool on' : 'tool'} onClick={() => setTool(t)}>
                  {t === 'select' ? 'Select (V)' : t === 'rect' ? 'Rect (R)' : 'Polygon (P)'}
                </button>
              ))
            )}
            <span className="spacer" />
            <button className="ghost" onClick={() => canvasRef.current?.fit()}>
              Fit (F)
            </button>
            <div className="zoombox">
              <button className="zbtn" onClick={() => canvasRef.current?.zoomOut()} title="Zoom out (Ctrl −)">
                −
              </button>
              <span className="zoom">{Math.round(zoom * 100)}%</span>
              <button className="zbtn" onClick={() => canvasRef.current?.zoomIn()} title="Zoom in (Ctrl +)">
                +
              </button>
            </div>
          </div>

          <Canvas
            doc={doc}
            image={ed.imageEl}
            meta={activeImage}
            tool={isClassification ? 'select' : tool}
            selectedId={selected}
            onSelect={setSelected}
            update={ed.update}
            pushSnapshot={ed.pushSnapshot}
            snapshot={ed.snapshot}
            onCursor={setCursor}
            onZoom={setZoom}
            ref={canvasRef}
          />

          <button
            className="nav-arrow left"
            onClick={() => gotoIndex(index - 1)}
            disabled={index <= 0}
            title="Previous image (←)"
            aria-label="Previous image"
          >
            ‹
          </button>
          <button
            className="nav-arrow right"
            onClick={() => gotoIndex(index + 1)}
            disabled={index < 0 || index >= doc.images.length - 1}
            title="Next image (→)"
            aria-label="Next image"
          >
            ›
          </button>

          <div className="statusbar">
            <span>{activeImage ? activeImage.fileName : 'no image'}</span>
            {activeImage && (
              <span className="muted">
                {activeImage.width} × {activeImage.height}
              </span>
            )}
            <span className="muted">{cursor ? `x: ${Math.round(cursor.x)}, y: ${Math.round(cursor.y)}` : '—'}</span>
            <span className="spacer" />
            <span>
              {doc.images.length ? index + 1 : 0} / {doc.images.length}
            </span>
          </div>
        </main>

        <aside className="panel">
          <div className="panel-head">
            {isClassification ? 'Labels' : 'Classes'}{' '}
            <span className="muted">
              · {isClassification ? `${activeImage?.labelIds.length ?? 0} on this image` : `${shapes.length} on this image`}
            </span>
          </div>
          <div className="class-list">
            {doc.classes.map((c, i) => {
              const checked = !!activeImage?.labelIds.includes(c.id)
              const count = isClassification
                ? doc.images.filter((im) => im.labelIds.includes(c.id)).length
                : doc.images.reduce((n, im) => n + im.shapes.filter((s) => s.classId === c.id).length, 0)
              return (
                <div
                  key={c.id}
                  className={
                    isClassification
                      ? checked
                        ? 'label active'
                        : 'label'
                      : doc.activeClassId === c.id
                        ? 'label active'
                        : 'label'
                  }
                  onClick={() => (isClassification ? ed.toggleLabel(c.id) : ed.setActiveClass(c.id))}
                >
                  {isClassification ? (
                    <span className={checked ? 'checkbox on' : 'checkbox'}>{checked ? '✓' : ''}</span>
                  ) : (
                    <span className="swatch" style={{ background: c.color }} />
                  )}
                  <span className="name">{c.name}</span>
                  <span className="count">{count}</span>
                  <span className="key">{i < 9 ? i + 1 : ''}</span>
                </div>
              )
            })}
          </div>
          <div className="class-add">
            <input
              placeholder="add class + Enter"
              value={newClass}
              onChange={(e) => setNewClass(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  ed.addClass(newClass)
                  setNewClass('')
                }
              }}
            />
          </div>

          {!isClassification && (
            <>
              <div className="panel-sub">
                On this image <span className="muted">· {shapes.length}</span>
              </div>
              <div className="inst-list">
                {shapes.length === 0 && <div className="inst-empty">Drag on the image to add one</div>}
                {shapes.map((s) => {
                  const cls = doc.classes.find((c) => c.id === s.classId)
                  return (
                    <div
                      key={s.id}
                      className={selected === s.id ? 'inst on' : 'inst'}
                      onClick={() => setSelected(s.id)}
                    >
                      <span className="swatch" style={{ background: cls?.color ?? '#888' }} />
                      <span className="name">{cls?.name ?? 'unlabeled'}</span>
                      <span className="inst-kind">{s.type === 'rect' ? '▭' : '⬟'}</span>
                      <button
                        className="inst-del"
                        title="Delete label"
                        onClick={(e) => {
                          e.stopPropagation()
                          ed.update((d) => {
                            const img = d.images.find((i) => i.id === d.activeId)
                            if (img) img.shapes = img.shapes.filter((x) => x.id !== s.id)
                          })
                          if (selected === s.id) setSelected(null)
                        }}
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          <div className="panel-foot">
            <span className="muted">Status</span>
            <div className="chips">
              {STATUSES.map((s) => (
                <button
                  key={s.id}
                  className={activeImage?.status === s.id ? 'chip on' : 'chip'}
                  onClick={() => ed.setStatus(s.id)}
                  disabled={!activeImage}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="progress">
              <div className="bar">
                <div className="fill" style={{ width: `${progress}%` }} />
              </div>
              <span className="muted">{progress}% complete</span>
            </div>
          </div>
        </aside>
      </div>

      <footer className="hintbar">
        <span>
          <kbd>1</kbd>–<kbd>9</kbd> class
        </span>
        <span>
          {isClassification ? (
            <>
              <kbd>1</kbd>–<kbd>9</kbd> toggle label
            </>
          ) : (
            <>
              <kbd>R</kbd> rect <kbd>P</kbd> polygon <kbd>V</kbd> select
            </>
          )}
        </span>
        <span>
          <kbd>←</kbd>
          <kbd>→</kbd> images
        </span>
        <span>
          <kbd>Enter</kbd> done → next
        </span>
        <span>
          <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo <span className="hint-sep">·</span> <kbd>Space</kbd>/<kbd>right-drag</kbd> pan
        </span>
        <span className="spacer" />
        <span className="muted">v0.2.0 · saved locally · nothing uploaded</span>
        <button className="ghost tiny" onClick={() => setHelp(true)}>
          ?
        </button>
      </footer>

      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onPick} />

      {dragging && <div className="drop-overlay">Release to add images</div>}

      {help && (
        <div className="overlay" onClick={() => setHelp(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard</h2>
            {[
              ['1 – 9', 'select class'],
              ['V / R / P', 'select / rectangle / polygon'],
              ['← / →', 'previous / next image'],
              ['Tab', 'next unlabeled image'],
              ['Enter', 'close polygon · mark done → next'],
              ['Del', 'delete selected shape'],
              ['F', 'fit image to window'],
              ['Ctrl + Z / Shift', 'undo / redo'],
              ['?', 'this panel'],
            ].map(([k, d]) => (
              <div className="row" key={k}>
                <span className="keys">{k}</span>
                <span>{d}</span>
              </div>
            ))}
            <p className="muted small">Esc to close</p>
          </div>
        </div>
      )}
    </div>
  )
}

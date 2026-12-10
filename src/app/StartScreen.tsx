import { useRef, useState } from 'react'
import { PALETTE, type ProjectType } from './types'
import { useBlockBrowserZoom } from './useBlockBrowserZoom'

type Props = {
  onStart: (files: File[], type: ProjectType, classes: string[]) => Promise<void>
}

const SUGGESTED = ['person', 'car', 'dog', 'tree']

export function StartScreen({ onStart }: Props) {
  useBlockBrowserZoom()
  const [files, setFiles] = useState<File[]>([])
  const [type, setType] = useState<ProjectType>('detection')
  const [classText, setClassText] = useState('')
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const classes = classText
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)

  const addFiles = (list: FileList | File[]) => {
    const next = Array.from(list).filter((f) => f.type.startsWith('image/'))
    if (next.length) setFiles((prev) => [...prev, ...next])
  }

  const start = async () => {
    if (!files.length || !classes.length) return
    setBusy(true)
    try {
      await onStart(files, type, classes)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={drag ? 'start dragging' : 'start'}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        addFiles(e.dataTransfer.files)
      }}
    >
      <header className="start-top">
        <a className="brand" href="../">
          <span className="mark">S</span> Sensnap
        </a>
        <span className="muted small">Local-first annotation · nothing leaves your machine</span>
      </header>

      <main className="start-main">
        <h1>Start a new project</h1>
        <p className="lede">Three steps: pick a task, add images, name your classes.</p>

        <section className="step">
          <div className="step-head">
            <span className="num">1</span>
            <h2>What are you labelling?</h2>
          </div>
          <div className="type-grid">
            <button
              className={type === 'detection' ? 'type-card on' : 'type-card'}
              onClick={() => setType('detection')}
            >
              <span className="type-ico">▭</span>
              <strong>Object detection</strong>
              <span className="muted">Draw boxes and polygons around objects.</span>
            </button>
            <button
              className={type === 'classification' ? 'type-card on' : 'type-card'}
              onClick={() => setType('classification')}
            >
              <span className="type-ico">◈</span>
              <strong>Image classification</strong>
              <span className="muted">Tag each image with one or more classes.</span>
            </button>
          </div>
        </section>

        <section className="step">
          <div className="step-head">
            <span className="num">2</span>
            <h2>Add images</h2>
          </div>
          <div className="start-drop" onClick={() => input.current?.click()}>
            <span className="drop-ico">⇪</span>
            <strong>{files.length ? `${files.length} image${files.length > 1 ? 's' : ''} ready` : 'Drop images here or click to upload'}</strong>
            <span className="muted small">PNG, JPG, WebP · read locally, never uploaded</span>
          </div>
          {files.length > 0 && (
            <div className="file-chips">
              {files.slice(0, 8).map((f) => (
                <span className="file-chip" key={f.name + f.size}>
                  {f.name}
                </span>
              ))}
              {files.length > 8 && <span className="file-chip">+{files.length - 8} more</span>}
            </div>
          )}
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </section>

        <section className="step">
          <div className="step-head">
            <span className="num">3</span>
            <h2>Name your classes</h2>
          </div>
          <textarea
            className="class-text"
            placeholder={'One class per line, for example:\nperson\ncar\ntraffic light'}
            value={classText}
            onChange={(e) => setClassText(e.target.value)}
            rows={5}
            spellCheck={false}
          />
          <div className="suggest">
            <span className="muted small">Quick add:</span>
            {SUGGESTED.filter((s) => !classes.includes(s)).map((s) => (
              <button
                key={s}
                className="chip"
                onClick={() => setClassText((t) => (t ? `${t.replace(/\n+$/, '')}\n${s}` : s))}
              >
                + {s}
              </button>
            ))}
          </div>
          {classes.length > 0 && (
            <div className="class-preview">
              {classes.map((c, i) => (
                <span className="preview-chip" key={c + i}>
                  <span className="dot" style={{ background: PALETTE[i % PALETTE.length] }} />
                  {c}
                  {i < 9 && <kbd>{i + 1}</kbd>}
                </span>
              ))}
            </div>
          )}
        </section>

        <div className="start-actions">
          <button className="start-btn" disabled={!files.length || !classes.length || busy} onClick={() => void start()}>
            {busy ? 'Preparing images…' : 'Start labelling →'}
          </button>
          <p className="muted small footnote">
            Your images are stored in this browser only. Export any time as COCO, YOLO or CSV.
          </p>
        </div>
      </main>

      {drag && <div className="drop-overlay">Release to add images</div>}
    </div>
  )
}

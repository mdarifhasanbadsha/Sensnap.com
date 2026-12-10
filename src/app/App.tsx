import { useEffect, useState } from 'react'

type Label = { id: string; name: string; color: string }

const LABELS: Label[] = [
  { id: 'car', name: 'car', color: '#2af598' },
  { id: 'person', name: 'person', color: '#009efd' },
  { id: 'tree', name: 'tree', color: '#ffb21d' },
]

const SHORTCUTS: Array<[string, string]> = [
  ['1–9', 'pick class'],
  ['R / P', 'rectangle / polygon'],
  ['← / →', 'previous / next image'],
  ['Enter', 'mark done, next image'],
  ['F', 'fit to window'],
  ['Ctrl + Z', 'undo'],
  ['?', 'this panel'],
]

export function App() {
  const [active, setActive] = useState<string>('car')
  const [help, setHelp] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?') setHelp((v) => !v)
      if (e.key === 'Escape') setHelp(false)
      const n = Number(e.key)
      if (n >= 1 && n <= LABELS.length) setActive(LABELS[n - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="../">
          <span className="mark">S</span> Sensnap
        </a>
        <div className="sep" />
        <button className="ghost">Actions ▾</button>
        <div className="project">
          <span className="muted">Project</span>
          <input defaultValue="untitled-dataset" spellCheck={false} />
        </div>
        <div className="right">
          <span className="pill">Autosave on</span>
          <button className="primary">Export</button>
        </div>
      </header>

      <div className="body">
        <aside className="rail">
          {[0, 1, 2].map((i) => (
            <div key={i} className={i === 0 ? 'thumb active' : 'thumb'}>
              <div className="thumb-art" />
              <span className="thumb-idx">{i + 1}</span>
            </div>
          ))}
          <button className="add">+</button>
        </aside>

        <main className="canvas-wrap">
          <div className="canvas-toolbar">
            <button className="ghost">Select</button>
            <button className="ghost">Rect</button>
            <button className="ghost">Polygon</button>
            <span className="zoom">100%</span>
          </div>

          <svg className="canvas" viewBox="0 0 900 560" role="img" aria-label="Annotation canvas">
            <defs>
              <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#16202c" />
                <stop offset="100%" stopColor="#0d1218" />
              </linearGradient>
            </defs>
            <rect width="900" height="560" fill="url(#sky)" />
            <rect y="400" width="900" height="160" fill="#101820" />
            <circle cx="760" cy="110" r="46" fill="#1b2634" />

            {/* rectangle annotation */}
            <g>
              <rect x="180" y="300" width="250" height="120" fill="rgba(42,245,152,0.10)" stroke="#2af598" strokeWidth="2" />
              <rect x="172" y="292" width="8" height="8" fill="#2af598" />
              <rect x="422" y="412" width="8" height="8" fill="#2af598" />
              <text x="180" y="292" fill="#2af598" fontSize="13" fontFamily="ui-monospace, monospace">car</text>
            </g>

            {/* polygon annotation */}
            <g>
              <polygon
                points="560,240 640,210 700,270 660,350 575,330"
                fill="rgba(0,158,253,0.12)"
                stroke="#009efd"
                strokeWidth="2"
              />
              <text x="560" y="228" fill="#009efd" fontSize="13" fontFamily="ui-monospace, monospace">person</text>
            </g>
          </svg>

          <div className="statusbar">
            <span>image_0001.jpg · 1920 × 1080</span>
            <span className="muted">x: 412, y: 287</span>
            <span className="spacer" />
            <span>1 / 1</span>
          </div>
        </main>

        <aside className="panel">
          <div className="panel-head">Labels</div>
          {LABELS.map((l, i) => (
            <button
              key={l.id}
              className={active === l.id ? 'label active' : 'label'}
              onClick={() => setActive(l.id)}
            >
              <span className="swatch" style={{ background: l.color }} />
              <span className="name">{l.name}</span>
              <span className="key">{i + 1}</span>
            </button>
          ))}
          <div className="panel-foot">
            <span className="muted">Status</span>
            <div className="chips">
              <span className="chip on">Unlabeled</span>
              <span className="chip">Done</span>
              <span className="chip">Review</span>
              <span className="chip">Empty</span>
            </div>
          </div>
        </aside>
      </div>

      <footer className="hintbar">
        <span><kbd>?</kbd> shortcuts</span>
        <span><kbd>←</kbd><kbd>→</kbd> images</span>
        <span><kbd>1</kbd>–<kbd>3</kbd> class</span>
        <span className="spacer" />
        <span className="muted">v0.1.0 · local only · nothing uploaded</span>
      </footer>

      {help && (
        <div className="overlay" onClick={() => setHelp(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard</h2>
            {SHORTCUTS.map(([k, d]) => (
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

/**
 * Local smoke test: drives the built editor in headless Edge over CDP.
 *   npm run build && npm run preview      (in one terminal)
 *   node scripts/smoke.mjs               (in another)
 * Verifies: image import, rectangle drawing, autosave, and reload persistence.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const URL_BASE = process.env.APP_URL ?? 'http://localhost:4173/Sensnap.com/app/'
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9222

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForJsonEndpoint() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page')
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  throw new Error('DevTools endpoint never came up')
}

class CDP {
  #ws
  #id = 0
  #pending = new Map()
  events = new Map()

  static async connect(url) {
    const c = new CDP()
    c.#ws = new WebSocket(url)
    await new Promise((res, rej) => {
      c.#ws.addEventListener('open', res, { once: true })
      c.#ws.addEventListener('error', rej, { once: true })
    })
    c.#ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && c.#pending.has(msg.id)) {
        const { resolve, reject } = c.#pending.get(msg.id)
        c.#pending.delete(msg.id)
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
      } else if (msg.method) {
        const waiters = c.events.get(msg.method) ?? []
        c.events.set(msg.method, [])
        waiters.forEach((w) => w(msg.params))
      }
    })
    return c
  }

  send(method, params = {}) {
    const id = ++this.#id
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      this.#ws.send(JSON.stringify({ id, method, params }))
    })
  }

  once(method) {
    return new Promise((resolve) => {
      const waiters = this.events.get(method) ?? []
      waiters.push(resolve)
      this.events.set(method, waiters)
    })
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text + ' ' + JSON.stringify(res.exceptionDetails.exception))
    return res.result.value
  }
}

const PAGE_SETUP = `
  const png = (w, h, color) => new Promise((resolve) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ffffff'; x.fillRect(w * 0.15, h * 0.15, w * 0.35, h * 0.35);
    x.fillStyle = '#00d4bb'; x.beginPath(); x.arc(w * 0.7, h * 0.65, Math.min(w, h) * 0.16, 0, Math.PI * 2); x.fill();
    c.toBlob((b) => resolve(b), 'image/png');
  });
  const file = async (name, w, h, color) => new File([await png(w, h, color)], name, { type: 'image/png' });
`

const main = async () => {
  const profile = mkdtempSync(join(tmpdir(), 'sensnap-smoke-'))
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  let cdp
  try {
    cdp = await CDP.connect(await waitForJsonEndpoint())
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    const loaded = cdp.once('Page.loadEventFired')
    await cdp.send('Page.navigate', { url: URL_BASE })
    await loaded
    await sleep(700)

    // 1. import two synthetic images through a real drop event
    const imported = await cdp.evaluate(`
      ${PAGE_SETUP}
      const dt = new DataTransfer();
      dt.items.add(await file('a.png', 900, 640, '#1d3557'));
      dt.items.add(await file('b.png', 700, 500, '#3d2b56'));
      const shell = document.querySelector('.shell');
      shell.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: dt }));
      shell.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
      await new Promise((r) => setTimeout(r, 1200));
      return { thumbs: document.querySelectorAll('.thumb').length };
    `)
    console.log('import:', imported)

    // 2. draw a rectangle with pointer events
    const drawn = await cdp.evaluate(`
      const canvas = document.querySelector('canvas');
      const r = canvas.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const o = (x, y, buttons = 1) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons });
      canvas.dispatchEvent(new PointerEvent('pointerdown', o(cx - 120, cy - 80)));
      canvas.dispatchEvent(new PointerEvent('pointermove', o(cx + 80, cy + 60)));
      canvas.dispatchEvent(new PointerEvent('pointerup', o(cx + 80, cy + 60, 0)));
      await new Promise((r) => setTimeout(r, 200));
      const badge = document.querySelector('.label .count');
      return { countBadge: badge ? badge.textContent : null };
    `)
    console.log('draw:', drawn)

    // 3. wait for autosave, then read IndexedDB
    await sleep(900)
    const persisted = await cdp.evaluate(`
      const doc = await new Promise((res) => {
        const req = indexedDB.open('sensnap');
        req.onsuccess = () => {
          const db = req.result;
          const g = db.transaction('doc', 'readonly').objectStore('doc').get('current');
          g.onsuccess = () => res(g.result);
          g.onerror = () => res(null);
        };
        req.onerror = () => res(null);
      });
      if (!doc) return { doc: null };
      return {
        images: doc.images.length,
        shapes: doc.images.reduce((n, i) => n + i.shapes.length, 0),
        first: doc.images[0] && { w: doc.images[0].width, h: doc.images[0].height, status: doc.images[0].status },
        classes: doc.classes.map((c) => c.name),
      };
    `)
    console.log('persisted:', persisted)

    // 4. reload and confirm everything came back
    const reloaded = cdp.once('Page.loadEventFired')
    await cdp.send('Page.reload', { ignoreCache: true })
    await reloaded
    await sleep(1500)
    const after = await cdp.evaluate(`
      return {
        thumbs: document.querySelectorAll('.thumb').length,
        countBadge: document.querySelector('.label .count')?.textContent ?? null,
        savePill: document.querySelector('.pill')?.textContent ?? null,
      };
    `)
    console.log('after reload:', after)

    // 5. screenshot
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync('smoke-after.png', Buffer.from(shot.data, 'base64'))

    const ok =
      imported.thumbs === 2 &&
      drawn.countBadge === '1' &&
      persisted.shapes === 1 &&
      after.thumbs === 2 &&
      after.countBadge === '1'

    console.log(ok ? '\nPASS — import, draw, autosave and reload all work.' : '\nFAIL — see values above.')
    process.exitCode = ok ? 0 : 1
  } finally {
    try {
      await cdp?.send('Browser.close')
    } catch {
      /* ignore */
    }
    edge.kill()
  }
}

main().catch((err) => {
  console.error('smoke test error:', err)
  process.exitCode = 1
})

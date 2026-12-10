/**
 * Local smoke test: drives the built editor in headless Edge over CDP.
 *   npm run build && npm run preview      (terminal 1)
 *   node scripts/smoke.mjs                (terminal 2)
 *
 * Phase 1 (detection): drop images → name classes → start → draw a box → autosave → reload.
 * Phase 2 (classification): fresh profile → pick classification → start → tag → status becomes done.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const URL_BASE = process.env.APP_URL ?? 'http://localhost:4173/Sensnap.com/app/'
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9222

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForEndpoint() {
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

const PAGE_HELPERS = `
  const png = (w, h, color) => new Promise((resolve) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ffffff'; x.fillRect(w * 0.15, h * 0.15, w * 0.35, h * 0.35);
    c.toBlob((b) => resolve(b), 'image/png');
  });
  const file = async (name, w, h, color) => new File([await png(w, h, color)], name, { type: 'image/png' });
  const setText = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const drop = async (target, files) => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
  };
`

async function withBrowser(fn, width = 1440, height = 900) {
  const profile = mkdtempSync(join(tmpdir(), 'sensnap-smoke-'))
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  let cdp
  try {
    cdp = await CDP.connect(await waitForEndpoint())
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    const loaded = cdp.once('Page.loadEventFired')
    await cdp.send('Page.navigate', { url: URL_BASE })
    await loaded
    await sleep(800)
    return await fn(cdp)
  } finally {
    try {
      await cdp?.send('Browser.close')
    } catch {
      /* ignore */
    }
    edge.kill()
  }
}

async function detectionPhase() {
  return withBrowser(async (cdp) => {
    const imported = await cdp.evaluate(`
      ${PAGE_HELPERS}
      const start = document.querySelector('.start');
      if (!start) return { error: 'start screen missing' };
      await drop(start, [await file('a.png', 900, 640, '#1d3557'), await file('b.png', 700, 500, '#3d2b56')]);
      await new Promise((r) => setTimeout(r, 500));
      setText(document.querySelector('.class-text'), 'car\\nperson');
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('.start-btn').click();
      await new Promise((r) => setTimeout(r, 1400));
      return {
        thumbs: document.querySelectorAll('.thumb').length,
        classes: document.querySelectorAll('.class-list .label').length,
        hasCanvas: !!document.querySelector('.canvas-el'),
      };
    `)

    const drawn = await cdp.evaluate(`
      const canvas = document.querySelector('canvas');
      const r = canvas.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const o = (x, y, buttons = 1) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons });
      canvas.dispatchEvent(new PointerEvent('pointerdown', o(cx - 120, cy - 80)));
      canvas.dispatchEvent(new PointerEvent('pointermove', o(cx + 80, cy + 60)));
      canvas.dispatchEvent(new PointerEvent('pointerup', o(cx + 80, cy + 60, 0)));
      await new Promise((r) => setTimeout(r, 250));
      return { countBadge: document.querySelector('.label .count')?.textContent ?? null };
    `)

    const retagged = await cdp.evaluate(`
      const tag = document.querySelector('.shape-tag');
      if (!tag) return { error: 'no tag' };
      tag.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2 }));
      await new Promise((r) => setTimeout(r, 250));
      const menu = document.querySelector('.tag-menu');
      const options = menu ? menu.querySelectorAll('.tag-option') : [];
      if (options.length < 2) return { error: 'menu missing', found: options.length };
      options[1].click();
      await new Promise((r) => setTimeout(r, 300));
      const counts = [...document.querySelectorAll('.class-list .label')].map((el) => el.querySelector('.count').textContent);
      const tagText = document.querySelector('.shape-tag')?.textContent ?? null;
      return { counts, tagText };
    `)

    // zoom in with the toolbar buttons, then pan by dragging empty space
    const panned = await cdp.evaluate(`
      document.querySelectorAll('.canvas-toolbar .tool')[0].click();
      const zin = document.querySelectorAll('.zbtn')[1];
      zin.click(); zin.click(); zin.click();
      await new Promise((r) => setTimeout(r, 200));
      const zoomNow = document.querySelector('.zoom').textContent;
      const tagBefore = document.querySelector('.shape-tag').getBoundingClientRect();
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const sx = rect.left + 40, sy = rect.top + 40;
      const o = (x, y, buttons = 1) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 3, pointerType: 'mouse', isPrimary: true, button: 0, buttons });
      canvas.dispatchEvent(new PointerEvent('pointerdown', o(sx, sy)));
      canvas.dispatchEvent(new PointerEvent('pointermove', o(sx + 70, sy + 50)));
      canvas.dispatchEvent(new PointerEvent('pointerup', o(sx + 70, sy + 50, 0)));
      await new Promise((r) => setTimeout(r, 200));
      const tagAfter = document.querySelector('.shape-tag').getBoundingClientRect();
      return {
        zoomNow,
        dx: Math.round(tagAfter.left - tagBefore.left),
        dy: Math.round(tagAfter.top - tagBefore.top),
      };
    `)

    await sleep(900)
    const persisted = await cdp.evaluate(`
      const doc = await new Promise((res) => {
        const req = indexedDB.open('sensnap');
        req.onsuccess = () => {
          const g = req.result.transaction('doc', 'readonly').objectStore('doc').get('current');
          g.onsuccess = () => res(g.result);
          g.onerror = () => res(null);
        };
        req.onerror = () => res(null);
      });
      return doc ? { images: doc.images.length, shapes: doc.images.reduce((n, i) => n + i.shapes.length, 0), classes: doc.classes.map((c) => c.name) } : { doc: null };
    `)

    const reloaded = cdp.once('Page.loadEventFired')
    await cdp.send('Page.reload', { ignoreCache: true })
    await reloaded
    await sleep(2200)
    const after = await cdp.evaluate(`
      const counts = [...document.querySelectorAll('.class-list .label')].map((el) => Number(el.querySelector('.count').textContent));
      return {
        thumbs: document.querySelectorAll('.thumb').length,
        counts,
        total: counts.reduce((a, b) => a + b, 0),
        tags: document.querySelectorAll('.shape-tag').length,
        zoom: document.querySelector('.zoom')?.textContent ?? null,
      };
    `)

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync('smoke-detection.png', Buffer.from(shot.data, 'base64'))

    return {
      retagged,
      panned,
      ok:
        retagged.tagText?.includes('person') &&
        panned.dx !== 0 &&
        imported.thumbs === 2 &&
        imported.classes === 2 &&
        drawn.countBadge === '1' &&
        persisted.shapes === 1 &&
        after.thumbs === 2 &&
        after.total === 1 &&
        after.tags === 1,
      imported,
      drawn,
      persisted,
      after,
    }
  })
}

async function classificationPhase() {
  return withBrowser(async (cdp) => {
    const result = await cdp.evaluate(`
      ${PAGE_HELPERS}
      const start = document.querySelector('.start');
      if (!start) return { error: 'start screen missing' };
      document.querySelectorAll('.type-card')[1].click();
      await new Promise((r) => setTimeout(r, 150));
      await drop(start, [await file('cat.png', 600, 400, '#2b2140')]);
      await new Promise((r) => setTimeout(r, 500));
      setText(document.querySelector('.class-text'), 'cat\\ndog');
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('.start-btn').click();
      await new Promise((r) => setTimeout(r, 1400));

      const modeTag = document.querySelector('.mode-tag')?.textContent ?? null;
      const rows = document.querySelectorAll('.class-list .label');
      const checkboxes = document.querySelectorAll('.checkbox').length;
      const toolsVisible = document.querySelectorAll('.canvas-toolbar .tool').length;

      rows[0].click();
      await new Promise((r) => setTimeout(r, 300));
      const checkedCount = document.querySelectorAll('.checkbox.on').length;
      const status = document.querySelector('.chip.on')?.textContent ?? null;

      return { modeTag, checkboxes, toolsVisible, checkedCount, status, rows: rows.length };
    `)

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync('smoke-classification.png', Buffer.from(shot.data, 'base64'))

    return {
      ok:
        result.rows === 2 &&
        result.checkboxes === 2 &&
        result.toolsVisible === 0 &&
        result.checkedCount === 1 &&
        result.status === 'Done',
      ...result,
    }
  })
}


async function layoutPhase() {
  // Short viewport: the setup screen must scroll and keep Start reachable.
  return withBrowser(async (cdp) => {
    const r = await cdp.evaluate(`
      const el = document.querySelector('.start');
      if (!el) return { error: 'start screen missing' };
      const before = el.scrollTop;
      el.scrollTop = 800;
      await new Promise((res) => setTimeout(res, 120));
      const btn = document.querySelector('.start-btn')?.getBoundingClientRect();
      return {
        scrollable: el.scrollHeight > el.clientHeight + 4,
        scrolled: el.scrollTop > before,
        btnVisible: !!btn && btn.bottom <= window.innerHeight + 2 && btn.top >= 0,
        vh: window.innerHeight,
      };
    `)
    return { ok: r.scrollable && r.scrolled && r.btnVisible, ...r }
  }, 1280, 620)
}

async function zoomPhase() {
  return withBrowser(async (cdp) => {
    const r = await cdp.evaluate(`
      ${PAGE_HELPERS}
      const start = document.querySelector('.start');
      await drop(start, [await file('big.png', 1600, 900, '#20344a')]);
      await new Promise((res) => setTimeout(res, 400));
      setText(document.querySelector('.class-text'), 'thing');
      await new Promise((res) => setTimeout(res, 150));
      document.querySelector('.start-btn').click();
      await new Promise((res) => setTimeout(res, 1200));

      const zoomEl = () => document.querySelector('.zoom').textContent;
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const wheel = (dy, n) => {
        for (let i = 0; i < n; i++) {
          canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: dy, clientX: cx, clientY: cy }));
        }
      };

      const fit = zoomEl();
      wheel(120, 25);
      await new Promise((res) => setTimeout(res, 60));
      const afterOut = zoomEl();
      wheel(-120, 60);
      await new Promise((res) => setTimeout(res, 60));
      const afterIn = zoomEl();

      return { fit, afterOut, afterIn };
    `)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync('smoke-zoom.png', Buffer.from(shot.data, 'base64'))

    const num = (s) => parseInt(String(s).replace('%', ''), 10)
    return {
      ok: num(r.fit) === 100 && num(r.afterOut) === 100 && num(r.afterIn) === 400,
      ...r,
    }
  })
}
const main = async () => {
  const detection = await detectionPhase()
  console.log('detection:', JSON.stringify(detection, null, 2))

  const classification = await classificationPhase()
  console.log('classification:', JSON.stringify(classification, null, 2))

  const layout = await layoutPhase()
  console.log('layout:', JSON.stringify(layout, null, 2))

  const zoom = await zoomPhase()
  console.log('zoom:', JSON.stringify(zoom, null, 2))

  const ok = detection.ok && classification.ok && layout.ok && zoom.ok
  console.log(ok ? '\nPASS — detection + classification + autosave + reload.' : '\nFAIL — see values above.')
  process.exitCode = ok ? 0 : 1
}

main().catch((err) => {
  console.error('smoke test error:', err)
  process.exitCode = 1
})

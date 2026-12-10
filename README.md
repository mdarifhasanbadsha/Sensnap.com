# Sensnap

**Label images at keyboard speed.** A free, local-first image annotation workspace for object detection, segmentation and classification — running entirely in your browser.

> Status: `v0.1.0` — foundation. The deployed site currently ships the marketing page, docs, and the editor shell. The annotation engine lands in milestone 2 (see [Roadmap](#roadmap)).

- **No install, no account, no upload.** Images are decoded locally and never transmitted.
- **Autosave + undo** (milestone 1) so a refresh never costs you a day.
- **Keyboard-first**: classes on `1–9`, arrows change image, `Enter` finishes and advances.
- **Lossless export**: COCO (bbox + segmentation), YOLO with `data.yaml`, Pascal VOC, CSV.
- **MIT licensed.** Fork it, ship it, cite it.

---

## Live site

| | URL |
|---|---|
| Marketing + docs | `https://<your-user>.github.io/Sensnap.com/` |
| Editor | `https://<your-user>.github.io/Sensnap.com/app/` |
| Custom domain (later) | `https://sensnap.com/` |

## Stack

| Concern | Choice |
|---|---|
| Build | Vite 8 + TypeScript (strict) |
| UI | React 19 |
| Render | Canvas 2D today; WebGL (PixiJS) when shape counts demand it |
| Persistence | IndexedDB (milestone 1), File System Access API where available |
| Hosting | GitHub Pages (static, free) |
| CI/CD | GitHub Actions → Pages artifact |

## Local development

```bash
npm install
npm run dev        # http://localhost:5173/Sensnap.com/
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build
npm run lint       # oxlint
```

### Base path

Everything is served from a sub-path on GitHub Pages. `vite.config.ts` defaults to `/Sensnap.com/`.

For a custom domain (root path):

```bash
# bash / GitHub Actions
BASE_PATH=/ npm run build

# PowerShell
$env:BASE_PATH='/'; npm run build
```

## Deploying (first time)

1. Create a **public** repo named exactly `Sensnap.com`.
2. Push this project to `main`.
3. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
4. The `Deploy to GitHub Pages` workflow builds and publishes on every push to `main`.
5. Visit `https://<your-user>.github.io/Sensnap.com/`.

If your repo name differs, update `BASE_PATH` in `.github/workflows/deploy.yml`.

## Custom domain (`sensnap.com`)

1. Add `public/CNAME` containing `sensnap.com`.
2. Set `BASE_PATH: /` in the workflow.
3. At your DNS provider:
   - `A` records for `@` → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `CNAME` for `www` → `<your-user>.github.io`
4. **Settings → Pages → Custom domain**, then enable **Enforce HTTPS**.

## Project layout

```
index.html              static, SEO-first landing page (no JS needed to render)
app/index.html          editor entry (React)
src/app/                editor shell, styles
public/                 favicon, robots.txt, sitemap.xml, 404.html, docs/, privacy.html
.github/workflows/      CI + Pages deploy
```

Two HTML entry points on purpose: the landing page is plain HTML so it is fully crawlable and fast, while the editor is a React app that search engines don't need to index.

## SEO notes

- Landing page is static HTML — no client-side rendering required to read it.
- `robots.txt` allows `/` and disallows `/app/`.
- `sitemap.xml`, canonical URL, Open Graph and `SoftwareApplication` JSON-LD are in place.
- Update `og:image` (`/og.png`) and the canonical URL when the domain goes live.

## Roadmap

| Milestone | Scope |
|---|---|
| **1 — Trustworthy** | IndexedDB autosave, crash recovery, undo/redo, project model |
| **2 — Core labeling** | Rect / polygon / point / tag engines, hit-testing, keyboard map, status model |
| **3 — Interop** | COCO / YOLO / VOC / CSV import + export, manifest, pre-export validation |
| **4 — Precision UX** | Zoom-at-cursor mid-drag, loupe, edge snap, command palette, sample dataset |
| **5 — AI assist** | SAM-class click-to-mask via ONNX/WebGPU, batch pre-labeling, confidence thresholds |
| **6 — Launch** | Reviews, accessibility, i18n, docs site, perf budget in CI |

## License

MIT © 2026 Sensnap contributors.

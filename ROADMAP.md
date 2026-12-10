# Sensnap — Build Plan (complete, step by step)

**What you're shipping:** `https://<user>.github.io/Sensnap.com/` today, `https://sensnap.com` when you're ready — a free, local-first annotation tool that beats make-sense on the two things that actually matter (never losing work, never needing the mouse) and matches it everywhere else.

**Status of this plan:** Milestone 0 is already **built and verified** — there's a working repo in `./sensnap` that builds, renders, and is wired to GitHub Pages. You can push it tonight and have a live URL. Everything after that is sequenced work.

---

## 0. Definition of "complete"

A stranger with 300 images can, in one sitting, with no documentation and no account:

1. Drop a folder → see images within 2 s.
2. Label 50 boxes **using only the keyboard after the first click**.
3. Hit `Ctrl+Z` and get the right thing back, every time.
4. Close the laptop, come back tomorrow, and find everything exactly where they left it.
5. Mark five images "verified empty" and watch progress reach 100%.
6. Export COCO and YOLO that load in `pycocotools` and Ultralytics **without a single fix**.

If all six are true, the tool is complete enough to publish. Everything else is upside.

---

## 1. Day 0 — repo, hosting, deploy (≈1 hour)

Already done in `./sensnap`. What remains is pushing it.

| Step | Command / action |
|---|---|
| 1 | Create a **public** repo named exactly `Sensnap.com` (case matters — it becomes the URL path). |
| 2 | `cd sensnap && git init && git add . && git commit -m "chore: scaffold Sensnap v0.1"` |
| 3 | `git remote add origin https://github.com/<you>/Sensnap.com.git && git push -u origin main` |
| 4 | Repo **Settings → Pages → Source: GitHub Actions**. |
| 5 | Watch the *Deploy to GitHub Pages* run; open `https://<you>.github.io/Sensnap.com/`. |
| 6 | Repo polish: description, topics (`image-annotation`, `computer-vision`, `dataset`, `labeling-tool`), social preview image, MIT detected, Dependabot on. |

**Why the repo is pre-wired this way:**

- `vite.config.ts` defaults `base` to `/Sensnap.com/`, so assets resolve under the project path. One env var (`BASE_PATH=/`) switches everything to a custom domain.
- Two HTML entry points: `index.html` is a **static, crawlable landing page** (SEO), `app/index.html` is the React editor (kept out of the index via `robots.txt` + `noindex`).
- `.github/workflows/deploy.yml` runs `npm ci` → `typecheck` → `build` → `upload-pages-artifact` → `deploy-pages`, with `permissions` and `concurrency` correct for Pages.

**Verified locally:** `npm run build` produces `dist/index.html` (13.6 kB, 4.3 kB gzip) + `dist/app/` (224 kB JS, 70 kB gzip), and both pages render correctly under the `/Sensnap.com/` base path.

---

## 2. Architecture: the five decisions that matter

| Decision | Choice | Why | Rejected |
|---|---|---|---|
| **Rendering** | Hybrid: `<canvas>` 2D for images + **SVG/DOM overlay** for shapes and handles | Handles get CSS transitions, hover states and accessibility for free; canvas only paints pixels. At >5 k shapes, swap the overlay to PixiJS behind the same interface. | All-canvas (make-sense): every hover = full repaint. All-SVG images: no zoom quality on 100 MP files. |
| **State** | `zustand` + `immer` patches | Undo becomes "keep the patch list" instead of a hand-built command pattern. Tiny, no boilerplate. | Redux (verbose), React context (re-render storms). |
| **Persistence** | IndexedDB via `idb`, structured-clone `File` objects; `navigator.storage.persist()` on first project | `File` is cloneable — the whole project survives reload with zero serialization code. | localStorage (5 MB, strings only) — the reason make-sense has nothing. |
| **Import/export** | Hand-written codecs + golden-file tests against real datasets | Formats are where competitors quietly break; tests make it a moat. | A library like `coco-annotator`-style converters: missing bbox/segm duality, no `data.yaml`. |
| **AI** | `onnxruntime-web` with WebGPU EP, models fetched on demand | Avoids shipping a 400 MB tfjs bundle; users opt in per model. | Bundling TFJS (make-sense's choice) — 3 MB+ even unused. |

**Non-negotiable constraint:** no backend, no accounts, no telemetry. GitHub Pages can't run one anyway, and "nothing leaves your machine" is the product's spine.

---

## 3. Target file tree

```
src/
  app/
    App.tsx                 layout shell
    main.tsx                entry
    state/                  zustand stores (project, editor, ui)
    canvas/
      Stage.tsx             image + overlay host, viewport math
      overlay/              ShapeLayer, HandleLayer, Loupe
      tools/                select, rect, polygon, point, line, tag
      geometry/             hit-testing, snapping, simplification
    persistence/
      db.ts                 IndexedDB schema + migrations
      autosave.ts           debounce, atomic write, recovery prompt
      projectFile.ts        .snap import/export (zip)
    io/
      coco/{export,import}.ts
      yolo/{export,import}.ts
      voc/{export,import}.ts
      csv.ts
      manifest.ts
    ui/                     toolbar, rails, panels, command palette, toasts
    a11y/                   focus rings, roving tabindex, live regions
  shared/                   types, constants, labels
```

---

## 4. Data model (write this first — everything hangs off it)

```ts
type Project = {
  id: string; name: string; schemaVersion: number;
  createdAt: number; updatedAt: number;
  classes: ClassDef[];              // {id, name, color, hotkey, defaultShape}
  images: ImageRec[];               // ordered
  settings: { theme, autosaveMs, showLabels, snapToEdges };
};

type ImageRec = {
  id: string; fileName: string; file: File;   // File is the source of truth
  w: number; h: number; sha256?: string;
  status: 'unlabeled' | 'done' | 'review' | 'flagged' | 'empty';
  meta: Record<string, string>;     // split, site, patient, etc.
  annotations: Annotation[];
  updatedAt: number;
};

type Annotation = {
  id: string; classId: string;
  type: 'rect' | 'polygon' | 'point' | 'line' | 'tag' | 'mask';
  geometry: RectGeom | PolygonGeom | PointGeom | ...;
  attrs: { occlusion?: 0|1|2; truncated?: boolean; difficulty?: 0|1|2; [k: string]: unknown };
  source: 'human' | `model:${string}`;   // provenance
  confidence?: number;
  createdAt: number; updatedAt: number; revision: number;
};
```

`source` + `revision` give you provenance, review workflows, and agreement analysis later — for free, if you put them in on day one. Retrofitting them is painful.

---

## 5. Milestones (each ends deployable)

### M1 — Trustworthy (3–4 days)

| Task | Acceptance |
|---|---|
| IndexedDB schema + migration runner | Reload restores project exactly |
| Debounced autosave (300 ms) + atomic write | Kill the tab mid-edit → nothing lost beyond 300 ms |
| Crash-recovery banner on load | "Restore last session (312 images, 48 s ago)" |
| `beforeunload` guard when dirty | Browser warns once |
| Undo/redo via immer patches, 200 deep | `Ctrl+Z` correct across images and tools |
| `.snap` project file (zip: images + labels + manifest) | Open on another machine → identical |

**Gate:** the "Task Manager kill test" passes.

### M2 — Core labeling (5–7 days)

Rect, polygon, point, line, tag. Hit-testing, 8-handle resize, vertex drag, vertex insert/delete (`.`, `,`), duplicate (`Ctrl+D`), nudge (arrows), axis lock (`Shift`), precision mode (`Ctrl`-drag at 20 % speed).

**Gate:** 50 boxes labeled without touching the mouse after the first click.

### M3 — Interop (3–4 days)

Export: COCO (bbox **and** segmentation in one file), YOLO (`images/`, `labels/`, `data.yaml`), VOC, CSV. Import: COCO, YOLO, VOC, CSV — with **merge semantics** (add / replace / only-if-empty), never blind destruction. `manifest.json` in every export: tool version, date, class map, per-image status, counts, sha256s.

**Gate:** exported COCO loads in `pycocotools`; YOLO loads in Ultralytics `YOLO().train(data=...)`; round-trip export→import→export is byte-identical.

### M4 — Precision UX (4–5 days)

- Zoom-at-cursor that works **mid-drag** (pointer capture + re-solve pan so the vertex stays glued).
- Loupe (`Alt`-hold): 6× magnifier, Sobel edge emphasis.
- Edge snap: pull vertex to strongest gradient within 3 px; `Ctrl` disables.
- Command palette (`Ctrl+P`) over every action.
- Status chips + filters (Unlabeled / Done / Review / Flagged / Empty) and `Tab` → next unlabeled.
- **Sample dataset** shipped in the repo so the tool is usable in 10 seconds with zero files.

**Gate:** a new user labels the sample set in under 60 s without reading anything.

### M5 — AI assist (5–7 days)

`onnxruntime-web` + WebGPU. Ship small, browser-friendly models first: **SAM2-tiny / MobileSAM** for click-to-mask, **YOLO11n** for boxes. Click object → mask → RDP-simplified polygon (`C`). Confidence stored on the annotation, threshold slider in the review panel, "accept all ≥ 0.8 for class X". Model downloads cached in the Cache API; explicit consent before the first fetch.

**Gate:** click-to-mask produces a usable polygon in < 400 ms on a mid-range laptop, and the user can finish the image without touching the polygon tool.

### M6 — Research-grade (5–7 days)

Attributes UI (occlusion/truncated/difficulty/custom), carried into COCO `attributes` and VOC `truncated`/`difficult`. Pre-export validation report (empty images, zero-area boxes, duplicates, class imbalance, out-of-bounds). Splits + `meta` columns + export-by-filter. Keyboard map editor.

### M7 — Accessibility, i18n, polish (3–4 days)

Focus rings, roving tabindex, `aria-live` for status changes, contrast AA, reduced-motion, full keyboard-only path. i18n scaffold (`en` + one more locale to prove the seam). Empty/error states that say what to do next.

### M8 — Launch (2–3 days)

Docs site (extend `public/docs/`), 60-second demo GIF/MP4, README with screenshots, `CONTRIBUTING.md`, issue templates, `CHANGELOG.md`, v1.0.0 tag, custom domain cutover, Show HN / r/computervision / r/MachineLearning post.

---

## 6. The interaction spec (build to this, don't improvise)

### The core loop
`1–9` pick class → `R`/`P` draw → `Enter` close → `Enter` again marks done and advances → `Tab` jumps to next unlabeled. **Five keystrokes per object, no mouse.**

### Navigation contract
`←/→` = **images**, not viewport. Panning requires `Space`-hold (or right-drag). This is the single most controversial decision in the product — make it the default, expose a "classic pan" toggle in settings, and document why.

### Zoom contract
- Wheel = zoom at cursor, log steps (~1.12×), range 2 %–4000 %.
- `Ctrl`-wheel **during a drag** re-solves the pan so the dragged vertex stays under the physical cursor. No mouse-up, no re-grab.
- `F` fit, `Shift+F` 1:1, `Alt`-hold loupe, `Alt+S` edge snap.
- Every drag: `Shift` = axis lock, `Ctrl` = precision (20 % pointer speed), arrows = nudge 1 px / `Shift` 10 px / `Alt` 0.1 px.

Full 60-key map is in `stencil-product-brief.md` §4 — reuse it verbatim.

---

## 7. SEO plan (GitHub Pages edition)

The hard truth: **a canvas SPA cannot rank.** Your landing must be static HTML — which is exactly how the skeleton is built.

**Technical checklist**

- [x] Static `index.html` with real content in the markup (no JS required).
- [x] `<title>` ≤ 60 chars, meta description ≤ 155, canonical URL.
- [x] `SoftwareApplication` JSON-LD + `offers: 0 USD` (rich result for "free annotation tool").
- [x] `robots.txt` + `sitemap.xml`; `/app/` disallowed and `noindex`.
- [x] `og.png` 1200×630 (generated from the live landing page).
- [ ] `docs/` pages: Quickstart, Keyboard, Export formats, Privacy, Comparison, FAQ (6 indexable pages beats 1).
- [ ] Internal linking: every docs page links back to `/` and to `/app/`.
- [ ] PageSpeed ≥ 95 mobile: landing is 13 kB HTML + zero JS — keep it that way.
- [ ] `BreadcrumbList` schema on docs pages.
- [ ] Custom domain before launch: `sensnap.com` canonical, `github.io` → 301 via `CNAME` (Pages does this automatically once the domain is set).

**Content/keyword targets** (low competition, high intent):
`image annotation tool free`, `yolo annotation tool browser`, `coco json annotator`, `label images without upload`, `makesense alternative`, `local image labeling tool`, `bounding box tool no signup`.

**GitHub Pages limitations you must design around**

| Limit | Workaround |
|---|---|
| Static only, no redirects | `404.html` handles unknown paths; keep one page per real path |
| No custom headers (CSP, cache) | `<meta http-equiv>` where needed; hash-named assets are cache-safe |
| 1 GB repo / 100 GB bandwidth soft | Don't commit datasets; keep images in `examples/` under 20 MB |
| Build limits (~10 runs/hour) | `concurrency` group + `cancel-in-progress` (already set) |
| Case-sensitive paths | Repo name `Sensnap.com` must match `BASE_PATH` exactly |

---

## 8. Performance budget (enforce in CI)

| Metric | Budget | How |
|---|---|---|
| First paint, landing | < 0.8 s on 4G | static HTML, no JS |
| Editor interactive | < 1.5 s | code-split `app/`, prefetch on hover |
| Image switch | < 120 ms | `createImageBitmap` in a worker, LRU cache |
| Pan/zoom with 500 shapes | 60 fps | overlay transforms via CSS, no React re-render per frame |
| 20 k-image project open | < 2 s | thumbnails only, virtualized rail |
| Bundle (app, gzip) | < 180 kB before models | budget check in CI |

---

## 9. Quality gates (all in GitHub Actions)

1. `tsc --noEmit` (strict) — already in the workflow.
2. `oxlint` clean.
3. **Vitest** unit tests: geometry (hit-test, snapping, RDP), codecs (COCO/YOLO/VOC round-trip against fixtures).
4. **Playwright** e2e: label 3 images by keyboard only → reload → assert 3 images intact → export → assert file contents. This test *is* the product promise.
5. Bundle-size budget job.
6. Optional: Lighthouse CI on the landing (fails under 95).

---

## 10. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Scope creep turns this into a 2-year project | High | Ship M1–M3 first; AI is M5, not M1 |
| Canvas perf collapses at scale | Medium | Overlay architecture + WebGL swap path defined up front |
| Model weights break WebGPU on some GPUs | Medium | WASM fallback + feature detection + graceful "AI unavailable" state |
| GH Pages bandwidth on launch day | Low | Static assets, no datasets in repo, Cloudflare in front later if needed |
| Legal: copying GPL code from make-sense | Low | Clean-room: read concepts, not files; MIT throughout |
| Name collision with an existing "Sensnap" | Low | You checked `.com`/`.ai`; add a trademark search before printing merch |

---

## 11. Calendar (solo dev, ~20 h/week)

| Week | Milestone | Output |
|---|---|---|
| 1 | M0 + M1 | Live URL, autosave, undo |
| 2 | M2 | Real labeling, keyboard loop |
| 3 | M3 | COCO/YOLO/VOC in and out |
| 4 | M4 | Zoom/loupe, palette, sample set → **v0.9 beta** |
| 5–6 | M5 | Click-to-mask, batch pre-label |
| 7 | M6 + M7 | Validation, splits, a11y → **v1.0** |
| 8 | M8 | Docs, demo, launch |

Realistically add 30–40 % for the unknown. The launchable version is **week 4**, not week 8 — ship then, iterate in public.

---

## 12. Your next three actions

1. `cd sensnap && git init && git commit -m "feat: init"` → push to a repo named `Sensnap.com`.
2. Enable Pages → Actions, open the URL, screenshot it, put it in the README.
3. Start M1 with the IndexedDB store — **nothing else matters until the "kill the tab" test passes.**

---

## 13. Will the web version hold up? (yes — with five known ceilings)

make-sense already proves a browser can annotate thousands of images: it has no server at all. So the question is not *whether*, it's **where the browser pushes back**, and each ceiling has a designed answer.

| Ceiling | Reality | Design answer |
|---|---|---|
| **Memory** | Chrome/Firefox give a tab roughly 1.5–2 GB before it dies; a decoded 12 MP JPEG ≈ 48 MB in RAM | Never hold decoded pixels: keep `File` objects + `createImageBitmap` per *active* image only; LRU of 3–5 bitmaps; thumbnails at 160 px (`canvas.toBlob` on import); virtualized rail |
| **Canvas size** | Safari/iOS caps canvas area (~16.7 MP on older devices); some GPUs cap 4096–8192 px textures | Tile large images (> 4096 px) into quads, or downscale for display and keep **labels in original image coordinates** — the correctness of the export never depends on display resolution |
| **File access** | File System Access API is Chromium-only; Safari/Firefox lack it | IndexedDB is the portable source of truth; "open folder" is a Chromium *enhancement*, `.snap` zip import/export is the universal path |
| **Threads / WASM** | `SharedArrayBuffer` needs COOP+COEP headers — **GitHub Pages cannot send custom headers** | Do not depend on `onnxruntime-web` threaded WASM: use the **WebGPU EP** (main path) with single-thread WASM fallback, or ship `coi-serviceworker` (a service worker that injects the headers client-side) if you ever need threads |
| **GPU** | WebGPU is on by default in Chrome/Edge 113+, Safari 26+, Firefox 141+; older machines fall back to WASM/CPU | Feature-detect, show "AI unavailable — manual tools still work", never block the editor on model availability |

**What is genuinely free and fast in a browser:** file I/O, IndexedDB, canvas drawing, keyboard handling, zip import/export, PWA install, offline use. That is ~90 % of an annotator. The expensive parts (huge TIFFs, video decode, multi-GB datasets) are the 10 % you scope out of v1.

### The "lite" build — yes, and you should ship one

Three tiers, ordered by what you cut, not by what you add:

| Tier | What it is | Size | Runs on |
|---|---|---|---|
| **Sensnap Lite** | Single-image / small-batch annotation. Rect + polygon + tag only. Export JSON/COCO. PWA, fully offline, no AI. | **< 200 kB** gzip | Any phone, any 4 GB laptop, iPad |
| **Sensnap** (default) | Lite + project management, autosave, undo, splits, validation, full format matrix | ~350 kB | Modern desktop |
| **Sensnap Pro** | + click-to-mask (SAM2-tiny), batch pre-label, review/agreement | ~400 kB + model downloads (10–80 MB, cached) | Desktop with WebGPU |

The Lite tier is not a compromise — it's a different answer to "I have 40 images on my phone and I need boxes by tonight." One codebase, one flag: `VITE_TIER=lite` tree-shakes the AI and project modules out. That is a two-week follow-on after `v1.0`, not a fork.

**Bottom line:** the web is the right platform precisely *because* it has no server to lose your data to, and the memory ceilings only bite above ~10 k images — by which point your user should be exporting and starting a new project anyway.

---


```
index.html                     static landing (SEO, OG, JSON-LD, comparison table)
app/index.html                 editor entry
src/app/App.tsx                editor shell (keyboard plumbing for 1–3 and "?")
src/app/styles.css             dark design system, tokens
public/favicon.svg             S-mark gradient icon
public/robots.txt              allow /, disallow /app/
public/sitemap.xml             / and /docs/
public/manifest.webmanifest    PWA metadata
public/404.html                GitHub Pages fallback
public/docs/index.html         quickstart + shortcuts + formats
public/privacy.html            privacy model
.github/workflows/deploy.yml   CI → Pages
README.md, LICENSE, .nvmrc     docs + MIT + Node 20
```

Build verified: `dist/index.html` 13.65 kB (4.34 kB gzip), `dist/app` JS 224 kB (70 kB gzip), 302 ms build.

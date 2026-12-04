# Progress

Tracks what is implemented against [PLAN.md](../PLAN.md) and the measured fidelity.

## Implemented

**Phase 0 – Foundations & fidelity harness** ✅
- npm-workspaces/TypeScript/Vitest monorepo; composition model (`@psdc/model`).
- Synthetic fixture generator (`npm run fixtures`) and PhotoCraft corpus download (`npm run corpus`).
- Fidelity harness (`@psdc/fidelity`, `npm run fidelity`): headless Chrome render + pixelmatch vs. PSD composite.

**Phase 1 – PSD inspection** ✅
- ag-psd importer → model: tree, ids/paths/hashes, bounds, opacity/fill opacity, blend modes, clipping,
  raster/vector masks, shapes (rect/rounded rect/ellipse/path), fills/strokes, text, effects, adjustments,
  smart objects, pixel assets. `npm run inspect` for raw dumps.

**Phase 2 – Core HTML/CSS conversion** ✅ (first pass)
- Emitter: groups, images, CSS boxes, inline SVG paths, gradients, real text positioned by baseline,
  shadows/glows/strokes/overlays, masks and clipping masks, CSS blend modes, raster fallbacks.
- Conversion report with categories and reason codes; standalone export (`npm run convert`).

**Phase 3 – Visual fidelity** ✅
- Adjustment layers → `backdrop-filter` elements (opacity and masks behave like Photoshop's). The per-pixel math
  is PhotoCraft's reverse-engineered Photoshop math (`emit-web/src/adjust-math.ts`, every adjustment within 0.6 of a
  level of Photoshop's composites), turned into SVG filter graphs: lookup tables (levels with the shadow toe and
  whole-level rounding, curves, exposure, posterize, modern and legacy brightness/contrast, color balance,
  threshold and gradient map on the W3C luminosity), linear-light matrices (photo filter, vibrance saturation),
  max/min graphs with exact 8-bit comparisons (selective color, black & white + tint), an exact HSL hue rotation
  and saturation with Photoshop's S = 1 clamp, color lookup (.cube, per-channel). 32-bit documents filter in linear
  light; grayscale documents use their gray channel and ink stops.
- Layer effects: Photoshop's tent blur and whole-pixel spread/choke for shadows and glows.
- Raster tier T1 (`@psdc/raster`): PhotoCraft (run headless; `npm run photocraft:install`) renders layers whose
  effects CSS can't draw (bevel & emboss, satin, contour/gradient glows, pattern overlays) and converts Lab PSDs.
  Used automatically by `npm run convert` and the lab, and by `npm run fidelity -- --raster photocraft`.
- Isolated groups become backdrop roots so their adjustments stay inside the group.
- Fixed: CSS mask URLs in exports resolved relative to `css/` and were blocked on `file://`; masks are now
  embedded in `css/masks.css` as data URIs (PNG copies stay in `assets/masks/`).

**Phase 4 – Visual editor** ✅
- Adjustment properties for every adjustment type (Levels, Curves graph editor, Hue/Saturation with colour ranges,
  Color balance, Selective color, Black & White, Photo filter, Channel mixer, Exposure, Brightness/Contrast,
  Vibrance, Posterize, Threshold, Gradient map), previews from the renderer's math.
- Inline text editing on the canvas (in the preview itself), style-preserving (`restyleRuns`, also used by the
  HTML tab); Alt measurement; gradient handles on the canvas; multiple fills per shape (`fills`).
- `@psdc/editor-core`: command-based editing with exact undo/redo, coalesced gestures, text baseline tracking
  and per-node edited-path tracking for future Photoshop re-import.
- Design system for all UI in [DESIGN.md](DESIGN.md): Scaena / DialKit language, better-* rules, Base UI components.
- The lab (local) became the first editor surface: editable position, size, rotation, visibility, opacity, blend mode,
  text content, font size, letter spacing and effect toggles, with a live in-place preview and undo/redo.
- Direct manipulation on the canvas: selection box with resize handles, drag to move with snapping guides
  (document edges/centers, sibling layers), Shift axis lock / aspect lock, keyboard nudging; geometry in
  editor-core (resizeRect, snapRect) with tests.
- CSS source editing synced with the design (`@psdc/css-sync`): edits to the generated stylesheet map back to
  layer properties; everything else is kept as per-layer custom CSS; editor transactions make one CSS edit one
  undo step. Tested for zero-edit round trips on every stress scenario, hostile input and a 300-edit fuzz.
- Layer operations in editor-core: move between groups, reorder (Photoshop Arrange), duplicate, delete, group,
  ungroup and add, each one undo step; canvas positions and text baselines preserved; clip chains kept valid.
- Lab: multi-select (Ctrl/Shift), drag-and-drop in the layer tree with drop indicators and keyboard
  alternatives (Ctrl+] / [), Ctrl+J / Ctrl+G / Shift+Ctrl+G / Delete with an Undo toast, inline rename (F2).
- Lab workspace: LeetCode-style resizable panes (live gutters, collapse to rails, maximize/restore,
  remembered layout, keyboard-operable separators), no horizontal scroll at 320px.

- Canvas rebuilt Figma-style: crisp rendering at every zoom (CSS zoom in the preview, pixel preview ≥ 200%),
  screen-space selection (1px lines, exact alignment), click in context / double-click into groups / deep select /
  Alt+click and right-click "Select layer" through stacks, marquee, Enter/Shift+Enter/Tab, hover outlines, smart
  picking (looks past backdrops and blended overlays, ignores transparent pixels and text line gaps), cursor-anchored
  zoom, Space/middle-drag pan, Shift+0/1/2. Drags run at display rate (direct manipulation, one commit on release).
- Inspector rebuilt in Figma UI3 order with multi-selection ("Mixed"), math in number fields, align, aspect lock,
  lock/visibility, fill opacity, per-corner radius, full typography, fill (solid/gradient stops), stroke, and
  editable effects (add, remove, every parameter).
- `@psdc/color` and a DialKit-style OKLCH color picker: every CSS notation (incl. OKLCH, Lab, LCH, Display P3),
  gamut mapping, eyedropper, document swatches; exact values are kept in the model and the CSS output.
- `@psdc/html-sync`: the HTML tab is an editor; text, semantic tags, attributes, order, grouping and deletions sync
  back. Layers can carry a semantic element and safe attributes.
- `npm run lab:fast`: production build of the lab (the tool is personal and localhost-only, so speed comes first).

**Phase 5 – Photoshop synchronization** ✅ (see [PHOTOSHOP-SYNC.md](PHOTOSHOP-SYNC.md); the UXP plugin is dropped by decision)
- `@psdc/sync`: re-import a newer save of the PSD as a three-way merge (last import · your document · new
  import). Layers matched by Photoshop layer id, then path, then unique name. Properties merge recursively:
  Photoshop-only changes apply, your edits are kept, real overlaps are conflicts (yours by default). Photoshop
  owns the tree; your additions, moves and deletions are kept; layers deleted in Photoshop that you edited are
  kept as orphans. Unchanged images keep their asset ids (content hash), so only changed pixels re-export.
- The baseline lives on the document (`baseline`, not serialized), so undoing an update restores it.
- `editor.replaceDocument`: whole-document replacement as one exact undo step (node and document-level changes).
- Lab: Update from PSD (or drop a same-name file), conflict review dialog, summary toast with Undo.
- Fixtures: `sync/poster.psd` and `sync/revised/poster.psd` (same name, a full round of Photoshop changes).

**Phase 8.1 – Projects** ✅ (see [PROJECTS.md](PROJECTS.md))
- `@psdc/project`: projects as folders (`project.json`, `document.json`, write-once PNG assets, snapshots),
  atomic writes, path validation, unreferenced-asset cleanup; lossless PNG on native zlib (a 113 MB layer saves
  in ~1 s and opens in ~1 s, bit-exact); size presets and blank documents.
- Lab: start screen (new-project presets, recent projects), New project dialog (design or sketch), Project menu,
  Save as project for an opened PSD, autosave with a save indicator, Ctrl+S, Alt+N, snapshots with restore as one
  undo step.

**Phase 8.2 – Place anything** ✅
- `@psdc/sync`: `placeDocument` / `placeImage` / `updatePlaced` / `prefixDocument`: placed PSDs and projects are
  prefixed groups with their own baselines (`doc.placedBaselines`, saved with projects), updated by the same
  three-way merge on just that group. Placed groups crop to their canvas.
- PhotoCraft renders now store an offset from their layer, so they follow the layer, its groups and placements
  (older documents with document coordinates still emit correctly).
- Adjustment layers use their own PSD's colour mode and bit depth (placed PSDs can differ from the host).
- Lab: Project → Place PSD or image… / Place project…, drop to place, Update from PSD targets the selected
  placed PSD, images open as documents.

**Phase 8.3 – Sketch workspace** ✅
- Sketch view (` toggles): code, the sketch at real size, transport, stats, parameters, console; canvas previews
  pause meanwhile. Shared `useSketch` hook for canvas and workspace previews.
- `@psdc/project`: code layers mirrored to `sketches/*.js|.frag` (unique names, removed with their layer), watched
  for outside edits (own writes ignored); server-sent events update the layer live; "Open in VS Code".

**Phase 8.4 – Parameters, time and transport** ✅
- Runtime: a virtual clock behind `performance.now()`, `Date.now()` and rAF timestamps (real time or fixed fps,
  length, loop); transport (play / stop / step), forward seeks in place, backward seeks by replay with the
  previous frame kept on screen; `psdc.time/frame/deltaTime/progress/…`; the loop guard moved to real time.
- `psdc.params()` with shorthands, folders, buttons (`psdc.on`), saved values that still fit win; GLSL uniform
  comments become parameters; props update in place.
- Lab: Parameters panel (slider, number, colour, choice, switch, vector, text, button; reset, reset all) in the
  Sketch view and the Code tab; declarations saved on the layer (`CodeNode.params`, `CodeNode.clock`).

**Phase 8.5 – File bar** ✅
- Menu bar (File · Edit · View · Layer · Sketch · Export) on Base UI Menubar, with submenus and check items.
- Files panel: projects with filter, open, inline rename (F2), duplicate, show in Explorer, delete to the trash with
  Undo; the open project's sketch files; trash with restore and empty. `@psdc/project`: duplicate, trash, restore,
  emptyTrash.

**Phase 8.6 – Rulers, guides, grid and snapping** ✅
- `@psdc/editor-core` guides: unit conversion (px/mm/in/%), ruler tick spacing, New Guide Layout, grid lines, equal
  spacing. Model: `guides`, `grid`, `ppi` (PSD resolution imported; print presets 300).
- Lab: rulers with pointer marker and units, guides (create, move, delete onto the ruler, exact entry, lock, clear,
  layout), grid and pixel grid, Snap / Snap To toggles, equal-spacing smart guides, resize snapping, exact
  single-layer snapping and whole-pixel moves; shortcuts Ctrl R, Ctrl ;, Ctrl ', Ctrl ⇧ ;, Ctrl Alt ;.

**Starters and examples** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md#starters-and-examples))
- A short Blank starter per library (22), modelled on each library's own first program (p5 editor, Shadertoy, three's
  "Creating a scene", PixiJS and Babylon playgrounds, Hydra, q5): fills the layer, transparent, moves on `psdc.time`,
  one or two `psdc.params`. The earlier starters are `EXAMPLES` with slider ranges (⋯ → Start over from, one undo
  step). GLSL runs Shadertoy shaders as pasted; q5's top-level `await Canvas()` style loads as a module.

**Phase 9.4 – Asset library** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md#asset-library-phase-94))
- Storage: `<project>/library/<name>` (models, KTX2 / image textures, HDR / EXR, video, audio, fonts, data; names
  validated, up to 1 GB a file), listed with a version that changes on every add, replace, rename or delete. Lab
  server: list, upload, rename, delete, reveal, and `/library-file/<version>/<name>` (cacheable, CORS open for the
  sandboxed previews, byte ranges for video).
- Runtime: `psdc.asset(name)` (any letter case; a path resolves by its file name; a missing file names what is there),
  `psdc.hasAsset`, `psdc.assets`. `psdc/three` (a module in the import map) with `load`, `loadGLTF`, `loadTexture`,
  `loadEnvironment`, `gltfLoader`, `ktx2Loader` and `manager`; loaders import on first use; a model's relative files
  come from the library by name. GLSL: `uniform sampler2D x; // asset=… wrap= filter= flip=`, Shadertoy `iChannel0`–`3`
  and `iChannelResolution` declared when used.
- Fixed: three's Draco and Basis decoders, found relative to `import.meta.url`, failed in the background thread (blob
  modules) and in exports (`data:` modules). The worker keeps each module's real URL; exports ask for
  `psdc-lib:/<path>`, answered from the decoders the page carries (only when a glTF's own extensions or a KTX2 file need them).
- Lab: Assets tab (drop or add files, copy the loading line for the layer's library, delete with a second click, show
  the folder); sketches that use assets wait for the library and re-run when it changes; exports include the files.
  Also fixed: leaving the Console tab crashed the view in newer Chrome (`scrollIntoView` returns a promise, which the
  effect handed React as its cleanup).

**Phase 9.3 – WebGPU** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md#webgpu-phase-93))
- Runtimes `webgpu` (three.js WebGPURenderer + TSL starter; `three/webgpu` and `three/tsl` in the import map and in
  exports) and `p5webgpu` (p5's WebGPU add-on, also loaded for any p5 sketch that uses `WEBGPU`, and inlined in exports;
  `createCanvas(…, WEBGPU)` falls back to WEBGL without an adapter). `isClassicRuntime` / `usesP5WebGPU` helpers.
- HUD: WebGPU devices, draw calls (triangles from the pipeline's topology), textures, buffers and pipelines, GPU time from
  the end of the frame's JavaScript to `onSubmittedWorkDone`, and the API in use (WebGPU, WebGL 2, WebGL 1, Canvas 2D).
- Background thread: the worker now starts from a `data:` URL, because Chrome gives blob workers in an opaque-origin
  page no secure context (and so no WebGPU); WebGPU sketches can render in the worker.

**Phase 9.2 – Background thread** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md#background-thread-phase-92))
- The preview page (and exported pages) hand their canvas to a worker started from the page's own runtime script; the
  worker runs the full runtime and the page relays host messages, pointer / wheel / key input and size. Worker
  stand-ins: `document` (the first canvas request gets the page's canvas, other elements explain themselves),
  `innerWidth` / `innerHeight` / `devicePixelRatio`, and the canvas dressed as an element (client sizes, pointer
  capture, root node) so OrbitControls works. Module graphs are fetched and rewritten to blob URLs, one instance per
  library. Model: `quality.worker` (default on for GLSL). Also fixed: a sketch started with the transport stopped now
  draws frame 0, so stepping starts from a picture.

**Phase 9.1 – Measure and scale** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md#performance-phase-91))
- Runtime: per-frame sketch JS time, draw calls and triangles (WebGL draw calls counted), live WebGL objects, GPU time
  (`EXT_disjoint_timer_query_webgl2`, one query per frame per context, only while the HUD or adaptive resolution needs
  it), JS heap, lost-context count and warning; render scale and adaptive resolution (steps of 15 % down while frames
  miss the target, 12 % back up after calm windows, a `resize` event each time). Model: `CodeNode.quality`.
- Lab: Sketch view **Performance** HUD (frame-time graph with the budget line) and **Quality** popover; starters re-read
  `devicePixelRatio` on resize. Exports honour the quality settings.

**Phase 6 – Creative coding** ✅ (see [CREATIVE-CODING.md](CREATIVE-CODING.md))
- TS / JSX / TSX sketches (Sucrase, line-preserving, compile errors on their line with the last good frame kept),
  multi-file sketches (relative imports linked through the import map; on disk under `sketches/<name>/`),
  React Three Fiber (one shared React bundle; JSX starter). Exports compile and inline the same way.
- `@psdc/code-runtime`: p5.js, three.js, GLSL and canvas sketches in sandboxed cross-site iframes (one process
  per code layer), frame meter, watchdog with fresh-site restart, loop guard, pause, dpr cap, WebGL cleanup,
  frame scheduler that removes duplicate animation frames.
- Lab Code tab: CodeMirror 6 editor with lint, completions and Prettier in a worker; live stats (fps, p95,
  worst, editor jank); live props; console; code layers on the canvas with opacity and blend mode.
- Exit criterion met end to end: a three.js scene layered into the poster with blend mode and editable props,
  now also running in the downloaded export.

- 19 starter templates across every popular library (Canvas 2D, WebGL 2, SVG, HTML, p5, q5, three.js, PixiJS,
  Two.js, Paper.js, Babylon.js, Zdog, GLSL, OGL, regl, Hydra, Matter.js, Tone.js, D3); any module sketch can
  import any library (plus cannon-es, Rapier, postprocessing, GSAP, Anime.js, simplex-noise); libraries are
  vendored offline and kept current automatically (tested, with rollback).

**Phase 7 – Standalone export** ✅
- Export dialog: folder (ZIP) or one HTML file (everything inline: images and masks as data URIs, sketches through
  sandboxed `srcdoc` frames); PNG or WebP images (AVIF when the browser can encode it; masks stay PNG); Google
  Fonts linked or embedded (downloaded and subset to the characters used, so the page works offline); sketch
  still frames (set from the Code tab or Sketch view, or captured at export) shown until each sketch draws.
- Code layers export as standalone sketch pages (`code/<layer>.html`) with the runtime and every imported library
  inlined; they run offline and from `file://` (verified in Chrome by a test).

## Fidelity history

| Date | Change | Overall | Adjustments | Effects | Text |
|---|---|---|---|---|---|
| 2026-11-30 | Baseline | 82.55% | 69.74% | 85.73% | 96.56% |
| 2026-11-30 | Adjustment layers + mask fix | **89.98%** | **85.66%** (rgb8: 94.15%, 16/22 exact) | 85.73% | 96.56% |
| 2026-12-01 | PhotoCraft adjustment math, depth/mode-aware filters, tent blur | **93.41%** | **92.99%** (rgb8 99.85, rgb16 99.91, rgb32 99.13, gray 100, cmyk ~75) | 85.85% | 96.62% |
| 2026-12-01 | + PhotoCraft raster tier (`--raster photocraft`) | — | + 24 Lab files open (89.6%) | **98.04%** | 96.62% |

## Fidelity baseline (2026-11-30)

`npm run fidelity fixtures/corpus`, threshold 0.1 — share of pixels matching Photoshop's composite:

| Corpus folder | Files | Mean similarity |
|---|---|---|
| text | 56 | 96.56% |
| smart-filters | 30 | 97.84% |
| layer-comps | 4 | 97.83% |
| effects | 37 | 85.73% |
| adjustments | 111 (+24 Lab files unsupported by ag-psd) | 69.74% |
| **all** | **238** | **82.55%** |

## Known gaps / next

- CMYK documents: Photoshop adjusts the ink channels; the page only has RGB, so ink-channel adjustments (invert,
  curves on inks, …) are approximated (~75%) and flagged per layer.
- Hue/saturation colour ranges, vibrance's boost and photo filter's ClipColor are approximated in the browser
  (exact in the reference math); color lookup reduces a 3D LUT to per-channel curves.
- Lab PSDs open through PhotoCraft's conversion (needs PhotoCraft installed).
- Text: the remaining difference (~3.4%) is glyph rasterization (Photoshop vs Chrome anti-aliasing), not
  placement: emitting with each font's real metrics measured in Chrome (`npm run fidelity -- --font-metrics`)
  leaves the corpus unchanged (96.58% vs 96.62%).

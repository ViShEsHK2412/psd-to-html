# PSD → HTML/CSS Creative Design Compiler — Research & Architecture Plan

*Status: research complete, no code written. Date: 2026-11-29.*

**How to read this document**

- **[V]** = verified by reading the cloned source / LICENSE / git history on 2026-11-29.
- **[P]** = proposal / design decision (not existing functionality).
- **[U]** = unverified (could not be confirmed — usually GitHub API star counts, which were rate-limited).

All repositories were cloned (blobless) and read; nothing from them was installed or executed.

---

## 0. Executive summary

1. **No existing project does what you want.** Every PSD→HTML repo on the list is either dead (2011–2019), unlicensed, raster-only, or a toy. The only one that attempts layout inference (generator-x) has been dead since 2015. **The conversion engine must be built**, but nearly every *ingredient* already exists.
2. **ag-psd is the right primary parser** [V]. MIT, actively maintained (last commit 2026-11-22), exposes almost everything Photoshop stores: group tree, layer IDs, fill opacity, all 10 layer effects, vector paths with shape origination (rect radii, ellipse), text style/paragraph runs + transform + warp, smart objects + ~60 smart-filter types, 16 adjustment types, artboards, layer comps, 8/16/32-bit. It does **not** render text or effects — that is our job.
3. **storytold/photocraft is not "open-sourced Photoshop"** — it is a *clean-room* Photoshop reimplementation in Rust (MIT OR Apache-2.0) [V]. Its value to us is large: (a) `crates/compose` is the most faithful open-source Photoshop layer-style/blend-mode rasterizer found, (b) **photocraft-corpus** contains 258 Photoshop-authored PSDs *with Photoshop's own render embedded* — a ready-made ground-truth test suite.
4. **The key architectural idea**: a compiler pipeline with an explicit *lowering decision* per element — `native-css` → `svg` → `raster` — driven by a **fidelity harness** that renders the output in headless Chromium and pixel-diffs it against Photoshop's composite. Fidelity becomes *measured*, not hoped for, and the "conversion report" you asked for falls out of it naturally.
5. **The editor should render live DOM inside an iframe** (not PixiJS/Konva/Fabric). The export target is HTML/CSS; a canvas editor would force us to re-implement CSS text/layout/blending and then prove it matches. Selection handles go in an overlay (Moveable); CSS editing via CodeMirror 6.
6. **Photoshop (UXP plugin) should be an optional "high-fidelity backend"**, not a requirement: it supplies Photoshop-rendered pixels for effects we cannot reproduce, accurate font info, and incremental change notifications. The file-only path must always work.
7. **Build the fidelity test harness before the converter** (Phase 0). It is the single highest-leverage investment.

---

## 1. Existing PSD-to-HTML/CSS solutions — landscape

| Category | Projects | State |
|---|---|---|
| Old Photoshop-side exporters | generator-x (Generator plugin), psdExport / psd2css (ExtendScript), Adobe generator-assets "Copy CSS" | All dead; useful only as formula references |
| File-parsing converters | kirkins/psd2html (Python) | Toy, unlicensed |
| Modern UXP plugins | wamsoft/uxp_psdexport, Abotareq/adobe-mcp, Eatless-404/ps-canvas-exporter | Asset exporters / bridges, **not** HTML converters |
| PSD parsers | ag-psd, psd.js v4, @webtoon/psd, psd-tools (Py), craft-psd (Rust), chinedufn/psd (Rust) | ag-psd + psd-tools + craft-psd are strong |
| Photoshop re-implementations | PhotoCraft (Rust, MIT/Apache), Krita (GPL), Graphite (MIT/Apache, no PSD import), Photopea (closed) | PhotoCraft is reusable |
| Commercial (closed) | Avocode (discontinued), Photopea, Zeplin, Locofy-type tools | Not usable [U for current state] |
| Recent hobby tools | its-mkt/pagefy (ag-psd + Claude, Korean e-commerce slicing) | No LICENSE → idea only |

GitHub search for "psd html" returns ~10.7k repositories, almost all student "PSD to HTML" exercises (hand-coded templates), not converters [V].

**Conclusion:** the market gap is real. The realistic plan is *compose existing parsers, formulas, compositors and test corpora into a new compiler*.

---

## 2. Detailed repository analysis

### 2.1 PSD parsing

#### ag-psd — https://github.com/Agamnentzar/ag-psd
- **License** MIT [V] · npm `ag-psd` 34.2.3 · deps: `base64-js`, `pako` only [V]
- **Activity** first commit 2015-12-25, last 2026-11-22, 270 commits; 39 commits in 2026 [V]. **Very frequent major bumps** (32.0 → 34.2.3 between 2026-10-23 and 2026-11-22) → pin exact versions and wrap behind our own normalizer.
- **Verified capabilities** (types in [`src/psd.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/psd.ts)):
  - Layer tree via `lsct` section dividers ([`src/psdReader.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/psdReader.ts) ~L502–532); group blend mode incl. pass-through from `sectionDivider.key`.
  - `Layer`: `children, top/left/bottom/right, blendMode, opacity, hidden, clipping, canvas/imageData`.
  - `LayerAdditionalInfo`: `id` (lyid), `fillOpacity` (iOpa), `mask`/`realMask` (feather, density), `vectorMask`, `vectorFill` (color/gradient/pattern), `vectorStroke` (width, dash, cap, join, alignment), `vectorOrigination` (keyOriginType 1=rect, 2=rounded rect, 4=line, 5=ellipse, 8=polygon + radii + bbox), `adjustment`, `placedLayer`, `artboard`, `filterEffectsMasks`, `comps`, `knockout`, `blendingRanges`, `engineData`.
  - ~88 tagged-block handlers in [`src/additionalInfo.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/additionalInfo.ts).
  - **Effects** (`LayerEffectsInfo`, psd.ts ~L228): `dropShadow[]`, `innerShadow[]`, `solidFill[]` (= color overlay), `stroke[]`, `gradientOverlay[]`, `outerGlow`, `innerGlow`, `bevel`, `satin`, `patternOverlay` (name/id only — **pattern pixels not linked**, zip-compressed patterns not read). Parsing: `parseEffects` in [`src/descriptor.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/descriptor.ts).
  - **Vector paths**: `BezierPath { open, operation (combine/subtract/intersect/exclude), knots[], fillRule }`.
  - **Text** (`LayerTextData`): `text, transform[6], antiAlias, orientation, warp, textOnPath, style/styleRuns, paragraphStyle/paragraphStyleRuns, shapeType (point|box), boxBounds, bounds`. Fonts from `ResourceDict.FontSet` ([`src/text.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/text.ts) ~L521). Predefined character/paragraph *styles* not supported.
  - **Smart objects**: `PlacedLayer { id, type, transform (4 corners), nonAffineTransform, warp, crop, filter (~60 smart filter variants) }`, embedded bytes in `psd.linkedFiles`.
  - **Adjustments**: brightness/contrast, levels, curves, exposure, vibrance, hue/sat, color balance, B&W, photo filter, channel mixer, color lookup, invert, posterize, threshold, gradient map, selective color.
  - **Document**: artboards, layer comps, saved paths, annotations; composite image (`psd.canvas`) when PSD saved with Maximize Compatibility.
  - **Color modes**: Bitmap/Gray/Indexed/RGB/CMYK → RGB; Lab/Duotone/Multichannel throw. 8/16/32-bit read; 8-bit write. PSB read/write.
- **Confirmed absent**: no rendering of text, effects or composites (no `fillText`/`shadowBlur`/`globalCompositeOperation` anywhere in `src/`).
- **Environment**: browser native; Node needs `initializeCanvas()` (e.g. `canvas` npm package) to decode pixels; works in Web Workers via OffscreenCanvas.
- **Security note**: README's untrusted-input section says lazy-decode helpers don't apply `totalMemoryLimit` → we must check dimensions ourselves.
- **Verdict: REUSE as primary parser.**

#### psd.js v4 — https://github.com/meltingice/psd.js
- MIT [V]; dormant 2017–2021, then a **complete TypeScript rewrite on 2026-11-16/17** (v4.0–4.2), single author [V].
- Normalized arrays for all 10 effects, `TypeTool.toCSS()` ([`src/type-tool.ts`](https://github.com/meltingice/psd.js/blob/master/src/type-tool.ts) ~L227), `pathToSvg()` ([`src/path-record.ts`](https://github.com/meltingice/psd.js/blob/master/src/path-record.ts)), patterns, Lab/Multichannel decoding. No write, no smart filters, 32-bit not decoded.
- **Verdict: STUDY** (`toCSS`, `pathToSvg`, pattern decoding — could fill ag-psd's pattern gap) / possible secondary parser. Too new to be primary.

#### psd-tools (Python) — https://github.com/psd-tools/psd-tools
- MIT [V]; v1.27.0, last commit 2026-11-25, 3,018 commits, ~weekly releases [V]. Has a compositor (effects compositing "limited").
- **Verdict: STUDY / offline test oracle** (cross-check parse results, generate reference renders in CI). Not embeddable in a TS app.

#### @webtoon/psd — https://github.com/webtoon/psd
- MIT; last commit 2023-07; effects "WIP" [V]. **AVOID** (stale).

#### chinedufn/psd (Rust) — MIT/Apache; pixels only. **AVOID.**

#### craft-psd (Rust, part of PhotoCraft) — https://github.com/storytold/craft-libs/tree/main/crates/psd
- MIT/Apache [V]. Claims lossless PSD/PSB read+write, ABR/ASL/ACO/GRD/PAT/ATN, wasm32 support [V from README/Cargo, fidelity claims U]. **STUDY / optional** if we adopt the PhotoCraft compositor.

### 2.2 Photoshop-side exporters & integrations

#### dumconstantin/generator-x — MIT [V], last commit 2015-03-03, 323 commits. Dead.
- Photoshop **Generator** plugin (Node): `generator.getDocumentInfo()` + `getPixmap()` ([`main.js`](https://github.com/dumconstantin/generator-x/blob/master/main.js), [`lib/Structure.js`](https://github.com/dumconstantin/generator-x/blob/master/lib/Structure.js)).
- Mapping in [`lib/Layer.js`](https://github.com/dumconstantin/generator-x/blob/master/lib/Layer.js): groups→div, text→span (**first style run only**, magic-constant line-height hacks), rounded-rect/ellipse shapes→div+border-radius else img, drop/inner shadow & glows→box-shadow, stroke→border, gradient→linear-gradient (radial emitted as linear — bug). No blend modes.
- **Only repo with layout inference**: [`lib/Relative.js`](https://github.com/dumconstantin/generator-x/blob/master/lib/Relative.js) (2,258 lines: `findRows`, `findColumns`, padding inference, relative positioning).
- **Verdict: STUDY** the row/column inference and effect formulas. Do not fork.

#### Adobe generator-core / generator-assets — MIT [V]
- [generator-core `lib/generator.js`](https://github.com/adobe-photoshop/generator-core/blob/master/lib/generator.js): `getDocumentInfo`, `getPixmap` (rendered *with effects*), `getSVG`, `getLayerShape`. Last commit 2026-02-22. Whether Generator still ships in current Photoshop: **[U]**.
- [generator-assets `lib/css/sontocss.js`](https://github.com/adobe-photoshop/generator-assets/blob/master/lib/css/sontocss.js) (dead 2019): **Adobe's own "Copy CSS" formulas** — opacity, mix-blend-mode, per-corner border-radius, shadow offset = (−cos·d, sin·d), border, text-shadow, font props.
- **Verdict: STUDY** `sontocss.js` as the canonical PS-effect→CSS reference.

#### wamsoft/uxp_psdexport (PSD Power Export) — MIT [V], 21 commits 2026-08-22→29. Young but solid.
- UXP panel (manifest v5, PS ≥ 26) + webview UI ([`plugin/main.js`](https://github.com/wamsoft/uxp_psdexport/blob/main/plugin/main.js)).
- **Raw layer pixels**: `imaging.getPixels({documentID, layerID, componentSize:8, applyAlpha:false})` → hand-written PNG encoder (CRC32/Adler32/`CompressionStream`), inside `core.executeAsModal`.
- **Pixels with effects**: batchPlay `make document from layer` → `getPixels` on temp doc → trim → close.
- Persists rules in the PSD's **XMP metadata** via batchPlay get/set — a great place to store *our* stable mapping data inside the PSD.
- Listens to `historyStateChanged`/`save` notifications for live refresh.
- Dev-only HTTP long-poll bridge ([`dev/debug-server.mjs`](https://github.com/wamsoft/uxp_psdexport/blob/main/dev/debug-server.mjs)) — pattern only; never ship the `eval`.
- **Verdict: REUSE/STUDY** — best reference for UXP per-layer pixel export.

#### Abotareq/adobe-mcp — **no LICENSE (all rights reserved)** [V], 1 commit (2026-09-21). Scaffold.
- Architecture [V]: UXP plugin = **WebSocket client** → Node bridge (`ws` server :3001 + Express :3002, request IDs + 5 s timeouts) → MCP server.
- [`uxp-plugin/walker.js`](https://github.com/Abotareq/adobe-mcp/blob/main/uxp-plugin/walker.js): batchPlay `get` per layer for `textKey` + `textStyleRange[]` (PostScript name, size, color), fill layer type, `AGMStrokeStyleInfo`, raw `layerEffects`.
- Bugs: font size ignores transform/`impliedFontSize`; trim export discards x/y offset.
- **Verdict: STUDY the bridge pattern; rewrite, don't copy.**

#### AdobeDocs/uxp-photoshop-plugin-samples — MIT [V], last commit 2026-08-18.
- **None** of the samples use `imaging`, `getPixels`, `layerEffects`, `textItem` [V] — they don't cover our extraction needs.
- Useful: [`io-websocket-example`](https://github.com/AdobeDocs/uxp-photoshop-plugin-samples/tree/main/io-websocket-example) (plugin↔Node), [`desktop-helper-sample`](https://github.com/AdobeDocs/uxp-photoshop-plugin-samples/tree/main/desktop-helper-sample) (socket.io + Electron helper), [`jszip-sample`](https://github.com/AdobeDocs/uxp-photoshop-plugin-samples/tree/main/jszip-sample) (batchPlay `exportSelectionAsFileTypePressed` = Quick Export PNG per layer), `typescript-webpack-sample` (skeleton).
- **Verdict: REUSE as plugin skeleton.**

#### kenpenn/psdExport (2011), kirkins/psd2html (2019), miguelsolorio/psd2css (2013) — **no LICENSE** on any [V]; raster-only / bounds-only; psd2css has real bugs (descriptor always reads the active layer; no recursion). **AVOID all three.**

#### Eatless-404/ps-canvas-exporter — MIT [V], 2 commits (2026). Full-canvas PNG export via doc duplicate + visibility toggling; slice reading heuristic. **AVOID** (tiny example of slice reading at most).

### 2.3 Photoshop reimplementations / compositors

#### storytold/photocraft — https://github.com/storytold/photocraft
- **What it is** [V]: a Rust, clean-room Photoshop-workflow image editor. README: "early alpha … not yet a Photoshop replacement". **It is not Adobe's code.** License **MIT OR Apache-2.0** (verified LICENSE-MIT: "Copyright (c) 2026 ArtCraft Team and the PhotoCraft contributors"); brand assets excluded (NOTICE). Last commit `d056dc4` 2026-11-29 (merge-queue batch #17856); >16k commits; visibly AI-agent driven (AGENTS.md, CLAUDE.md, merge-queue batches) → **expect heavy API churn**.
- **Stack**: ~29 crates; egui UI; wasm web build (`apps/photocraft-web`, WebGPU w/ WebGL2 fallback).
- **CPU reference compositor** [`crates/compose`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/lib.rs): blend modes, opacity × fill opacity, masks, clipping groups, pass-through vs isolated groups, adjustment layers, Dissolve; `#![forbid(unsafe_code)]`; rayon gated off on wasm.
- **GPU compositor** `crates/gpu` (wgpu/WGSL, `compose.wgsl` 1,603 lines) must match CPU within 1/255.
- **Layer effects** [`crates/compose/src/effects.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/effects.rs): Photoshop stacking order, "Blend Interior Effects as Group", drop-shadow knockout; exact Euclidean distance transforms for strokes/glows/chisel bevels ([`effects/distance.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/effects/distance.rs)); bevel/satin height maps ([`effects/bevel.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/effects/bevel.rs)); contour LUTs/noise ([`effects/paint.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/effects/paint.rs)); many edge-case tests.
- **Photoshop-exact blend math** [`psblend.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/psblend.rs) — corrections where Photoshop deviates from W3C formulas, derived from psd-tools blend-mode PSDs.
- PSD I/O via craft-psd → [`crates/io/src/psd_import.rs`](https://github.com/storytold/photocraft/blob/main/crates/io/src/psd_import.rs). Claimed round-trip fidelity numbers are [U].
- **photocraft-corpus** https://github.com/storytold/photocraft-corpus — MIT/Apache [V], 258 Photoshop-authored PSDs each storing Photoshop's own render; categories incl. `photoshop/effects` (37), `photoshop/text` (56), adjustments, smart filters [V].
- **Verdict: STUDY + selective REUSE**:
  - **Use the corpus immediately** as fidelity fixtures.
  - Use `photocraft-cli` headless as an optional offline rasterizer/oracle (spike in Phase 3).
  - Long-term option: a small Rust→wasm shim exposing "render layer N with effects → RGBA", or port specific algorithms (EDT stroke, glow, `psblend`) to TS/GLSL with attribution.

#### Others
- **Krita** (GPL) — `libs/image/layerstyles/kis_ls_*` full ASL/PSD layer-style implementation. **Study only** (GPL).
- **Graphite** (MIT/Apache) — Rust raster layer-style nodes; no PSD import. Study.
- **miniPaint** (MIT) — canvas2D filters, no PSD library. Avoid.
- **Photopea** — closed source (repo has only README/logos) [V]. Avoid.
- **glsl-blend** (MIT, dormant 2021) — ~25 separable GLSL blend modes, no hue/sat/color/luminosity, not Photoshop-exact at extremes. Reuse with fixes from `psblend.rs`.

### 2.4 Visual editors & document architecture

#### fizzexual/Prism — MIT [V], 50 commits, last 2026-10-10. **Closest architectural match.**
- Live DOM in an iframe ([`client/src/builder/DeviceFrame.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/DeviceFrame.jsx)): `doc.write` empty doc, 3 `<style>` tags (reset / generated / editor), React-portal into iframe body.
- Overlay outside the iframe for handles/guides, positioned from `getBoundingClientRect` ([`builder/Overlay.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/Overlay.jsx)).
- Model: `instances[id]` + `styles[id][breakpoint] = {cssProp: value}` ([`builder/model.js`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/model.js), [`store.js`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/store.js)); zundo snapshot undo.
- CSS gen [`cssGen.js`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/cssGen.js); static export zip [`exportSite.js`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/exportSite.js).
- **Three.js inside iframe DOM** with `canvas{pointer-events:none}` in edit mode ([`builder/ThreeBox.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/ThreeBox.jsx)) — exactly our code-layer pattern.
- Gaps: no code editor, no import, flow-layout oriented; `client/src/components/` is dead code.
- **Verdict: STUDY closely / lift patterns.**

#### open-pencil/open-pencil — MIT [V], 4,071 commits (2026-02-27 → 2026-11-29). Most serious editor examined.
- Vue + Bun monorepo, Rust crates, Tauri; renderer = own CanvasKit (Skia wasm/WebGL) build.
- Figma-like scene graph ([`packages/scene-graph/src/types.ts`](https://github.com/open-pencil/open-pencil/blob/master/packages/scene-graph/src/types.ts)); Yjs collab.
- Undo: labelled before/after diffs, merged during drags ([`packages/core/src/editor/history/`](https://github.com/open-pencil/open-pencil/tree/master/packages/core/src/editor/history)).
- **[`packages/dom-css`](https://github.com/open-pencil/open-pencil/tree/master/packages/dom-css)**: DOM/CSS export (html, css, constraints→left/right/calc, grid, text, tailwind, React/Vue) **and** import.
- **Two-way CodeMirror 6 code sync** with an anti-echo annotation ([`src/components/code-editor/layers/patch.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/components/code-editor/layers/patch.ts)). **Copy this pattern.**
- Imports .fig, SVG, HTML, PDF, PPTX… **no PSD** [V].
- **Verdict: STUDY + reuse selected MIT modules** (dom-css export rules, code-sync design). Don't fork (too big; canvas renderer fights a DOM target).

#### penpot/penpot — **MPL-2.0** [V] (file-level copyleft), Clojure/ClojureScript + Rust.
- Shapes `#{:frame :group :bool :rect :path :text :circle :svg-raw :image}` ([`common/src/app/common/types/shape.cljc`](https://github.com/penpot/penpot/blob/develop/common/src/app/common/types/shape.cljc)); flat uuid map; **change vectors with inverse changes for undo** ([`frontend/.../workspace/undo.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/data/workspace/undo.cljs)).
- Renderer: SVG by default; Skia-wasm behind `render-wasm/v1` flag (not default) [V].
- Code export is read-only Inspect ([`frontend/src/app/util/code_gen/style_css.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/util/code_gen/style_css.cljs)).
- **Verdict: STUDY** change/undo model and layout→CSS mapping. Don't reuse code (stack + license).

#### thomaslittle/vellum — MIT, 4 commits (likely AI-generated drop), WebGPU/Canvas2D, snapshot undo, per-node CSS snippet only. **AVOID.**

#### wavexnani/html-to-editableCanvas — **no LICENSE** [V], 6 commits. HTML → hidden iframe → `getComputedStyle` → Fabric objects; exports PNG/JSON only. Demonstrates exactly how structure is *lost* going to canvas. **AVOID.**

#### Other editor building blocks
| Tool | License | Use |
|---|---|---|
| **Moveable / react-moveable** | MIT | **Reuse** — drag/resize/rotate/snap/group on real DOM elements |
| **CodeMirror 6** | MIT | **Reuse** — CSS/HTML editors; transaction annotations make sync easy |
| Monaco | MIT | Alternative; heavier, better CSS IntelliSense |
| GrapesJS | BSD-3 | Considered; its own component/flow model conflicts with ours. Study only |
| Craft.js | MIT | Study (JSON node tree ↔ React resolver) |
| Onlook | Apache-2.0 | Study DOM→source mapping heuristics (`apps/studio/src/main/code/mapper/`) |
| Webstudio | AGPL-3.0 | Study only (license) |
| Plasmic | MIT SDK / AGPL platform | Study codegen approach |
| tldraw | proprietary license key | Avoid |
| Polotno | commercial | Avoid |
| Konva / Fabric / PixiJS | MIT | Not needed for the main editor (see §10) |

### 2.5 Testing, fonts, misc

| Tool | License | Use |
|---|---|---|
| **pixelmatch** | ISC, active | Reuse — AA-aware diff (Playwright vendors it) |
| **odiff** | MIT, active | Reuse for fast CI diff with ignore regions |
| **Playwright** | Apache-2.0 | Reuse — headless Chromium rendering + `ssim-cie94` comparator |
| Resemble.js | MIT, stale 2023 | Avoid |
| **fontkit** | MIT, active | Reuse — font metrics (ascender/descender/unitsPerEm) for baseline placement, PostScript name lookup |
| opentype.js | MIT | Alternative to fontkit |
| **google/fonts `METADATA.pb`** | data (OFL/Apache) | Reuse — has `post_script_name` per file [V on Roboto] → build PostScript-name → Google family index |
| FigmaToCode | GPL-3 | Study only; relies on Figma's own inferred auto-layout |

---

## 3. Reuse / fork / study / avoid

| Decision | Items |
|---|---|
| **Reuse as dependency** | ag-psd (pinned), Moveable, CodeMirror 6, fontkit, pixelmatch/odiff, Playwright, Vite, React, zustand + immer, csstree (CSS parse) [P], esbuild(-wasm) for export bundling [P] |
| **Reuse as data/fixtures** | photocraft-corpus (258 PSDs), psd-tools test PSDs, google/fonts METADATA |
| **Reuse code with attribution (MIT/Apache)** | UXP samples skeleton (websocket, TS-webpack), uxp_psdexport pixel-export + PNG encoder + XMP storage, sontocss.js formulas, psd.js `pathToSvg`/pattern decoding, photocraft `psblend`/effects algorithms (port), open-pencil dom-css rules & code-sync pattern, Prism iframe/overlay/ThreeBox patterns |
| **Optional backend (spike)** | photocraft-cli / compose → wasm as headless effect rasterizer |
| **Study only** | generator-x (`Relative.js` layout inference), Penpot (change model), Krita (GPL), Graphite, Onlook, Webstudio (AGPL), Plasmic, Craft.js, psd-tools compositor |
| **Fork** | Nothing. No candidate is close enough to justify inheriting its architecture |
| **Avoid** | psdExport, psd2html, psd2css, adobe-mcp code (unlicensed), ps-canvas-exporter, vellum, html-to-editableCanvas, @webtoon/psd, chinedufn/psd, miniPaint, Resemble.js, tldraw, Polotno |

---

## 4. Recommended technical architecture [P]

```
                       ┌──────────────────────────── optional ───────────────────────────┐
                       │  Photoshop + UXP plugin  ──ws──▶  local bridge (Node)           │
                       │  (rendered pixels, fonts,         (also hosts headless          │
                       │   change events, XMP ids)          rasterizer / Playwright)     │
                       └───────────────────────────────┬─────────────────────────────────┘
                                                       │
  .psd ──▶ [1 Parse]  ag-psd in Web Worker             │
             │                                         ▼
           [2 Normalize]  PSD-specific → Composition IR (our JSON model, §8)
             │
           [3 Analyze]    pass-through groups, clipping chains, adjustment scopes,
             │            font resolution, effect extents, text metrics
             │
           [4 Lower]      per node choose strategy: native-css | svg | raster | hybrid
             │            (rule table §6 + capability flags + user overrides)
             │
           [5 Assets]     crop/encode PNG/WebP, SVG paths, mask images, fonts
             │            (raster sources ranked: Photoshop > photocraft > ag-psd pixels)
             │
           [6 Emit]       HTML tree + CSS (tokens / base / composition) + runtime JS
             │
           [7 Verify]     headless Chromium render ▶ pixel diff vs PSD composite & per layer
             │            ▶ auto-escalate failing nodes to raster (configurable)
             ▼
        Conversion report  (native / svg / raster / approximated + diff scores)
             │
             ▼
        Editor (iframe DOM preview of the same emitter) ◀──▶ Composition store ──▶ Export
```

**Package layout (monorepo, pnpm workspaces)**

| Package | Responsibility |
|---|---|
| `@psdc/model` | Composition IR types, JSON schema, migrations, validation (zod) |
| `@psdc/import-psd` | ag-psd wrapper + normalizer (the only place that knows ag-psd types) |
| `@psdc/lower` | Feature analysis + strategy selection + reasons |
| `@psdc/emit-web` | IR → HTML/CSS/SVG/assets; pure function, used by editor *and* export |
| `@psdc/raster` | Raster fallback providers (ag-psd pixels, photocraft, Photoshop) |
| `@psdc/fidelity` | Playwright render + pixelmatch, per-node diff, report |
| `@psdc/runtime` | Tiny runtime for exported pages (scaling, code-node mounting) |
| `@psdc/code-nodes` | Three/R3F/p5/Canvas/GLSL adapters |
| `apps/editor` | React + Vite editor |
| `apps/bridge` | Local Node bridge (UXP websocket, headless rendering, file watching) |
| `plugins/photoshop-uxp` | UXP companion plugin |
| `fixtures/` | corpus PSDs + golden renders |

**Why a compiler architecture:** each stage is pure and testable, the IR decouples us from ag-psd churn, and the same emitter feeds editor preview and export (true WYSIWYG).

---

## 5. PSD parsing & Photoshop integration strategy

### 5.1 Answers to the stack questions

| Question | Answer |
|---|---|
| ag-psd as primary parser? | **Yes.** Most complete JS parser, MIT, maintained. Pin exact version; isolate behind `@psdc/import-psd`; use psd.js v4 / psd-tools as cross-check oracles in tests. Fill gaps (pattern pixels) from psd.js code or Photoshop. |
| UXP for unsupported features? | **Yes, as an optional high-fidelity tier.** Photoshop is the only exact renderer of bevel/satin/pattern/complex effects, warped text, smart filters, CMYK/ICC conversion. |
| Use Photoshop itself for exports? | **For raster fallbacks only**, and only when available. Never required. Primary: `imaging.getPixels` by layer ID (uxp_psdexport); with effects: temp document from layer. |
| DOM/CSS or canvas editor? | **DOM in iframe** (§10). |
| Keep HTML/CSS editable? | Model is source of truth; CSS is generated and round-tripped with csstree; unknown declarations preserved per node (§10.4). |
| Pixel-level accuracy? | Fidelity harness + auto-escalation (§7.3). Exactness is guaranteed only for rasterized nodes; native nodes are measured and reported. |
| Complex effects? | Decompose: CSS where math matches, SVG filters where CSS can't, raster otherwise; keep the *editable parameters* in the model even when the render is a raster so re-rasterizing is possible (§7). |

### 5.2 Fidelity tiers (user-selectable per import) [P]

| Tier | Requires | Raster source for fallbacks |
|---|---|---|
| **T0 File-only** | browser | ag-psd layer pixels (no effects) + cropped composite where layer is isolated; effects approximated |
| **T1 Headless rasterizer** | local bridge + photocraft-cli (spike) | photocraft compose (effects, blends, adjustments) |
| **T2 Photoshop** | Photoshop + UXP plugin | Photoshop-rendered pixels, exact fonts, live sync |

Important facts that shape T0 [V for ag-psd; semantics P]:
- Layer pixel data in a PSD is the layer's own content **without** layer effects, masks applied separately; text layers carry Photoshop's own rasterized text — usable as a text-fallback raster and as the per-layer diff reference.
- The composite exists only if the PSD was saved with "Maximize Compatibility" → the importer should warn if missing (fidelity check impossible in T0).

### 5.3 UXP companion plugin design [P]

- Skeleton from `typescript-webpack-sample` + `io-websocket-example`.
- Plugin is a **WebSocket client** to `ws://127.0.0.1:<port>` (UXP can't host servers; manifest network permission restricted to localhost) — pattern verified in adobe-mcp and Adobe's samples.
- Envelope `{requestId, command, args}` ↔ `{requestId, result|error}`, per-request timeouts, auto-reconnect.
- Commands:
  - `getDocumentManifest` → layer tree with IDs, bounds, boundsNoEffects, kinds.
  - `getLayerPixels(layerId, {withEffects, maskApplied})` → PNG bytes + offset (fix adobe-mcp's lost offset bug).
  - `getTextInfo(layerId)` → batchPlay `textKey` incl. `impliedFontSize`/transform, PostScript names, actually-installed font file paths if obtainable [U].
  - `getLayerEffects(layerId)` → raw `layerEffects` (cross-check ag-psd).
  - `subscribe` → `historyStateChanged`/`save` notifications → incremental re-import.
  - `writeXmpIds` → store our persistent mapping in XMP (as uxp_psdexport does).
- All document-mutating work inside `core.executeAsModal`; always close temp documents.

---

## 6. Photoshop → web feature mapping

Legend: **N** native CSS/HTML · **S** SVG · **R** raster · **A** approximation (flagged in report). All [P] unless noted.

### 6.1 Structure & compositing

| Photoshop | Web | Notes |
|---|---|---|
| Document / artboard | `.stage` div, fixed `width/height`, `position:relative; overflow:hidden` (N) | One stage per artboard |
| Group, **pass-through**, opacity 100% | plain `div` (N), `position:absolute`, no z-index, **no isolation** | An absolutely positioned element with `z-index:auto` and no opacity/filter/transform does not create a stacking context, so children still blend with layers beneath — matching pass-through |
| Group with blend ≠ pass-through, or opacity < 100% | `div` + `isolation:isolate` + `opacity` / `mix-blend-mode` (N) | |
| Pass-through group with opacity < 100% | A — CSS opacity forces isolation; push opacity down to children when they don't overlap, else accept/flag | |
| Stacking order | DOM order (N) | Avoid z-index unless needed |
| Opacity | `opacity` (N) | |
| Fill opacity | apply to *content* alpha only (fill color alpha / text color alpha / image via wrapper) while effects stay at full (N/A) | Raster content: split content and effects into sibling elements |
| Visibility | hidden layers emitted with `hidden` attribute or omitted (setting) | |
| Blend: normal, multiply, screen, overlay, darken, lighten, color-dodge, color-burn, hard-light, difference, exclusion, hue, saturation, color, luminosity | `mix-blend-mode` (N) | Photoshop deviations at extremes (dodge/burn edges) — photocraft `psblend.rs` documents them; verify with corpus |
| Soft light | `mix-blend-mode: soft-light` (A) | W3C soft-light formula differs from Photoshop's → measure |
| Linear dodge (add) | `plus-lighter` (N where supported) else R | |
| Linear burn, vivid/linear/pin light, hard mix, subtract, divide, darker/lighter color, dissolve | R (bake with layers below via compositor) or WebGL layer | CSS has no equivalent |
| Clipping mask (clipping chain) | wrapper with `mask-image: url(base-alpha.png)` + `mask-mode: alpha`; for vector bases `clip-path: path()` or SVG `<clipPath>` (N/S) | Base layer's alpha defines the clip |
| Layer mask (raster) | `mask-image` (luminance→alpha PNG, `mask-mode:luminance` or pre-converted) (N) | Density/feather: bake into mask PNG |
| Vector mask | `clip-path: path('…')` (N) or SVG mask when feathered (S) | Paths converted to element-local coords |
| Knockout, blending ranges ("Blend If") | R | |
| Transform (rotation/scale/skew on smart objects, text) | `transform: matrix(...)` with `transform-origin: 0 0` (N) | Non-affine / warp → R |

### 6.2 Content

| Photoshop | Web | Notes |
|---|---|---|
| Pixel layer | `<img>` (PNG/WebP/AVIF), cropped to bounds (N) | |
| Smart object | `<img>` of rendered layer pixels (N) + embedded original kept in asset library for later re-edit | Smart filters already baked in layer pixels |
| Shape: rect / rounded rect / ellipse (`vectorOrigination`) | `div` + `background` + `border-radius` (N) | Uses keyOriginType + radii [V available in ag-psd] |
| Shape: arbitrary path, booleans | inline `<svg><path>` with fill-rule (S) | Combine/subtract/intersect → compute with a path-boolean lib [P: e.g. paper.js/`path-bool`] or SVG mask; else R |
| Solid color fill layer | `div` background (N) | |
| Gradient fill/overlay: linear | `linear-gradient` (N) | Angle: CSS = 90° − PS angle; scale/alignment relative to layer vs. bounds; stop locations /4096; midpoints → extra interpolated stops |
| radial | `radial-gradient` (N) | |
| angle | `conic-gradient(from …)` (N) | |
| reflected | mirrored `linear-gradient` stops (N) | |
| diamond, noise gradients, smoothness ≠ 100% | S/R / A | |
| Pattern fill/overlay | `background-image` repeating tile (N) if pattern pixels available (psd.js / Photoshop), else R | ag-psd doesn't link pattern pixels [V] |
| Adjustment layer: invert, brightness/contrast (legacy), B&W/desaturate, hue (simple), exposure | wrap affected layers below in a group with `filter:` CSS function or SVG `feColorMatrix` (S/A) | Restructure tree: adjustment scope = siblings below within parent group |
| levels, curves, posterize, threshold, gradient map, channel mixer | SVG `feComponentTransfer` / `feColorMatrix` on the wrapper (S), `color-interpolation-filters: sRGB` | Exact for per-channel LUT math in 8-bit sRGB (verify) |
| selective color, color balance, vibrance, color lookup, photo filter, hue/sat (full) | R (bake via compositor/Photoshop) | |
| Clipped adjustment | filter on that single layer (S) | |

### 6.3 Layer effects

| Effect | Web | Notes |
|---|---|---|
| Drop shadow on rect/rounded/ellipse shape | `box-shadow` (N) | offset = (−cos θ·d, sin θ·d) (sontocss.js); spread px = size·spread%; blur ≈ size − spread → calibrate against corpus |
| Drop shadow on text | `text-shadow` (N/A) | No spread in text-shadow → A when spread > 0 |
| Drop shadow on image / arbitrary alpha | `filter: drop-shadow()` (N/A) | No spread; "layer knocks out drop shadow" ignored → A |
| Inner shadow (shapes) | `box-shadow: inset` (N) | Arbitrary alpha → SVG filter (feOffset/feComposite) (S) |
| Outer glow / inner glow (soft, simple) | `box-shadow 0 0` / inset (N/A) | Precise technique, contour, range, jitter, noise → R |
| Stroke (rect shapes) | `outline`/`border`/`box-shadow` spread per alignment (N) | inside/center/outside handled separately |
| Stroke (paths) | SVG stroke; outside/inside alignment via doubled width + clip/mask (S) | |
| Stroke (text) | `-webkit-text-stroke` + `paint-order: stroke fill` (A) | Center-aligned only natively |
| Color overlay | shapes/text: replace fill color (N); images: `mask-image: url(self)` + background color, with blend mode (N) | |
| Gradient overlay | same technique with gradient background (N) | |
| Pattern overlay | tile via mask technique (N if pixels) else R | |
| Bevel & emboss, satin, contours, noise | R (Photoshop > photocraft > none) | Keep params in model |
| Multiple effects of same type | multiple comma-separated shadows (N) | Order matters: PS stacking order (photocraft effects.rs documents it) |
| Blend modes on effects | separate sibling element for the effect with its own `mix-blend-mode` (N/A) | |

### 6.4 Text

| Photoshop | Web |
|---|---|
| Point text | `white-space: pre`, width auto, positioned by **baseline**: element top = baselineY − ascent(font, size) using fontkit metrics |
| Paragraph (box) text | fixed `width/height` from `boxBounds`; normal wrapping; flag line-break differences |
| Style runs | nested `<span>`s with per-run font/size/color/tracking (N) |
| Font size | `size × transform scale` (the `impliedFontSize` issue that adobe-mcp gets wrong) |
| Leading (auto) | `line-height: 1.2` (PS auto-leading 120%) else px |
| Tracking | `letter-spacing: tracking/1000 em` |
| Kerning (optical / metrics) | `font-kerning` (A for optical) |
| Faux bold / italic | `font-synthesis` / `-webkit-text-stroke` (A) |
| All caps, small caps, super/subscript, underline/strike | `text-transform`, `font-variant-caps`, `vertical-align`, `text-decoration` (N) |
| Paragraph: justification, indents, space before/after | `text-align`, `text-indent`, `padding`, `margin` (N) |
| Vertical text | `writing-mode: vertical-rl` (A) |
| Rotated/skewed text | `transform: matrix()` (N) |
| Warped text, text on path | SVG `<textPath>` for path text (S/A); warp → R with hidden accessible text |
| Anti-alias modes | ignored (A, browser AA) |

**Font resolution chain** [P]: (1) user-uploaded font files matched by PostScript name (fontkit); (2) Google Fonts index built from `METADATA.pb` `post_script_name`; (3) locally installed (`queryLocalFonts()` where permitted) / Photoshop-reported; (4) fallback stack + report entry. Export embeds font files **only** when the license permits (user confirms).

---

## 7. Strategy for unsupported features

### 7.1 The lowering decision
Each node gets `render.strategy ∈ {native, svg, raster, hybrid}` plus `render.reasons[]` (e.g. `"blend:vividLight"`, `"effect:bevel"`, `"text:warp"`). Rules from §6 are a declarative table so they can be tested and tuned. **Hybrid** = native content + rasterized effect layer behind it (e.g. editable text with a baked bevel image underneath) — keeps text editable while preserving looks.

### 7.2 Raster fallback rules
- Bake the **smallest possible scope**: a single layer with its effects; only bake *with layers below* when the blend mode requires it (non-CSS blends, adjustments that can't be expressed as filters) — and then mark the baked group as one raster node with the original children kept (hidden) in the model so they can be "un-baked" later.
- Bounds include effect extents (shadow distance + size, stroke width).
- Retina: export rasters at 2× by default (setting), `<img width/height>` at 1×.
- Text rasterized for fidelity keeps a real, visually hidden but selectable/accessible text copy (`color: transparent` overlay) so content stays searchable.

### 7.3 Fidelity harness (Phase 0 deliverable)
1. Render the emitted HTML in Playwright/Chromium at 1× with fonts loaded.
2. Diff the full stage against the PSD composite (pixelmatch; also SSIM).
3. Per-node isolation diff: render only node N (and its required context) vs. the layer reference (ag-psd layer pixels, or Photoshop/photocraft render with effects).
4. Score thresholds → `pass / approximate / fail`; optional **auto-escalate** failing native nodes to raster.
5. Report lists every node in four buckets (native / SVG / raster / approximated) with reason codes and diff %, plus heatmap images.
6. Run over photocraft-corpus + our own posters in CI; track scores over time (regression guard).

---

## 8. Composition document model

### 8.1 Principles [P]
- **Our own model, not PSD's.** PSD is just one importer. Fields describe *visual intent* (fills, effects, typography), not storage quirks.
- **Flat, normalized node map** (`nodes: {id: Node}` + `children: id[]`) like Penpot/Prism — cheap updates, easy patches/undo, stable references.
- **Base + overrides** for every PSD-derived node: `source` holds what came from Photoshop; user edits live in `overrides` (or are recorded via a per-property "edited" set). This is what makes re-import without losing manual edits possible (§5/§11 sync).
- Geometry in document pixels, local to parent (`x,y` relative to parent's box), plus an optional affine `transform`.
- Units: px, colors as `{r,g,b,a}` in sRGB 0–255 / 0–1 alpha; gradients as stop arrays; every number serializable.
- Versioned (`schemaVersion`) with migrations.

### 8.2 Common node properties
`id, name, type, parent, children?, x, y, width, height, rotation, transform?, opacity, visible, locked, zIndex? (derived from order), blendMode, isolation, mask?, clip?, effects[], render {strategy, reasons[], assetId?}, source? {kind:'psd', fileId, layerId, path[], contentHash, descriptorHash}, overrides?, customCss?, meta?`

Type-specific: `text {content, runs[], paragraph, mode: point|box, baseline}`, `image {assetId, fit, crop}`, `shape {primitive: rect|ellipse|path, radii?, path?, fillRule, fill, stroke}`, `group {passThrough}`, `adjustment {kind, params, scope: below|clipped}`, `code {runtime: three|r3f|p5|canvas|glsl|html, entry, props, assets}`.

### 8.3 Example: poster (background, typography, image, texture)

```json
{
  "schemaVersion": 1,
  "id": "doc_9f2c",
  "name": "Summer Festival Poster",
  "sources": {
    "psd_1": { "kind": "psd", "file": "festival.psd", "hash": "sha256:7ab1…", "importedAt": "2026-11-29T10:00:00Z", "width": 1080, "height": 1350, "colorMode": "RGB", "bitDepth": 8, "iccProfile": "sRGB IEC61966-2.1" }
  },
  "assets": {
    "img_hero":   { "kind": "image", "path": "assets/images/hero.webp", "width": 1640, "height": 1640, "scale": 2, "source": { "psd": "psd_1", "layerId": 14, "kind": "layer-pixels" } },
    "img_grain":  { "kind": "image", "path": "assets/images/grain.png", "width": 2160, "height": 2700, "scale": 2, "source": { "psd": "psd_1", "layerId": 22, "kind": "layer-pixels" } },
    "mask_hero":  { "kind": "mask",  "path": "assets/masks/hero-mask.png", "mode": "alpha", "source": { "psd": "psd_1", "layerId": 14, "kind": "layer-mask" } },
    "font_anton": { "kind": "font",  "postscriptName": "Anton-Regular", "family": "Anton", "provider": "google", "license": "OFL", "embed": true }
  },
  "root": "n_stage",
  "nodes": {
    "n_stage": {
      "id": "n_stage", "name": "Poster", "type": "stage", "parent": null,
      "children": ["n_bg", "n_hero", "n_title", "n_tagline", "n_grain", "n_scene"],
      "x": 0, "y": 0, "width": 1080, "height": 1350,
      "opacity": 1, "visible": true, "blendMode": "normal", "isolation": true,
      "fill": { "type": "solid", "color": { "r": 18, "g": 14, "b": 40, "a": 1 } },
      "render": { "strategy": "native" }
    },
    "n_bg": {
      "id": "n_bg", "name": "Background Gradient", "type": "shape", "parent": "n_stage",
      "x": 0, "y": 0, "width": 1080, "height": 1350, "rotation": 0,
      "opacity": 1, "visible": true, "blendMode": "normal",
      "shape": { "primitive": "rect", "radii": [0, 0, 0, 0] },
      "fill": {
        "type": "linear-gradient", "angle": 160, "psAngle": -70,
        "stops": [
          { "offset": 0,    "color": { "r": 255, "g": 94,  "b": 58,  "a": 1 } },
          { "offset": 0.55, "color": { "r": 214, "g": 36,  "b": 159, "a": 1 } },
          { "offset": 1,    "color": { "r": 40,  "g": 20,  "b": 90,  "a": 1 } }
        ]
      },
      "effects": [],
      "render": { "strategy": "native" },
      "source": { "kind": "psd", "psd": "psd_1", "layerId": 3, "path": ["Background", "Gradient Fill 1"], "descriptorHash": "d41f…" }
    },
    "n_hero": {
      "id": "n_hero", "name": "Hero Photo", "type": "image", "parent": "n_stage",
      "x": 130, "y": 210, "width": 820, "height": 820, "rotation": 0,
      "opacity": 1, "visible": true, "blendMode": "normal",
      "image": { "assetId": "img_hero", "fit": "fill" },
      "mask": { "type": "raster", "assetId": "mask_hero", "x": 130, "y": 210 },
      "effects": [
        { "type": "dropShadow", "enabled": true, "blendMode": "multiply",
          "color": { "r": 0, "g": 0, "b": 0, "a": 0.45 }, "angle": 120, "distance": 24, "size": 48, "spread": 0, "useGlobalLight": true }
      ],
      "render": { "strategy": "native", "reasons": ["effect:dropShadow→filter:drop-shadow"] },
      "source": { "kind": "psd", "psd": "psd_1", "layerId": 14, "path": ["Content", "Hero Photo"], "contentHash": "px:9e2a…", "descriptorHash": "c77b…" },
      "overrides": {}
    },
    "n_title": {
      "id": "n_title", "name": "Title", "type": "text", "parent": "n_stage",
      "x": 90, "y": 1010, "width": 900, "height": 170, "rotation": -4,
      "opacity": 1, "visible": true, "blendMode": "normal",
      "text": {
        "mode": "point",
        "content": "SUMMER\nFEST",
        "baseline": { "x": 90, "y": 1150 },
        "paragraph": { "align": "left", "spaceBefore": 0, "spaceAfter": 0 },
        "runs": [
          { "start": 0, "end": 11, "fontAsset": "font_anton", "fontSize": 140, "lineHeight": 0.9, "tracking": 20,
            "color": { "r": 255, "g": 245, "b": 230, "a": 1 }, "textTransform": "none" }
        ]
      },
      "effects": [
        { "type": "stroke", "enabled": true, "position": "outside", "size": 6, "color": { "r": 40, "g": 20, "b": 90, "a": 1 } },
        { "type": "bevel", "enabled": true, "style": "innerBevel", "technique": "chiselHard", "depth": 100, "size": 8 }
      ],
      "render": { "strategy": "hybrid", "assetId": "img_title_fx", "reasons": ["effect:bevel→raster-underlay", "effect:stroke(outside,text)→approx"] },
      "source": { "kind": "psd", "psd": "psd_1", "layerId": 31, "path": ["Type", "Title"], "descriptorHash": "aa01…" },
      "overrides": { "text.content": "SUMMER\nFEST 2027" }
    },
    "n_tagline": {
      "id": "n_tagline", "name": "Tagline", "type": "text", "parent": "n_stage",
      "x": 96, "y": 1210, "width": 640, "height": 60, "rotation": 0,
      "opacity": 0.9, "visible": true, "blendMode": "screen",
      "text": {
        "mode": "box", "content": "3 days · 40 artists · one beach",
        "paragraph": { "align": "left" },
        "runs": [ { "start": 0, "end": 31, "fontFamily": "Inter", "fontWeight": 500, "fontSize": 28, "lineHeight": 1.2, "tracking": 50,
                    "color": { "r": 255, "g": 255, "b": 255, "a": 1 } } ]
      },
      "effects": [],
      "render": { "strategy": "native" },
      "source": { "kind": "psd", "psd": "psd_1", "layerId": 33, "path": ["Type", "Tagline"] }
    },
    "n_grain": {
      "id": "n_grain", "name": "Paper Grain Texture", "type": "image", "parent": "n_stage",
      "x": 0, "y": 0, "width": 1080, "height": 1350,
      "opacity": 0.35, "visible": true, "blendMode": "overlay",
      "image": { "assetId": "img_grain", "fit": "fill" },
      "effects": [],
      "render": { "strategy": "native", "reasons": ["blend:overlay→mix-blend-mode"] },
      "source": { "kind": "psd", "psd": "psd_1", "layerId": 22, "path": ["Texture", "Grain"] }
    },
    "n_scene": {
      "id": "n_scene", "name": "Floating Sun (3D)", "type": "code", "parent": "n_stage",
      "x": 640, "y": 80, "width": 360, "height": 360,
      "opacity": 1, "visible": true, "blendMode": "screen",
      "code": {
        "runtime": "three",
        "entry": "code/floating-sun.ts",
        "props": { "color": "#ffb347", "speed": 0.6 },
        "assets": [],
        "fallbackAssetId": null,
        "interactive": false
      },
      "render": { "strategy": "native" },
      "source": { "kind": "user" }
    }
  }
}
```

### 8.4 Model → HTML/CSS (illustrative output)

```html
<div class="poster stage" data-node="n_stage">
  <div class="bg-gradient" data-node="n_bg"></div>
  <img class="hero-photo" data-node="n_hero" src="assets/images/hero.webp" width="820" height="820" alt="">
  <div class="title" data-node="n_title">
    <img class="title__fx" src="assets/images/title-fx.png" alt="">
    <p class="title__text">SUMMER<br>FEST 2027</p>
  </div>
  <p class="tagline" data-node="n_tagline">3 days · 40 artists · one beach</p>
  <img class="paper-grain-texture" data-node="n_grain" src="assets/images/grain.png" alt="">
  <div class="floating-sun" data-node="n_scene" data-code="three:floating-sun"></div>
</div>
```

```css
/* composition.css — generated from festival.psd; edit freely, re-import preserves overrides */
.poster       { position: relative; width: 1080px; height: 1350px; overflow: hidden; isolation: isolate; background: var(--c-night); }
.poster > *   { position: absolute; }
.bg-gradient  { left: 0; top: 0; width: 1080px; height: 1350px;
                background: linear-gradient(160deg, #ff5e3a 0%, #d6249f 55%, #28145a 100%); }
.hero-photo   { left: 130px; top: 210px; width: 820px; height: 820px;
                mask-image: url(assets/masks/hero-mask.png); mask-size: 100% 100%;
                filter: drop-shadow(-12px 20.8px 24px rgb(0 0 0 / .45)); }
.title        { left: 90px; top: 1010px; width: 900px; height: 170px; transform: rotate(-4deg); transform-origin: 0 0; }
.title__text  { font: 140px/0.9 "Anton", var(--font-fallback); letter-spacing: .02em; color: #fff5e6;
                white-space: pre; -webkit-text-stroke: 12px #28145a; paint-order: stroke fill; }
.tagline      { left: 96px; top: 1210px; width: 640px; font: 500 28px/1.2 "Inter", sans-serif;
                letter-spacing: .05em; color: #fff; opacity: .9; mix-blend-mode: screen; }
.paper-grain-texture { inset: 0; width: 1080px; height: 1350px; opacity: .35; mix-blend-mode: overlay; pointer-events: none; }
.floating-sun { left: 640px; top: 80px; width: 360px; height: 360px; mix-blend-mode: screen; }
```

(Offsets/blur values in this sample are illustrative; the real formulas are calibrated against the corpus.)

### 8.5 How it stays editable
- The emitter is a **pure function `emit(model) → {html, css, assets}`** run in the editor on every change (incrementally per node) and at export.
- Class names are stable slugs of layer names + collision suffix; `data-node` ties DOM ↔ model (stripped in "clean" export optionally).
- CSS edits are parsed back into the model (§10.4); visual edits rewrite only the affected rule.

---

## 9. HTML/CSS generation architecture [P]

**Layout strategy for fixed-size graphic compositions**
- **Default "Composition" mode**: one stage with exact pixel size; children absolutely positioned *relative to their parent group's box* (not the document) → moving a group moves its contents, and the code reads as a hierarchy instead of thousands of document-absolute coordinates.
- Groups: emitted as containers only when they matter (named group, has opacity/blend/mask/effects, or user wants it); trivial wrappers can be flattened (setting).
- Stacking by DOM order; z-index only for code nodes or explicit overrides.
- **Scaling**: stage keeps its design size; three output modes: `fixed` (as designed), `fit` (scale to viewport, ~10-line runtime or CSS `zoom`/`transform: scale(var(--s))`), `responsive` (later: opt-in flow inference à la generator-x Relative.js for UI-like PSDs — explicitly *not* default for posters).
- **Semantic touches without breaking fidelity**: text in `<p>`/`<h1>` (largest type → h1, setting), images with `alt` from layer name, decorative images `aria-hidden`.

**Emitter passes**
1. Tree pass: flatten trivial groups, compute local coordinates, decide wrappers needed for masks/clips/adjustment scopes.
2. Style pass: per node produce a declaration list (property → value) from model; merge user `customCss`.
3. Token pass: extract repeated colors/fonts/shadows into CSS custom properties (`tokens.css`).
4. Print pass: deterministic ordering, comments with PSD layer path, prettier formatting.

**CSS files**: `tokens.css` (custom properties, @font-face), `base.css` (reset, stage, scaling), `composition.css` (one rule per node, DOM order). Optional single-file inline mode.

**Assets**: content-hashed filenames (`hero.9e2a.webp`) to enable incremental re-export; WebP/AVIF for photos, PNG for crisp alpha/text fallbacks, inline SVG for small paths, external `.svg` for large.

---

## 10. Visual editing architecture [P]

### 10.1 Rendering: DOM in an iframe
Reasons (supported by the editor survey):
- WYSIWYG by construction — the preview *is* the export (fonts, text wrapping, mix-blend-mode, masks, filters all come from the same engine).
- Canvas editors (open-pencil, Penpot wasm, vellum) need a separate DOM/CSS projection to export; open-pencil needed a whole `dom-css` package + Blitz wasm layout to bridge the gap; html-to-editableCanvas shows how structure is lost.
- Code nodes (Three/p5/GLSL) are just `<canvas>` elements in the DOM (Prism ThreeBox pattern).
- Penpot moved toward Skia for thousands of vector shapes — a poster PSD has tens to a few hundred nodes; DOM is fine.

PixiJS/Konva/Fabric: **not needed**. A canvas may be used only for *editor chrome* if overlay performance ever becomes an issue.

### 10.2 Editor components
| Panel | Implementation |
|---|---|
| Stage | iframe (`srcdoc`/`doc.write`), emitter output; edit-mode stylesheet adds `pointer-events:none` on code canvases and hit-test helpers |
| Overlay | outside the iframe, screen-space; Moveable for drag/resize/rotate/snap/group; positions from `getBoundingClientRect` (Prism Overlay pattern) |
| Layer tree | virtualized tree over `nodes`; drag reorder, group/ungroup, visibility/lock |
| Inspector | typed controls for model fields (position, size, typography, fill/gradient editor, effects list, blend, opacity, mask) + "render strategy" with reasons + per-node diff score |
| Source | CodeMirror 6: `composition.css` (editable), HTML (read-only generated, per-node "eject to raw HTML") |
| Assets | asset library (images, masks, fonts, code modules) |
| Report | conversion report + diff heatmap overlay toggle |
| Preview | "clean" preview in new tab = actual export |

### 10.3 State, commands, undo
- zustand + immer; **every mutation is a command producing immer patches + inverse patches** (Penpot's change-vector idea, open-pencil's labelled edits); drags coalesce into one undo step.
- Patches double as the sync log for re-import conflict detection and (later) collaboration (Yjs could be adopted later; not in v1).

### 10.4 Visual ↔ source synchronization (honest scope)
- **CSS → model**: parse edited CSS with csstree; rules keyed by node class → known properties map to model fields (e.g. `left` → `x`, `mix-blend-mode` → `blendMode`, `linear-gradient` → fill); unknown declarations stored verbatim in `node.customCss`; unmappable rules (new selectors, keyframes, media queries) go to a preserved `custom.css`. Nothing the user writes is ever dropped.
- **Model → CSS**: visual edit regenerates only the touched rule and applies a minimal CodeMirror transaction tagged with an annotation so the editor doesn't re-parse its own echo (open-pencil `fromLayers` pattern).
- **HTML**: structure is owned by the tree; raw HTML editing is offered via "html" code nodes / ejected nodes, not by round-tripping arbitrary markup (that path is where sync breaks down).
- Parse errors: keep last valid model, show diagnostics inline.

---

## 11. Photoshop synchronization [P]

| Capability | Approach | Feasibility |
|---|---|---|
| Persistent layer IDs | Photoshop `lyid` (ag-psd `layer.id`) is stable per document across saves; duplicates get new IDs. Store `source.layerId` + layer path + content/descriptor hashes. Optionally write a doc UUID + mapping version into XMP via UXP | High |
| Detect changed layers | On re-import (file or UXP `save` event): match by layerId → fallback by path+name+bounds similarity; compare `descriptorHash` (properties) and `contentHash` (pixels) | High |
| Incremental asset export | content-hashed assets; only re-encode/re-rasterize changed nodes; UXP `historyStateChanged` for live mode | High |
| Preserve manual edits | **three-way merge per property**: old source ↔ new source ↔ overrides. Upstream-only change → apply; user-only → keep; both changed → conflict listed in a re-import dialog | Medium (well-defined, needs UI) |
| Deleted / new layers | deleted → node marked orphaned (kept if user edited it); new → inserted at matching tree position | Medium |
| Track PSD references | `sources` table with file hash; nodes reference `source.psd` | High |
| Web → Photoshop (reverse) | via UXP batchPlay `set` for simple properties (position, opacity, visibility, text content, color) — explicit "push to Photoshop" action, not live | Medium–low; text reflow/fonts make it lossy |
| Live bidirectional sync | Not planned for v1. Conflicting edit semantics (CSS-only properties have no PSD equivalent) make it inherently partial | Low |

---

## 12. Creative coding integration [P]

**Code node contract** (one interface, many runtimes):
```ts
interface CodeModule<P = Record<string, unknown>> {
  mount(el: HTMLElement, ctx: { width: number; height: number; props: P; assets: Record<string, string>;
                                time: () => number; mode: 'edit' | 'preview' | 'export';
                                pixelRatio: number }): CodeInstance<P>;
}
interface CodeInstance<P> { update?(props: P): void; resize?(w: number, h: number): void; dispose(): void; }
```
- Adapters: `three` (owns renderer/canvas, alpha:true for blending with layers), `r3f` (React root inside the element), `p5` (instance mode), `canvas2d`, `glsl` (fullscreen-quad fragment shader with `u_time`, `u_resolution`, `u_mouse`, `u_texture0..n` from asset library — e.g. a PSD layer exported as texture), `html` (raw snippet).
- Code nodes are ordinary composition nodes: position, size, opacity, `mix-blend-mode` all work because they're DOM elements (canvas with transparent background blends with layers below).
- Editor: modules authored in the CodeMirror pane or imported files; bundled on the fly with esbuild-wasm; run inside the stage iframe; `pointer-events:none` in edit mode; pause toggle; static `fallbackAssetId` poster frame (captured via `canvas.toDataURL`) for reports/thumbnails.
- Isolation: code runs in the stage iframe (same origin as preview, not the editor shell) — protects editor state; untrusted shared projects would need a cross-origin sandbox (later).
- Export: each module bundled with its dependencies (vendored by default; optional pinned CDN importmap like Prism).

This layer is deliberately independent: the converter never depends on it.

---

## 13. Standalone export strategy [P]

```
festival-poster/
├── index.html                 # stage markup, semantic text
├── styles/
│   ├── tokens.css             # custom properties, @font-face
│   ├── base.css               # reset, stage, scaling mode
│   ├── composition.css        # one rule per node, PSD-path comments
│   └── custom.css             # user's free-form CSS (preserved)
├── assets/
│   ├── images/  *.webp *.png *.avif (content-hashed, @1x/@2x)
│   ├── masks/   *.png
│   └── svg/     *.svg
├── fonts/                     # only license-cleared fonts; else <link> to provider
├── scripts/
│   ├── runtime.js             # ~1–3 KB: fit-scaling, code-node mounting
│   └── code/  floating-sun.js # bundled code modules
├── composition.json           # optional: model for re-opening in the editor
└── report.html                # optional: conversion report + diff scores
```
- No editor runtime in the export; no `data-node` attributes in "clean" mode.
- Works from `file://` (no fetch-based loading for core content) and any static host.
- Export options: single-file (inline CSS/base64 assets), image format/quality, @2x, scaling mode, embed fonts, include code nodes/fallback images only.
- Verification: export is re-rendered by the fidelity harness, so the report reflects the *exported* page.

---

## 14. Technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Text rendering mismatch** (PS text engine vs browser: kerning, hinting, line breaks, baseline) | High — text is the main native element | fontkit metrics for baseline; per-node text diff; box text width tolerance; hybrid raster fallback toggle; accept & report small deviations |
| **Missing / unlicensed fonts** | High | resolution chain + clear report; user upload; never embed without license confirmation |
| **Effect math approximations** (shadow size/spread, glow, stroke alignment) | Medium | calibrate formulas against photocraft-corpus; raster escalation via harness |
| **Blend-mode differences** (soft-light, extremes, 16/32-bit, color spaces) | Medium | corpus tests; raster fallback for non-CSS modes |
| **ag-psd churn** (3 majors in a month) | Medium | exact pin, adapter package, parser contract tests on corpus |
| **No composite in PSD** (Maximize Compatibility off) | Medium | detect & warn; T1/T2 rasterizer as reference |
| **Color management** (non-sRGB ICC, CMYK, 16/32-bit) | Medium | v1: sRGB/8-bit RGB fully supported; others converted with warning; Photoshop tier for exact conversion |
| **Large PSDs** (memory, hundreds of layers, 16-bit) | Medium | parse in Worker, skip pixel data on structure pass, lazy per-layer decode, dimension limits (ag-psd untrusted-input note) |
| **Malicious/corrupt PSD** | Medium | dimension/memory limits, worker isolation, timeouts |
| **Editor sync complexity** | High | model as single source of truth; CSS round-trip only; HTML structure via tree |
| **UXP API limits / Photoshop versions** | Medium | optional tier; feature-detect; minimum PS version (uxp_psdexport uses ≥26) |
| **PhotoCraft API churn / Rust toolchain** | Medium | treat as optional, pinned by git rev, behind `@psdc/raster` provider interface |
| **Browser differences** (Safari masks/blend modes) | Medium | Chromium is the reference; cross-browser report in export phase |
| **Scope creep** (creative coding, responsive layouts) | High | phase gating; converter success criteria first |
| **Licensing contamination** (GPL Krita, AGPL Webstudio, unlicensed repos) | Medium | study-only list; reuse only MIT/BSD/ISC/Apache/MPL-file-level |

---

## 15. Development roadmap

Each phase has a measurable exit criterion. Rough sizes assume one experienced developer.

### Phase 0 — Foundations & fidelity harness (1–2 weeks)
- Monorepo skeleton (pnpm, Vite, Vitest, Playwright), `@psdc/model` v0 schema.
- Fixture set: photocraft-corpus subset + 5–10 of your own posters (saved with Maximize Compatibility).
- `@psdc/fidelity`: render HTML in Chromium, pixelmatch vs composite, HTML report.
- **Exit:** a CLI renders any HTML vs any PSD composite and prints a diff score.

### Phase 1 — PSD inspection (1–2 weeks)
- ag-psd in a Web Worker; normalizer → IR (tree, bounds, visibility, opacity, fill opacity, blend, text runs, effects, masks, smart objects, adjustments — *parsed*, not yet rendered).
- Inspector app: layer tree + property JSON + per-layer pixel preview + composite.
- **Exit:** every corpus PSD imports without crash; IR snapshot tests.

### Phase 2 — Core HTML/CSS conversion (3–4 weeks)
- Emitter: stage, groups (pass-through vs isolated), images, solid/gradient shape primitives, SVG paths, text (point + box, runs, fonts via upload/Google index), opacity, CSS blend modes, drop/inner shadow, simple strokes, color/gradient overlay.
- Lowering table v1 + raster fallback from ag-psd pixels.
- Conversion report (4 buckets + reasons).
- **Exit:** your test posters reach ≥ target similarity (e.g. ≥ 98% pixels within tolerance on non-text areas), text is real HTML.

### Phase 3 — Visual fidelity (3–5 weeks)
- Raster masks, vector masks, clipping chains, adjustment layers (filter/SVG wrappers or bake), effect calibration on corpus, hybrid nodes, auto-escalation.
- **Spike:** photocraft-cli / compose-wasm as T1 rasterizer (go/no-go).
- **Spike:** UXP plugin MVP (manifest, websocket bridge, `getLayerPixels` with effects) as T2.
- Font resolution chain complete; color-mode warnings.
- **Exit:** corpus effect/text categories tracked in CI; no unreported approximations.

### Phase 4 — Visual editor (4–6 weeks)
- iframe stage + Moveable overlay, layer tree, inspector, CodeMirror CSS editor with round-trip, undo/redo, asset panel, report panel.
- **Exit:** edit text/colors/gradients/shadows/position visually and via CSS; both views stay in sync; undo works across both.

### Phase 5 — Photoshop synchronization (3–4 weeks)
- Source refs + hashes, re-import with three-way merge & conflict UI, incremental asset export, UXP live mode (`save`/history events), optional XMP mapping, simple "push to Photoshop".
- **Exit:** change a poster in Photoshop, re-import, manual CSS edits survive, only changed assets regenerate.

### Phase 6 — Creative coding (2–3 weeks)
- Code node contract, Three.js adapter first, then p5, canvas2d, GLSL, R3F; esbuild-wasm bundling; fallback frames.
- **Exit:** a Three.js scene layered into the poster with blend mode, editable props.

### Phase 7 — Standalone export (1–2 weeks; parts done earlier)
- Export folder/zip, clean mode, scaling modes, font embedding rules, bundled code nodes, export re-verification, cross-browser check.
- **Exit:** definition-of-success items 1–10 all demonstrable on one poster.

*Recommended reorder:* deliver a thin **Phase 7 export** right after Phase 2 (the emitter already produces it), so every later phase is tested end-to-end.

---

## 16. Exactly what to investigate first (in order)

1. **ag-psd** — [`src/psd.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/psd.ts) (all types), [`src/psdReader.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/psdReader.ts) (tree + pixels), [`src/descriptor.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/descriptor.ts) `parseEffects`, [`src/text.ts`](https://github.com/Agamnentzar/ag-psd/blob/master/src/text.ts), README "untrusted input" section.
2. **photocraft-corpus** — https://github.com/storytold/photocraft-corpus (`photoshop/effects`, `photoshop/text`) → our fixtures.
3. **Adobe `sontocss.js`** — https://github.com/adobe-photoshop/generator-assets/blob/master/lib/css/sontocss.js (+ generator-core [`lib/style.js`](https://github.com/adobe-photoshop/generator-core/blob/master/lib/style.js)) → effect→CSS formulas.
4. **psd.js v4** — [`src/type-tool.ts`](https://github.com/meltingice/psd.js/blob/master/src/type-tool.ts) `toCSS()`, [`src/path-record.ts`](https://github.com/meltingice/psd.js/blob/master/src/path-record.ts) `pathToSvg()`, `src/patterns.ts`.
5. **PhotoCraft compose** — [`effects.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/effects.rs) (stacking order), [`psblend.rs`](https://github.com/storytold/photocraft/blob/main/crates/compose/src/psblend.rs), `adjust/`; and `photocraft-cli` for the T1 spike.
6. **Prism builder** — [`DeviceFrame.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/DeviceFrame.jsx), [`Overlay.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/Overlay.jsx), [`ThreeBox.jsx`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/ThreeBox.jsx), [`cssGen.js`](https://github.com/fizzexual/Prism/blob/main/client/src/builder/cssGen.js).
7. **open-pencil** — [`packages/dom-css`](https://github.com/open-pencil/open-pencil/tree/master/packages/dom-css) export rules; [`code-editor/layers/patch.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/components/code-editor/layers/patch.ts) sync pattern; [`editor/history/`](https://github.com/open-pencil/open-pencil/tree/master/packages/core/src/editor/history).
8. **wamsoft/uxp_psdexport** — [`plugin/main.js`](https://github.com/wamsoft/uxp_psdexport/blob/main/plugin/main.js) (`walk`, `exportOne`, PNG encoder, XMP), [`plugin/manifest.json`](https://github.com/wamsoft/uxp_psdexport/blob/main/plugin/manifest.json).
9. **Adobe UXP samples** — [`io-websocket-example`](https://github.com/AdobeDocs/uxp-photoshop-plugin-samples/tree/main/io-websocket-example), `typescript-webpack-sample`, [`jszip-sample`](https://github.com/AdobeDocs/uxp-photoshop-plugin-samples/tree/main/jszip-sample).
10. **generator-x** — [`lib/Relative.js`](https://github.com/dumconstantin/generator-x/blob/master/lib/Relative.js) (only if/when responsive inference is pursued).
11. **Penpot** — [`undo.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/data/workspace/undo.cljs) + `common/src/app/common/files/changes.cljc` (change/inverse model).
12. **Moveable**, **CodeMirror 6**, **fontkit**, **pixelmatch**, **google/fonts `METADATA.pb`** — API reading before Phase 2/4.

---

## 17. Open decisions for you

1. **Deployment shape**: pure web app + optional local bridge (recommended), or desktop app (Tauri/Electron) bundling bridge + rasterizer?
2. **Photoshop availability**: do you have Photoshop ≥ 26 for the UXP tier? (Affects how hard we push T0 effect approximation.)
3. **PhotoCraft dependency**: accept a Rust toolchain for the T1 rasterizer, or prefer porting selected algorithms to TS/WebGL?
4. **Fidelity targets**: acceptable diff thresholds and default policy — "prefer editable (native) with approximations" vs. "prefer exact (raster) unless native passes".
5. **Font policy**: may exported projects embed fonts you upload (you confirm license), or always link?

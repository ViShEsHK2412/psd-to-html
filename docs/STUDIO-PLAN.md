# Studio plan: from PSD converter to a local creative studio

Goal (from the owner): one local tool, always on `localhost`, that is at the same time
**a PSD → HTML/CSS converter, a visual editor, and a creative-coding studio** for p5.js and
three.js practice and for complex 3D artwork. Start from a blank canvas or from PSDs, place PSDs
into an existing document (and documents into each other), mix layers and sketches freely.

This plan extends [PLAN.md](../PLAN.md) (phases 0–7). It was researched in 2026-12; sources are at
the end.

## 1. What exists today

- Composition model with PSD layers, groups, shapes, text, adjustments and **code layers**
  (three.js, p5, GLSL, canvas, HTML), each sketch isolated in its own process.
- Figma-style canvas and inspector, CSS/HTML source editing in both directions, undo for everything.
- Re-import from Photoshop with a three-way merge (Phase 5, first part).
- Export that runs offline, sketches included (Phase 7, first part).
- Hardware: the lab already renders WebGL on the **RTX 4060** (not the Intel UHD) in the automation
  Chrome; 144 Hz display; 16 GB RAM, i7-13620H.

### Owner decisions (2026-12)

- Local only, single user, never hosted or distributed: optimize for this machine, no accounts, no
  sharing, no git integration, no node editor (Blender + glTF import for modelling).
- Every popular creative-coding library, plus the plain Canvas/WebGL/SVG APIs, each with a starter
  template (done: §6).
- Libraries stay current automatically (done: §6).
- A simple file bar (new/open/save/rename/duplicate/delete), Photoshop rulers, guides, grid and
  snapping, and high-quality image and video export (§4, Phase 8 and 10).

## 2. Assessment of the idea

**Strong.** The model is already the hard part: a document where PSD layers, real HTML/CSS and live
code layers are siblings with positions, blend modes and opacity. Tools usually pick one of these —
canvas-sketch / fragment / ssam (sketch runners), cables.gl (node patching), three.js editor
(scene editing), Figma/Photoshop (layout) — none mixes them, and none turns the result into clean
HTML/CSS. Running only on localhost is an advantage: a Node server is always there, so the tool can
read and write project folders directly (no browser permission prompts), resolve npm packages and
serve large assets.

**Risks** (and how the plan avoids them):

| Risk | Mitigation |
|---|---|
| Becoming a mediocre everything-tool | Two clear workspaces over one model: **Design** (today's editor) and **Sketch** (code-first, full-screen viewport). Shared document, separate layouts. |
| Heavy 3D making the editor lag | Already solved structurally (sketch per process). Add worker rendering (OffscreenCanvas) and a resolution scale; never draw sketches through React. |
| WebGPU hype | Keep WebGL as the default; WebGPURenderer is opt-in per sketch. Benchmarks show WebGPU is not automatically faster in three.js (it wins on draw-call-heavy and compute work); its fallback to WebGL 2 makes the opt-in safe. |
| Losing work | Projects are folders on disk with autosave and snapshots, not browser storage. |
| Building a node editor / Blender clone | Out of scope. Use glTF from Blender; code is the authoring tool. |

## 3. Improvements beyond the request

1. **Projects as folders on disk** (`studio/projects/<name>/`): `composition.json`, `assets/`, and each
   sketch as a real `.js` file. Edit a sketch in the lab *or* in VS Code; either side hot-reloads the
   other. Git-friendly. Autosave + named snapshots.
2. **Sketch parameters with a schema**: `export const params = { count: { value: 400, min: 0, max: 5000 },
   tint: { value: '#ff8800' } }` → an auto-generated panel (sliders, colors, toggles, vectors, selects)
   with presets, randomize, and keyframes later. Same values stay editable for the export.
3. **Deterministic time**: one transport (play/pause/scrub/loop, fps) drives every sketch through
   `psdc.time` / `psdc.frame`, so a scrubbed or exported frame is exactly reproducible.
4. **Output**: PNG at 1×–8× (print sizes), PNG sequence, MP4/WebM via WebCodecs rendered frame by frame
   (never drops frames, works for scenes slower than real time), GIF; plus the existing web export.
5. **Asset library**: drop `.glb/.gltf`, HDR/EXR, textures, video, fonts; served by the local server with
   stable URLs; `psdc.asset('robot.glb')` in sketches; Draco/KTX2/meshopt decoders vendored offline.
6. **npm imports in sketches**: `import { createNoise3D } from 'simplex-noise'` resolved from local
   `node_modules` (installed with npm), bundled into exports the way three.js already is.
7. **Performance HUD for 3D**: fps, frame time, GPU time (timer queries), draw calls, triangles,
   textures/geometries in memory, context count; warnings before the 16-context browser limit.
8. **Practice mode**: a gallery of starter sketches (p5 basics → shaders → three.js lighting/PBR →
   instancing → post-processing → physics) with one-click "new sketch from template".

## 4. Roadmap

Rounds are ordered by value; each ends tested, documented, committed and pushed, like the phases so far.

### Phase 8 — Studio foundation ✅
- **8.1 Projects** ✅: new project (blank canvas with size presets: social, screen, print at 300 ppi,
  device, custom; white, black or transparent background; or a sketch project with one code layer
  filling the canvas), open, recent projects, autosave, snapshots (restore is one undo step); stored
  as plain folders (`~/Documents/PSDC Projects`, or `PSDC_PROJECTS_DIR`) through the local server.
  An opened PSD stays unsaved until **Save as project** (Ctrl+S). See [PROJECTS.md](PROJECTS.md).
- **8.2 Place anything** ✅: place PSDs (a cropped group with its own baseline, so "Update from PSD"
  works per placed PSD), images (PNG exact, JPEG, WebP, AVIF, GIF, BMP, SVG; scaled to fit, centred,
  full resolution) and other projects into the open document, above the selected layer; dropping a
  file onto an open document places it (a newer save of a placed PSD updates it); an image dropped
  with nothing open opens as a document of its size; opening a PSD is unchanged.
  See [PHOTOSHOP-SYNC.md](PHOTOSHOP-SYNC.md#placed-psds-phase-82).
- **8.3 Sketch workspace** ✅: code + real-size viewport + transport + params + console; ` switches
  Design/Sketch; in projects every sketch is a file in `sketches/` with two-way live reload (VS Code
  edits update the layer; lab edits are written back). See [CREATIVE-CODING.md](CREATIVE-CODING.md#sketch-view-phase-83).
- **8.4 Params + time** ✅: `psdc.params()` (sliders, colours, choices, switches, vectors, text, buttons,
  folders; GLSL uniforms from comments), saved on the layer with undo and reset; a virtual clock
  (real time or fixed fps, length, loop) with play/stop, step, seek, scrub, identical for every library.
- **8.5 File bar** ✅ (see [DESIGN.md](DESIGN.md#file-bar-phase-85)): a slim menu bar (File · Edit · View · Layer · Sketch · Export) and a file panel
  listing projects and their files (sketches, assets, PSDs): new, open, save (Ctrl+S; autosave
  anyway), save as, rename (F2), duplicate, delete (to an in-app trash with undo), reveal in
  Explorer, recent files. Plain folders on disk through the local server; no git.
- **8.6 Rulers, guides, grid, snapping (Photoshop)** ✅ (see [DESIGN.md](DESIGN.md#rulers-guides-grid-and-snapping-phase-86)): rulers on top/left in px / mm / in / % with the
  cursor position marked; drag from a ruler to create a guide; guides are movable, lockable,
  deletable (drag back to the ruler), with exact-position entry; **New Guide Layout** (columns, rows,
  gutters, margins, center) like Photoshop's View → Guides; grid with spacing and subdivisions;
  pixel grid at high zoom; **Snap To** toggles for guides, grid, layers (edges and centers), document
  bounds, and smart guides with equal-spacing and distance labels; Ctrl+; show guides, Ctrl+'
  show grid, Ctrl+R rulers, Shift+Ctrl+; snap. Guides and grid are saved per document and never
  exported. The current snapping (`snapRect` in editor-core) extends to these targets.

### Phase 9 — Heavy 3D (in parts)
- **9.1 Measure and scale** ✅: performance HUD (frame graph, the sketch's own JS time, GPU time from
  WebGL 2 timer queries, draw calls, triangles, live WebGL objects, canvas size, JS heap, the WebGL
  context budget with lost-context warnings); render resolution (100/75/50/25 %), pixel-ratio cap and
  adaptive resolution (aim for 30/60/120 fps, lowest 75–25 %), saved on the layer and used in exports.
- **9.2 Background thread** ✅: OffscreenCanvas worker rendering, on by default for GLSL and opt-in for
  three.js, Canvas 2D and WebGL; the whole runtime (clock, transport, params, HUD, capture) runs in the
  worker, the page relays input and size; a `document` stand-in hands over the canvas so the unchanged
  three.js starter and OrbitControls work; imports rewritten to blob URLs (no import maps in workers).
- **9.3 WebGPU** ✅: a three.js WebGPU + TSL starter (`three/webgpu`, `three/tsl` share three's core; three
  falls back to WebGL 2 by itself) and a p5.js WebGPU starter (p5's add-on loads for any p5 sketch using
  `WEBGPU`; without WebGPU, `createCanvas(…, WEBGPU)` becomes WEBGL). The HUD measures WebGPU too (API,
  draw calls and triangles per pipeline topology, buffers/textures/pipelines, submit-to-done GPU time);
  WebGPU also works in the background thread.
- **9.4 Assets** ✅: a per-project asset library (`library/` in the project folder; files dropped there show
  up) with an Assets tab in the Sketch view (add, drop, copy the loading code, delete); `psdc.asset(name)`
  gives any loader a URL; `psdc/three` loads glTF (Draco, meshopt, KTX2), OBJ/FBX/STL/PLY/USDZ, HDR/EXR
  environments, KTX2 and image textures, video, audio, fonts and data; GLSL samplers take images
  (`// asset=…`, Shadertoy `iChannel0`–`3`). Exports carry the files the code names and only the decoders
  they need; the decoders also load in the background thread.
- **9.5 Code intelligence**: npm imports for sketches; TypeScript IntelliSense for three/p5 in the editor.

### Phase 10 — Output (high-quality image and video)

Research: PhotoCraft (the open-source Photoshop) and FilmCraft (the same team's open-source Premiere
Pro), both by ArtCraft/storytold. PhotoCraft's **Export As**: format, quality, transparency and scale
with a live preview and file-size estimate; one-click Quick Export to PNG; PNG/TIFF keep 16-bit, TIFF
and OpenEXR keep 32-bit float, 8-bit formats warn when they reduce depth; real ICC colour management.
FilmCraft: a background render queue with progress/cancel; exact rational frame timing (integer ticks,
exact for 23.976/29.97/59.94); linear 32-bit float compositing; H.264 (CRF/CBR/VBR/2-pass), H.265 and
NVENC hardware encoding, ProRes 422 HQ, DNxHR, PNG sequences, GIF, WAV; presets (1080p, 2160p,
vertical) and user presets; scale to fit/fill.

What fits this tool (local, one machine, an RTX 4060 that hardware-encodes H.264, HEVC and **AV1**):

- **Export As dialog** (images): PNG, JPEG, WebP, AVIF, TIFF, and for pure WebGL/three.js sketches
  16-bit PNG/TIFF and float EXR (from float render targets; HTML/CSS compositing in browsers is
  8-bit, so mixed compositions export 8-bit with a clear note). Scale 0.25×–8× or exact pixels / print
  size at a DPI (A4/A3 @300 dpi), transparency, quality, sRGB or Display P3 with embedded ICC,
  supersampling (render 2–4× and downscale) for clean edges, live preview + size estimate; Quick
  Export PNG (Ctrl+Shift+E). Very large images render in tiles (camera view offsets for 3D; clip
  regions for the page) and are stitched without a size limit.
- **Renderer**: the local server drives a headless Chrome (already used by the fidelity harness) with
  deterministic frames (`HeadlessExperimental.beginFrame`): the exported frame is the same engine as
  the editor, pixel-exact, at any scale, including code layers.
- **Deterministic time**: sketches get a virtual clock (`requestAnimationFrame`, `performance.now`,
  `psdc.time`, `psdc.frame`, `psdc.progress` for loops) stepped exactly 1/fps per frame with
  rational frame rates, so heavy scenes render slower than real time but never drop or repeat a
  frame (FilmCraft's integer ticks; canvas-sketch's frame stepping).
- **Video**: frames piped to **ffmpeg** (local binary via npm): H.264 / HEVC / **AV1** on NVENC
  (fast, high quality: CQ or bitrate, 8/10-bit), x264/x265 CRF for maximum quality, **ProRes 422 HQ
  and ProRes 4444 with alpha** (for compositing in Premiere/AE/FilmCraft), PNG/EXR sequences, GIF
  with a generated palette, WebM VP9 with alpha. Quick in-browser path for a single sketch:
  WebCodecs + Mediabunny (no server round trip).
- **Quality extras**: motion blur by sub-frame accumulation (N samples per frame), supersampling,
  seamless loop helper.
- **Render queue**: background jobs with progress, ETA, cancel, retry; presets (Instagram 1080×1350,
  1080p30/60, 4K60, vertical 1080×1920, ProRes 4444 alpha, GIF loop, PNG sequence) and your own.
- **Audio** (Tone.js sketches): rendered offline (OfflineAudioContext) and muxed AAC/Opus/WAV.
- ~~Export polish from Phase 7~~ done: single-file HTML, WebP assets (AVIF where the browser can encode it), embedded fonts, sketch still frames.

### Earlier phases
Phases 3 and 4 are complete. Phase 5's Photoshop plugin is dropped (owner decision, 2026-12): the tool
stays independent of Photoshop; "Update from PSD" (three-way merge) and PhotoCraft cover sync and rendering.

## 6. Done in this round

- **Every popular library, with a starter template** (19 starters, grouped in the Add code layer menu):
  Built-in (Canvas 2D, WebGL 2, SVG, HTML), Processing (p5.js, q5.js), 2D (PixiJS, Two.js, Paper.js),
  3D (three.js, Babylon.js, Zdog), Shaders & WebGL (GLSL, OGL, regl, Hydra), Physics (Matter.js),
  Audio (Tone.js), Data (D3). Any module sketch can also import cannon-es, Rapier, postprocessing,
  GSAP, Anime.js and simplex-noise. Each library is pre-bundled once into one ES module (rolldown,
  cached), so ESM/CommonJS/UMD packages all load the same way, offline, and inline into exports.
  Every starter runs in Chrome in the test suite (small and large sizes, no errors).
- **Libraries stay current**: `npm run lab` checks npm at most once a day, installs minor/patch
  updates, re-runs every starter in Chrome and rolls an update back if one breaks; major updates are
  listed (`npm run libs:update -- --major` takes them, with the same test-and-rollback).

## 5. Machine setup (one-time)

- Windows Settings → System → Display → Graphics → Chrome → **High performance** (RTX 4060), and
  `chrome://flags/#force-high-performance-gpu` for WebGPU (laptops default WebGPU to the integrated GPU;
  `powerPreference` alone doesn't switch it). Check `chrome://gpu`: "WebGPU: Hardware accelerated".
- Plugged in, NVIDIA "Prefer maximum performance" for Chrome.

## Sources

- Export research: [PhotoCraft](https://github.com/storytold/photocraft), [FilmCraft](https://github.com/storytold/filmcraft), [FilmCraft architecture](https://github.com/storytold/filmcraft/blob/main/docs/architecture.md), [Mediabunny](https://github.com/Vanilagy/mediabunny), [MDN WebCodecs codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection), [Chrome WebCodecs](https://developer.chrome.com/articles/webcodecs), [three.js forum: tiled high-res export](https://discourse.threejs.org/t/rendering-only-portion-of-a-scene-stitching-it-back-together-for-real-high-resolution-exports/34861), [three.js forum: 16-bit canvas](https://discourse.threejs.org/t/how-to-convert-canvastexture-to-16-bit/45275), [canvas-record](https://npmjs.com/package/canvas-record)

- three.js WebGPU maturity and performance: [utsubo migration guide](https://www.utsubo.com/blog/webgpu-threejs-migration-guide), [three.js forum: WebGPURenderer slower than WebGL](https://discourse.threejs.org/t/why-webgpurenderer-performance-significantly-lower-than-webglrenderer/77629), [threejsresources: WebGPU vs WebGL](https://threejsresources.com/webgpu/vs-webgl)
- OffscreenCanvas: [three.js manual](https://threejs.org/manual/en/offscreencanvas), [web.dev](https://web.dev/articles/offscreen-canvas), [Evil Martians](https://evilmartians.com/chronicles/faster-webgl-three-js-3d-graphics-with-offscreencanvas-and-web-workers)
- WebGL context limit (16 per process): [Chromium graphics-dev](https://groups.google.com/a/chromium.org/g/graphics-dev/c/fmNedEEAYpA)
- Dual-GPU and WebGPU flags: [Chrome WebGPU troubleshooting](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips)
- p5 WebGPU mode: [p5 contributor docs](https://beta.p5js.org/contribute/webgpu/), [Dave Pagurek: WebGPU in p5.js](https://www.davepagurek.com/blog/p5-webgpu)
- Sketch tools: [canvas-sketch hot reloading](https://mattdesl.github.io/canvas-sketch/docs/hot-reloading.html), [ssam](https://npmjs.com/package/ssam), [fragment](https://github.com/raphaelameaume/fragment), [cables.gl](https://cables.gl/downloads)
- Recording: [canvas-record](https://npmjs.com/package/canvas-record), [MDN WebCodecs](https://developer.mozilla.org/Web/API/WebCodecs_API), [three.js forum: WebCodecs export artifacts](https://discourse.threejs.org/t/random-single-frame-pixel-artifacts-in-webcodecs-export-from-effectcomposer-meshphysicalmaterial-transmission/91369)
- Parameter panels: [Tweakpane](https://github.com/cocopon/tweakpane), [lil-gui](https://github.com/georgealways/lil-gui), [three.js forum on lil-gui](https://discourse.threejs.org/t/lib-why-changed-dat-gui-to-lil-gui/62124)
- Animation timelines: [Theatre.js](https://github.com/theatre-js/theatre)
- File System Access (rejected for projects in favour of the local server): [Chrome docs](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access)

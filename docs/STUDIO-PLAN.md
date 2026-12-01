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

### Phase 8 — Studio foundation (next)
- **8.1 Projects**: new project (blank canvas with size presets: 1080², 1920×1080, 4K, A4/A3 @300 dpi,
  phone, custom; or a full-window "sketch" canvas), open, recent projects, autosave, snapshots;
  stored as folders via the local server.
- **8.2 Place anything**: place a PSD into the current document as a group (its own source, so
  "Update from PSD" works per placed PSD — the model already keys sources), place images, other
  projects; open a PSD as a new project (today's behavior).
- **8.3 Sketch workspace**: code + full-size viewport + params + console; switch Design/Sketch with one
  key; sketches as files with two-way hot reload.
- **8.4 Params schema + panel, deterministic time + transport.**

### Phase 9 — Heavy 3D
- Worker rendering (OffscreenCanvas) for three.js/GLSL sketches; resolution scale and adaptive dpr.
- WebGPURenderer opt-in (TSL) with automatic WebGL 2 fallback; p5 WebGPU mode opt-in.
- Asset library + loaders (glTF/Draco/KTX2/meshopt, HDR/EXR env maps), `psdc.asset()`.
- npm imports for sketches; TypeScript IntelliSense for three/p5 in the editor.
- Performance HUD (GPU timer queries, draw calls, memory), context budget.

### Phase 10 — Output
- High-res still export (supersampled), PNG sequence, MP4/WebM (WebCodecs, frame-stepped), GIF.
- Export polish from Phase 7: single-file HTML, WebP/AVIF assets, font embedding, sketch poster frames.

### Completing earlier phases (interleaved)
- **Phase 3**: color balance, selective color, photo filter, color lookup; real font metrics (fontkit);
  effect calibration against the corpus.
- **Phase 4**: inline text editing on the canvas, Alt-measure redlines, canvas gradient handles,
  multiple fills.
- **Phase 5**: UXP Photoshop plugin for live sync and push-back (needs Photoshop installed to test).

## 5. Machine setup (one-time)

- Windows Settings → System → Display → Graphics → Chrome → **High performance** (RTX 4060), and
  `chrome://flags/#force-high-performance-gpu` for WebGPU (laptops default WebGPU to the integrated GPU;
  `powerPreference` alone doesn't switch it). Check `chrome://gpu`: "WebGPU: Hardware accelerated".
- Plugged in, NVIDIA "Prefer maximum performance" for Chrome.

## Sources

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

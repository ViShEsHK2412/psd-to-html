# Creative coding layers

Code layers run p5.js, three.js, GLSL and Canvas 2D sketches inside a composition. The goal is the
best frame rate the machine can give: a heavy sketch must never make the editor stutter, and editing
code must never make the sketch drop frames.

Package: [`@psdc/code-runtime`](../packages/code-runtime/src). Editor surface: the lab's **Code** tab.

## Architecture

```
Editor (localhost)                                          Preview (s-<layer>-<n>.localhost)
┌────────────────────────────────────┐   postMessage        ┌──────────────────────────────────────┐
│ CodeMirror 6 editor                │  run / pause /       │ sandboxed iframe (allow-scripts only)│
│  ├ syntax lint from the parse tree │  resume / props /    │  runtime bootstrap                   │
│  ├ completions (p5, THREE, GLSL)   │  dispose  ────────►  │   ├ frame scheduler (1 pump/frame)   │
│  └ Prettier in a Web Worker        │                      │   ├ meter: fps, avg, p95, worst      │
│ loop guard (Lezer) before each run │  ◄────────  stats    │   ├ dpr cap, WebGL context tracking  │
│ PreviewHost per code layer         │  (2×/s = heartbeat), │   ├ errors with user line numbers    │
│  ├ watchdog (3 s without heartbeat)│  errors, console     │   └ console forwarding (batched)     │
│  └ pause when hidden / off-screen  │  (batched, capped)   │  import map → vendored three / p5    │
└────────────────────────────────────┘                      └──────────────────────────────────────┘
```

### Why a different *site*, not just an iframe

Chromium only gives an iframe its own renderer process (and therefore its own main thread) when it
is cross-*site*: a different scheme or registrable domain. `preview.example.com` inside
`example.com` shares the editor's process and main thread. Every `*.localhost` name is its own site,
so the lab uses `s-<layer>-<n>.localhost`; production needs a separate registrable domain, like
Observable's `observableusercontent.com` or CodeSandbox's `*.csb.app`.

The layer name gives **one process per code layer**, so sketches can't slow each other down either.

**Measured.** These figures come from the lab on a 144 Hz display.

- Four sketches (three.js, p5, GLSL, canvas) run at the same time, each at 144 fps with 6.9 ms frames.
- A three.js scene with 20,000 instanced cubes, whose matrices are recomputed on the CPU every frame, also runs at 144 fps.
- While it runs, typing in the editor costs one display frame per keystroke: p95 7.3 ms. The editor recorded no frames over 50 ms.

### Fixes for problems found in testing

| Problem found | Fix |
|---|---|
| When several previews share a process, Chromium runs each document's `requestAnimationFrame` callbacks once per preview, about 4× per vsync with an identical timestamp. Every sketch would draw 2–4× per frame for nothing. | The runtime's frame scheduler runs all rAF callbacks from one native callback, at most once per distinct timestamp. It also gives each layer its own site. |
| A sketch stuck in an endless loop keeps its renderer process busy forever. Removing the iframe doesn't kill the process, and Chromium **reuses it for the next same-site preview**, so no new preview loaded for at least 12 s. | **Loop guard:** loops are instrumented and stopped after 1 s, with the line number. **Watchdog:** any other freeze is caught. **Site rotation:** after a freeze the layer moves to `…-<n+1>.localhost`, a fresh process. |
| When a resume message raced the first frame, the frame meter double-counted. | There is exactly one meter registration, scheduled through the frame scheduler. |
| 30 rapid reloads of a WebGL sketch could exhaust the browser's limit of about 16 live contexts. | Every run gets a fresh iframe. The old one first releases its contexts (`WEBGL_lose_context`). |

## Editing

| Capability | How |
|---|---|
| Editor | CodeMirror 6. It renders only visible lines, so long sketches stay fast. |
| Highlighting | JavaScript via `@codemirror/lang-javascript`; GLSL via a small tokenizer. |
| Lint | Syntax errors come from the incremental parse tree (no extra parser). Runtime errors from the preview are drawn on their line. |
| Completion | Scope-aware local names. Also p5 globals and hooks, `THREE.*` classes, GLSL built-ins and the `psdc` API. |
| Formatting | Prettier 3 (standalone, babel + estree) in a Web Worker, loaded on first use. **Shift+Alt+F** formats. |
| Running | Changes re-run 400 ms after the last edit, but only when the code parses: the last good frame stays up while you type. **Ctrl/⌘+Enter** or **Ctrl/⌘+S** runs immediately. |
| Parameters | `psdc.params({...})` declares controls (below); undeclared `psdc.props` values get controls inferred from their value. Changes apply live (`psdc.onProps(cb)`), no reload. |
| Console | `console.*` output is batched every 100 ms, capped at 500 entries per run and 300 kept. |
| Endless loops | Stopped after 1 s with *"An endless loop was stopped at line N"*. Add `// psdc-noprotect` to opt out. |

## Sketch view (Phase 8.3)

**`** (backquote; **Alt+`** inside the code editor) or the header's **Design | Sketch** switch opens the
code-first view of a code layer:

- code on the left; the sketch at its **real size** (the layer's width × height, scaled to fit, so
  `windowWidth`/`width` are what the design uses) on the right, with the transport under it, frame
  stats, and **Parameters** and **Console** tabs;
- a layer picker when the document has several sketches; **Run** restarts from frame 0;
- the canvas previews stop while the Sketch view is open (a sketch never runs twice);
- the view is remembered per browser.

**Sketches as files.** In a saved project, every code layer is also a file in
`<project>/sketches/` (`<entry>.js`, `.frag` for GLSL; unique names). The toolbar shows the file;
clicking it opens it in VS Code. Saving the file there updates the layer at once (one undo step,
*"Edit waves.js (on disk)"*), and edits made in the lab are written back to the file with the next
autosave. Neither direction echoes back. Files of deleted layers are removed.

## Parameters (Phase 8.4)

```js
const p = psdc.params({
  count: { value: 120, min: 10, max: 600, step: 10, folder: 'Particles' }, // slider
  speed: 1.5,                                                               // number
  tint: '#ff7a1a',                                                          // colour (OKLCH picker)
  shape: { value: 'circle', options: ['circle', 'square'] },               // choice
  trails: true,                                                             // switch
  offset: [0, 0],                                                           // vector (x, y[, z, w])
  title: 'Hello',                                                           // text
  reseed: () => randomSeed(Math.random() * 1e9),                            // button
});
// read p.count, p.tint… every frame; p is updated in place when a control changes
```

- The declaration is kept on the layer (`params`), so controls show even when the sketch isn't
  running, and exports carry it. Values live in `props` and are saved with the document; a saved value
  wins when it still fits its declaration, else the declared default is used.
- Each control is one undo step per gesture; a changed value shows a reset button (back to the
  declared default), and **Reset all** resets every one. Folders group controls.
- **GLSL**: commented uniforms are parameters, no JavaScript needed:
  `uniform float u_speed; // value=1 min=0 max=5 label=Speed`, `uniform vec3 u_tint; // value=#3366ff`
  (a colour), `uniform bool u_invert; // value=true`, `uniform vec2 u_offset; // value=0.25,0.5`. Values
  arrive as typed uniforms (numbers and booleans as float, colours as vec3, vectors as vec2–4).

## Time and transport (Phase 8.4)

A sketch's time is **virtual**: `performance.now()`, `Date.now()` and `requestAnimationFrame` timestamps
all read one clock that advances only when a frame runs. So pause, step, seek and loop work the same for
p5, three.js, PixiJS, GLSL and plain canvas, without changing the sketch.

| Clock | Behaviour |
|---|---|
| **Real time** (default) | Time follows the wall clock and stands still while stopped or hidden (no jump on resume). |
| **Fixed** (12–120 fps) | Every frame advances exactly 1/fps s: paced to real time when the sketch keeps up, never skipping a frame when it can't. Runs are reproducible frame for frame (what video export will use). |
| **Length** | Seconds; 0 = open-ended. Without loop, playback stops at the end, like a video. |
| **Loop** | `psdc.time` and `psdc.frame` wrap at the length: a seamless loop when the sketch draws from time. |

Transport: **Space** play/stop · **→ / .** next frame · **← / ,** previous frame · **Home** start · the
playhead scrubber (with a length). Going forward fast-forwards in place; going back replays the sketch
from frame 0 (sketches keep state, so this is the only exact way back), with the current frame kept on
screen until the replay catches up. Changing the mode or frame rate restarts the sketch; length and loop
apply live. The timecode is `m:ss.cc` in real time and `m:ss:ff` (frames) at a fixed rate.

In the sketch: `psdc.time` (s), `psdc.frame`, `psdc.deltaTime` (s), `psdc.fps`, `psdc.duration`,
`psdc.progress` (0–1 through the length), `psdc.playing`; GLSL gets `u_time` and `u_frame`. The editor's
frame meter, watchdog and endless-loop guard keep using real time.

## Starters and examples

- **Blank starter** (what Add code layer creates): each library's familiar first program (p5 `setup`/`draw`,
  Shadertoy's `mainImage` for GLSL, three's "Creating a scene" cube, q5's top-level `await Canvas()`, the
  Babylon playground scene, Hydra's `osc().out()`…), 10–40 lines: fills the layer, transparent background,
  moves on the sketch clock (`psdc.time`), one or two `psdc.params` controls. Layers are named after the
  library ("p5.js", "p5.js 2").
- **Examples** (⋯ → Start over from): the bigger demos, with proper slider ranges; "Blank starter" goes back.
  One undo step.
- **GLSL** accepts Shadertoy shaders as pasted: `mainImage` with `iTime`, `iResolution`, `iTimeDelta`,
  `iFrame`, `iMouse` (no `iChannel` textures). **q5** sketches written in q5's top-level style load as a
  module after q5; `setup`/`draw` sketches load as before.

## Performance (Phase 9.1)

**Performance** (Sketch view toolbar) shows a HUD over the preview:

| Figure | What it is |
|---|---|
| fps, frame graph | Frame times of the last ~3 s; the dashed line is the frame budget (60 fps, or the adaptive target). Bars over budget turn orange. |
| Sketch JS | Time in the sketch's own animation-frame callbacks per frame. High here and low GPU: the sketch is CPU-bound. |
| GPU | GPU time per frame across the sketch's WebGL 2 contexts (a `TIME_ELAPSED` timer query, measured only while the HUD is open or adaptive resolution is on). "n/a" when the GPU can't time. |
| Draw calls, triangles | Per frame, counted from WebGL draw calls (instancing included). |
| GPU objects | Live textures, buffers, programs and framebuffers: a number that keeps growing is a leak. |
| Canvas, resolution | The largest canvas in device pixels; the `devicePixelRatio` the sketch sees and the render scale (orange while adaptive resolution is below the chosen scale). |
| JS heap | Chrome's coarse heap figure. |
| WebGL contexts | Live contexts against the ~16 a page may keep (the oldest is lost past that); lost contexts are counted and logged with a hint. |

**Quality** (saved on the layer, used in exports):

- **Resolution** 100 / 75 / 50 / 25 %: the sketch sees `devicePixelRatio` = min(screen, cap) × scale, so a
  heavy shader renders a quarter of the pixels at 50 %, scaled up by the browser.
- **Pixel ratio cap** 1–3× (default 2).
- **Adaptive**: while frames miss the target (30, 60 or 120 fps) or the sketch's JS + GPU time nears the
  budget, the scale steps down 15 % at a time to the lowest you allow (75–25 %); after 1.5 s of calm (and
  not within 4 s of a step down) it steps back up toward the chosen scale.

Every change fires a `resize` event: read `devicePixelRatio` in your resize handler (three.js
`renderer.setPixelRatio(devicePixelRatio)`, p5 `pixelDensity(displayDensity())`, canvas
`canvas.width = innerWidth * devicePixelRatio`). The starters do; GLSL layers need nothing.

## Background thread (Phase 9.2)

**Quality → Background thread** renders the sketch in a worker (an OffscreenCanvas), so it never blocks the
page it sits on: in exports, scrolling and the rest of the page stay smooth however heavy the sketch is. On
by default for **GLSL**; opt-in for **three.js**, **Canvas 2D** and **WebGL** sketches (changing it restarts
the sketch). Other runtimes need the page (p5 and q5 load classic scripts, React needs the DOM).

- Most sketches run unchanged: the first `document.createElement('canvas')` returns the page's canvas,
  `document.body.append()` does nothing, `innerWidth`, `innerHeight`, `devicePixelRatio` and `resize` work.
  The three.js starter and OrbitControls work as they are.
- Input reaches the canvas, then `document`, then `window`, like bubbling: pointer events, wheel, clicks,
  context menu and keys. Pointer capture is taken on the page.
- No other elements: `document.createElement('img')` (and `new Image()`) throw with a hint. Load images
  with `createImageBitmap(await (await fetch(url)).blob())` or `THREE.ImageBitmapLoader`.
- The clock, transport, parameters, console, errors (on the right line), still frames and the HUD
  ("Thread: background") work the same. A stuck worker is stopped by the watchdog like a stuck page.
- Workers have no import maps, so the runtime fetches the sketch's modules and rewrites their imports to
  blob URLs (three's addons still share the sketch's three).

## Asset library (Phase 9.4)

Each saved project has an asset library: the files in its `library/` folder (Sketch view → **Assets**, or
put files in the folder yourself: **Show folder**). It takes models (`.glb`, `.gltf` + `.bin`, `.obj` +
`.mtl`, `.fbx`, `.stl`, `.ply`, `.usdz`), textures (`.ktx2`, `.png`, `.jpg`, `.webp`, `.avif`, `.gif`,
`.svg`), environment maps (`.hdr`, `.exr`), video, audio, fonts and data (`.json`, `.csv`, `.txt`).

- **Any sketch:** `psdc.asset('robot.glb')` is a URL for any loader: `fetch`, p5's `loadImage` /
  `loadModel`, `<video>`, Babylon. Letter case doesn't matter; a missing name throws an error listing
  what the library has. `psdc.hasAsset(name)` and `psdc.assets` (the names) help with optional files.
- **three.js:** `import { load, loadEnvironment } from 'psdc/three'`.
  `await load('robot.glb', renderer)` returns the glTF (`gltf.scene`, `gltf.animations`); Draco and meshopt
  compression just work, and KTX2 textures need the renderer. `scene.environment = await loadEnvironment('studio.hdr')`
  (HDR, EXR or an ordinary image as an equirectangular panorama). `load` also reads OBJ (with its MTL),
  FBX, STL, PLY, USDZ, KTX2 and image textures (sRGB), video (a playing `VideoTexture`), audio, JSON, text
  and fonts. A `.gltf`'s buffers and textures are found in the library by file name, even when the file
  points into folders. `gltfLoader(renderer)`, `ktx2Loader(renderer)` and `manager()` give the configured
  loaders for anything else. Works with the WebGPU renderer and in the background thread (video aside).
- **GLSL:** `uniform sampler2D iChannel0; // asset=noise.png` (any sampler name; options `wrap=repeat|clamp|mirror`,
  `filter=mipmap|linear|nearest`, `flip=false`). Shadertoy code that uses `iChannel0`–`3` or `iChannelResolution`
  without declaring them gets them declared.
- The Assets tab copies the line that loads a file in the layer's library (⧉), and deletes after a second
  click. A sketch that uses assets re-runs when the library changes.
- **Exports** carry the files the sketch's code names (plus a `.gltf`'s buffers and textures and an `.obj`'s
  `.mtl`) inside the page, so they work offline from disk. Only the loaders and decoders those files need are
  included: Draco, meshopt or Basis only for glTFs that use them (read from the file) or KTX2 files.
- Unsaved documents have no library: save as a project first.

## WebGPU (Phase 9.3)

Two starters (Add code layer):

- **Three.js WebGPU (TSL)**: `import * as THREE from 'three/webgpu'` and `import { … } from 'three/tsl'`.
  Materials are node materials written in TSL, which compiles to WGSL on WebGPU and to GLSL when three
  falls back to WebGL 2 (it does that by itself where WebGPU is missing; `forceWebGL: true` forces it).
  `three`, `three/webgpu` and `three/tsl` share one core, so addons work with either. Await
  `renderer.init()` before the first frame. TSL's `time` follows the sketch clock.
- **p5.js WebGPU**: `async function setup() { await createCanvas(w, h, WEBGPU); }`. p5's WebGPU mode is
  experimental in p5 2.x. The editor loads p5's WebGPU add-on for any p5 sketch that uses `WEBGPU`;
  where WebGPU isn't available the canvas is created in WEBGL mode instead (with a console note).

The HUD reads WebGPU like WebGL: **API** (WebGPU, WebGL 2, WebGL 1, Canvas 2D), draw calls and triangles
(counted from `draw` / `drawIndexed` with each pipeline's topology; indirect draws count as calls),
textures, buffers and pipelines, and **GPU** time measured from the end of the frame's JavaScript until the
queue reports the work done (`onSubmittedWorkDone`). WebGPU doesn't use the WebGL context budget.
WebGPU sketches can also render in the background thread.

## Runtimes

| Runtime | Code | Notes |
|---|---|---|
| `three` | ES module; `import * as THREE from 'three'` and `three/addons/…` resolve through an import map to vendored files | `renderer.setPixelRatio(devicePixelRatio)`: the runtime caps it at the layer's `pixelRatio` (default 2). |
| `p5` | Global mode (`setup`/`draw`) or instance mode | p5 2.x only auto-starts at page load, so the runtime starts global mode itself. |
| `glsl` | Fragment shader | `u_time`, `u_resolution`, `u_mouse`, `fragColor` provided; compile errors are reported with the line. |
| `q5` | Global mode, like p5 (faster, p5-compatible API) | The sketch loads before q5 so q5 finds `setup`/`draw` when it starts. |
| `canvas` / `webgl` / `svg` / `html` | ES module, no library | Plain Canvas 2D, raw WebGL 2, SVG DOM, HTML. |
| `pixi`, `two`, `paper`, `zdog`, `d3`, `ogl`, `regl`, `hydra`, `babylon`, `matter`, `tone` | ES module importing the library | The name records the starter template; any module sketch can import any library. |

### Languages and files (Phase 6)

- **Language** (the selector above the code): JavaScript, **TypeScript**, **JSX** or **TSX**. Sucrase compiles
  in the browser in about a millisecond and keeps line numbers, so errors point at your line. A compile error
  shows on its line while the last good frame keeps running; it clears when the code compiles again. JSX uses
  React's automatic runtime (no `import React` needed).
- **Files**: the tabs above the editor. **+** adds a file (`utils.js`, `lib/noise.ts`…), double-click
  renames it, **×** removes it (undo brings it back). Import them with relative paths, with or without the
  extension: `import { noise } from './lib/noise'`. Extra files go by their extension's language. Module
  sketches only (p5 and q5 load one classic script).
- **On disk** (projects): the main file is `sketches/<name>.<ext>` and extra files are
  `sketches/<name>/<file>`, all two-way with the lab.
- **React Three Fiber** (the `r3f` starter): `react`, `react-dom/client`, `react/jsx-runtime` and
  `@react-three/fiber` vendor into one shared bundle (one React) with a re-export module per import name;
  three.js stays the sketch's own, so three addons work alongside.

### Libraries

Module sketches can import every library in `LIBRARIES` (`packages/code-runtime/src/libraries.ts`):
`pixi.js`, `two.js`, `paper`, `zdog`, `d3`, `ogl`, `regl`, `hydra-synth`, `babylonjs`, `postprocessing`,
`matter-js`, `cannon-es`, `@dimforge/rapier3d-compat`, `tone`, `gsap`, `animejs`, `simplex-noise`, plus
`three` and `three/addons/…`. Each is installed with npm (exact versions, in `@psdc/code-runtime`) and
pre-bundled on first use into one ES module (rolldown, cached in `lab/.vendor-cache`), so ESM, CommonJS and
UMD packages load the same way, offline; three.js stays external so addons and postprocessing share it.
Exports inline the same bundles. Sandboxed sketches get in-memory `localStorage`/`sessionStorage`.

**Staying current**: `npm run lab` / `lab:fast` first run `tools/update-libraries.ts` (at most once a day):
minor and patch updates are installed, every starter template is run in Chrome, and an update that breaks
one is rolled back. Major updates are listed; `npm run libs:update -- --major` takes them with the same
checks. Offline, the check is skipped.

All sketches get `alpha`/transparent backgrounds by default, so a code layer composites with the
layers below it.

## Research summary (2026-11)

- **Editor: CodeMirror 6 over Monaco.**
  - CM6 is about 50–200 kB against Monaco's 1–5 MB. It works on touch, and renders only the viewport.
  - Replit and Sourcegraph moved from Monaco to CM6 for these reasons.
  - Monaco's one advantage, built-in TypeScript IntelliSense, can be matched with the TS language service in a worker (`@valtown/codemirror-ts`), which is the planned upgrade.
- **Bundling: none needed.**
  - The import map plus Blob URLs avoid esbuild-wasm (about 8 MB, more than 2 s to initialise) and `@babel/standalone`, the slowest option.
  - Sucrase is the choice once TS/JSX sketches are supported.
- **Isolation: OffscreenCanvas plus a worker suits three.js and GLSL only.** p5 needs the DOM. A cross-site iframe covers every runtime and still isolates the main thread.
- **Measuring:**
  - an in-sketch rAF meter (average, p95, worst);
  - the Long Animation Frames API in the editor ("Editor jank", Chromium 123+), to prove the editor stays smooth.

Sources:
- CodeMirror vs Monaco: <https://pkgpulse.com/guides/monaco-editor-vs-codemirror-6-vs-sandpack-in-browser-2026>, <https://blog.replit.com/codemirror>, <https://sourcegraph.com/blog/migrating-monaco-codemirror>
- Chromium out-of-process iframes and renderer architecture: <https://www.chromium.org/developers/design-documents/oop-iframes/>, <https://developer.chrome.com/docs/chromium/renderingng-architecture>
- Observable's security model: <https://observablehq.com/@observablehq/security-model>
- Sandpack's self-hosted bundler: <https://sandpack.codesandbox.io/docs/advanced-usage/client>
- p5.js editor preview domain: <https://github.com/processing/p5.js-web-editor/discussions/2668>
- Loop protection: <https://github.com/jsbin/loop-protect>, <https://blog.codepen.io/2014/10/29/preventing-infinite-loops-grid>
- Long Animation Frames API: <https://developer.chrome.com/docs/web-platform/long-animation-frames>
- Faster Sandpack transpiler: <https://codesandbox.io/blog/the-journey-to-a-faster-sandpack-transpiler>

## Limitations and next steps

- **Z-order in the editor.** Previews draw above the composition, because they live in another document and can't interleave with its layers. Opacity and blend mode do apply. The export (Phase 7) will mount sketches in place.
- **Export** (Phase 7): each code layer exports as `code/<layer>.html`, embedded in the stage as a
  sandboxed iframe at the layer's position, with its opacity and blend mode. The page inlines the runtime,
  the sketch and every library it imports (three.js core, addons and their relative imports as `data:`
  modules in an import map; p5's classic build), so the export runs offline and opened from disk
  (`file://`). p5's friendly-error system is off in exports (production; it also fetches translations).
  Imports of full URLs are kept and need the network. Still to come: a fallback still frame per sketch.
- **A frozen process lives until the tab closes.** The page can't kill it; the loop guard prevents almost all such cases.
- **Planned (Phase 9.5):** npm imports and TypeScript IntelliSense (`@types/three`, p5's types).

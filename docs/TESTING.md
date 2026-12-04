# Testing

psd-to-html is tested at four levels. All commands run from the repository root.

| Level | Command | What it proves |
|---|---|---|
| Unit | `npm test` | Value conversions, importer mapping, emitter output, export structure |
| Complexity | `npm test` (`tools/stress/complexity.test.ts`) | Every stress scenario at reduced size produces a valid, self-consistent export |
| Stress | `npm run stress` | Full-size scenarios: timing, memory, output size, correctness |
| Fidelity | `npm run fidelity -- <file\|dir>` | Pixel similarity between the HTML (rendered in Chrome) and Photoshop's own composite |

CSS source sync has its own complexity suite (`packages/css-sync/test`): every stress scenario must round-trip
through the CSS editor with zero edits, hostile input (unterminated comments, 50 KB strings, 2,000 nested
open braces, NUL bytes) must never throw, and 300 deterministic random declaration edits must always leave a
valid document that re-emits.

Layer operations (`packages/editor-core/test/structure.test.ts`) are tested for exact undo, canvas positions
kept across reparenting, clip-chain rules, 5,000 layers with 500-deep nesting (group, move into the deepest
group, duplicate a 1,000-node subtree, delete, ungroup, then undo everything) and a 400-step random fuzz of
mixed operations with undo/redo that must always leave a valid, emittable document.

The sketch runtime (`packages/code-runtime/test`) has two suites:

- **Loop guard** (Node): every loop form (labels, no braces, do…while, for…of/in, nesting, adjacent loops,
  loops in strings/comments/regexes), unchanged behaviour and line count, endless loops stopped with the
  right line, a 300-program fuzz comparing results with and without the guard, and 5,000 loops in ~200 KB.
- **Real Chrome** (skipped without Chrome): previews on another site (opaque origin); the host keeps
  rendering (> 30 frames in 2 s) while a sketch is frozen, the watchdog stops it and the next run starts on
  a fresh site; guarded loops stop with a line number; syntax/runtime/GLSL errors by line; pause holds
  frames and resume restarts them; rapid pause/resume never double-counts; reported fps never exceeds the
  display refresh for any runtime; four previews in one process each run their callbacks once per frame;
  live props; p5 and GLSL; 30 rapid WebGL reloads with no context exhaustion.

Measured in the lab (144 Hz display): four sketches at 144 fps each, a 20,000-instance three.js scene at
144 fps while typing in the editor at one frame per keystroke (p95 7.3 ms), zero editor frames over 50 ms.
See [CREATIVE-CODING.md](CREATIVE-CODING.md).

HTML source sync (`packages/html-sync/test`): every stress scenario round-trips with zero changes; text, tag,
attribute, reorder, regroup and delete mappings; event handlers and `javascript:` URLs never reach the output;
unbalanced markup blocks applying with a line number; hostile input never throws; a 200-edit random fuzz
(deletes, text edits, moves, attributes) keeps the document valid and emittable. This suite found an emitter bug:
style attributes of text runs with multi-word font families were not escaped.

Adjustments (`packages/emit-web/test/adjust-math.test.ts`, `adjust-svg.test.ts`): the reference math against
Photoshop's composites for every rgb8 corpus adjustment (mean error ≤ 0.6 levels; invert, levels, curves,
exposure, posterize, threshold exact), and every SVG filter graph simulated on the CPU with 8-bit intermediates
against the reference on random colours (selective color, black & white + tint, photo filter, hue/saturation
rotation and saturation, colorize, threshold, color balance).

Raster tier (`packages/raster/test`): layer keys match Export Layers to Files, the emitter swaps rendered layers
in as images, and (when PhotoCraft is installed) a real bevel PSD renders through it.

Libraries (`packages/code-runtime/test/vendor.test.ts`, `runtime.browser.test.ts`): every library bundles into
one ES module (three kept external), and every one of the 19 starter templates runs in Chrome for 2 s at a
small and a large layer size without errors.

Sketch clock and parameters (`runtime.browser.test.ts`, Phase 8.4): a fixed 30 fps clock steps exactly (time stands
still while stopped; `performance.now()` and rAF timestamps advance exactly 1/30 s per step); seeking forward in
place and backward by replay (the sketch sees frames 0…60 in order; the transport state survives; the frame kept on
screen is removed); a looping length wraps time and frame, and without loop playback stops exactly at the end;
`psdc.params` normalizes every shorthand, keeps saved values that fit, updates props in place and runs button
handlers; commented GLSL uniforms become typed parameters. Every library starter still runs under the virtual clock.

Guides (`packages/editor-core/test/guides.test.ts`): unit round trips (A4 at 300 ppi is 209.97 mm wide); ruler ticks
at a 1-2-5 step for px, mm and % at several zooms; guide normalization; guide layouts (filled and fixed centred
columns, rows, margins); grid lines; equal spacing (centres between neighbours, ignores far or unrelated boxes).

Project files (`packages/project/test`): duplicate copies document, assets and snapshots; trash, restore under a free
id when the old one was reused, empty trash, invalid trash ids rejected.

Sketch files (`packages/project/test`): unique file names per code layer, rewritten only when changed, removed with
their layer; outside edits are reported with the layer and code, the store's own writes are not.

Languages and files (`compile.test.ts`, `runtime.browser.test.ts`, Phase 6): TypeScript keeps every line; JSX uses
the automatic runtime; relative imports link with or without extension, nested and `../`; a TS sketch split over
three files runs, and a runtime error reports its TS line; the React Three Fiber starter renders with one WebGL
context. Exports (`export.browser.test.ts`): the R3F starter and a two-file TS sketch run offline from `file://`.

Export options (`packages/emit-web/test/emit.test.ts`, Phase 7): pre-encoded images are written under their own
extension and referenced; embedded fonts replace fonts.css; the single-file page inlines images as data URIs,
sketches through escaped `srcdoc` in sandboxed frames, and embedded fonts without a Google link. In the lab: a
single-file export with WebP and embedded subset fonts, and a sketch export with its still frame, opened and run.

Performance and resolution (`runtime.browser.test.ts`, Phase 9.1): the three.js starter reports exactly one draw call
and 24 576 triangles per frame, live WebGL objects, its canvas size and frame samples, and a GPU time once asked
(when the GPU supports timer queries); a sketch at 50 % renders 160 × 120 in a 320 × 240 box and resizes live to 25 %
and back with a `resize` event; adaptive resolution steps a 40 ms-per-frame sketch down to its lowest scale; a lost
WebGL context is counted and logged. In the lab: the HUD and Quality popover on the three.js starter.

Background thread (`runtime.browser.test.ts`, Phase 9.2): GLSL runs in a worker by default (stats, one context, the
page holding only the placeholder canvas, a 320 × 240 still frame) and on the page when turned off; the unchanged three.js
starter with OrbitControls runs in a worker with one shared three, and a drag on the page's canvas turns its camera; a
runtime error reports its line and an `<img>` request explains itself; a fixed clock steps frame by frame; a stuck
worker sketch is stopped by the watchdog while the host keeps rendering. Export: a three.js + OrbitControls layer and
the GLSL layer run in workers opened from disk.

WebGPU (`runtime.browser.test.ts`, Phase 9.3; the test Chrome has a real WebGPU adapter): the three.js WebGPU starter
renders the knot on WebGPU (API, draw calls, triangles, pipelines, buffers, a GPU time, no WebGL contexts, a still frame);
with `forceWebGL` three falls back to WebGL 2; it also runs on WebGPU in the background thread; the p5 WebGPU starter draws
on WebGPU, and on a preview page without `navigator.gpu` it runs in WEBGL mode with a note. Export: `three/webgpu`,
`three/tsl` and their core are inlined, p5's WebGPU add-on only when the sketch uses WEBGPU, and both starters start
offline from disk.

Asset library (`runtime.browser.test.ts`, Phase 9.4; small files made in `asset-fixtures.ts`): a sketch fetches a
library file by name in any letter case, and a missing name lists what is there; `psdc/three` loads a binary glTF, a
`.gltf` whose `buffers/tri.bin` is found by name, an HDR environment and a PNG texture, and three's Draco and Basis
decoders initialise, on the page and in the background thread; a GLSL `iChannel0` shows the PNG's red (read back from
a still frame), and a missing texture reports its uniform's line. Export (`export.browser.test.ts`): only the files the
code names (plus a `.gltf`'s buffer) are picked; the decoders come along only for Draco / meshopt / KTX2 glTFs;
`psdc/three` keeps only the loaders needed; the models, HDR, texture and decoders load offline from disk, on the page and
in a worker. Store (`project.test.ts`): add, list, replace, rename and delete with a changing version; hand-placed files
show up; unsafe and unsupported names are refused; duplicates keep the library.

Starters (`runtime.browser.test.ts`): every Blank starter and every example runs for 2 s at 64 × 48 and 400 × 300
without errors, and every Blank starter declares parameters; Shadertoy's default shader runs as pasted, and an error in
`mainImage` reports its line.

Code-layer export (`packages/code-runtime/test/export.browser.test.ts`): an exported project with a three.js,
three.js + OrbitControls, p5, q5, GLSL, canvas, PixiJS and Matter.js sketch is written to disk and opened via `file://` in Chrome:
every sketch starts with no errors, draws, and nothing is requested from the network. Every starter template
also runs for 3 s at a small and a large size without errors (this caught a negative-radius crash in the
canvas template).

Projects (`packages/project/test`): PNG round trip is bit-exact including colour under near-zero alpha (no
premultiplication loss); PNGs from other encoders (every filter type) and other colour types decode; each asset
object gets one write-once file, shared with the baseline; unpack decodes each file once; the store creates,
lists (most recent first), refuses a document whose assets aren't written, keeps assets a snapshot still uses,
collects the rest, and rejects ids and file names that would leave the project folder.

Photoshop re-import (`packages/sync/test`): layer matching by id and by path; an unchanged PSD changes nothing
(same node objects, every image reused); Photoshop-only changes apply with stable node ids; CSS edits (mapped
properties and custom declarations) survive a Photoshop change; a font size survives a text change; conflicts and
resolutions; added, removed and orphaned layers; your duplicates, code layers, moves and deletions; only changed
pixels produce new assets; font resolution kept; one undo step that also restores the baseline; idempotence; and
a 120-round fuzz of random Photoshop changes against random user edits (every user edit survives or is a conflict,
the document always validates and emits).

Colors (`packages/color/test`): every notation parses to the same color, every format round-trips, CSS Color 4
gamut mapping keeps lightness and hue, rgb() channels clamp, the model bridge keeps exact CSS values, and 2,000
random OKLCH colors format in all nine notations without NaN. Number-field math and Figma-style selection rules
have their own unit tests (`packages/editor-core/test`).

### Interaction performance (lab, 144 Hz display, 12-layer poster)

| Interaction | Before | After (dev server) | After (`npm run lab:fast`) |
|---|---|---|---|
| Drag a layer on the canvas | 28 ms median, 90 ms p95 | 6.9 ms, 11 ms p95 | 7.0 ms, 11.6 ms p95 |
| Drag in the color picker plane | — | ~80 ms | 14 ms, 20 ms p95 |
| Hue track / typing in editors | — | 7 ms | 7 ms |

Fixes: the canvas moves layers directly during a gesture (no React render per pointer event) and commits once
on release; edits render once (emit in the same render) and the panels use deferred values; the preview patches
markup only when the HTML changed. The dev server runs React in development mode; `npm run lab:fast` serves a
production build for daily use.

`npm run batch -- fixtures/corpus` is an additional smoke test: it converts every real Photoshop file in a folder and summarizes failures and approximation reasons.

## Stress & complexity scenarios

Defined in [`tools/stress/scenarios.ts`](../tools/stress/scenarios.ts); each is deterministic and size-parameterized.

| Scenario | What it pushes |
|---|---|
| `many-layers` | Thousands of mixed shape/text/pixel layers in one flat document |
| `deep-nesting` | Groups nested N levels deep, alternating pass-through/isolated, with opacity |
| `complex-text` | Hundreds of style runs, multiple paragraphs, box text, CJK, Arabic, emoji, `<script>` and `&` in content, rotation, 2× transform, warp |
| `effect-heavy` | Every Photoshop layer style enabled on shapes, text and pixel layers, plus fill opacity |
| `blend-stack` | Full-canvas textures with all 27 blend modes, masks, clipping chains, isolated groups |
| `edge-cases` | Empty/hidden groups, zero-size, off-canvas, zero opacity, duplicate/empty/unicode/hostile names, vector masks, pattern fills, adjustments, empty text |
| `huge-canvas` (`--heavy`) | 6000×6000 canvas with three full-size pixel layers and a mask |

Every scenario's output is checked by [`tools/stress/checks.ts`](../tools/stress/checks.ts):
valid model, one report entry per layer, unique CSS classes, every referenced file exists, no injected
`<script>`/`</style>`, balanced HTML tags and CSS braces, valid JSON outputs.

### Results (2026-11-30, Windows 11, Node 22)

| Scenario | Size | Layers | PSD | Read | Normalize | Emit | Export | Output | Peak memory | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| many-layers | 3,000 | 3,000 | 10.4 MB | 200 ms | 82 ms | 23 ms | 430 ms | 6.4 MB | 133 MB | ✅ |
| many-layers | 10,000 | 10,000 | 34.2 MB | 643 ms | 198 ms | 70 ms | 813 ms | 21.3 MB | 220 MB | ✅ |
| deep-nesting | 100 | 201 | 0.2 MB | 17 ms | 11 ms | 2 ms | 87 ms | 1.2 MB | 115 MB | ✅ |
| deep-nesting | 1,000 | 2,001 | 1.1 MB | 43 ms | 45 ms | 573 ms | 862 ms | 92.5 MB | 226 MB | ✅ |
| complex-text | 400 runs | 5 | 0.3 MB | 16 ms | 14 ms | 3 ms | 79 ms | 0.2 MB | 54 MB | ✅ |
| effect-heavy | 300 | 300 | 2.3 MB | 45 ms | 20 ms | 7 ms | 89 ms | 2.4 MB | 58 MB | ✅ |
| blend-stack | 60 | 65 | 114.6 MB | 177 ms | 257 ms | 1 ms | 4,178 ms | 49.2 MB | 527 MB | ✅ |
| edge-cases | — | 16 | <0.1 MB | 2 ms | 2 ms | 0 ms | 13 ms | <0.1 MB | — | ✅ |
| huge-canvas | 6000² | 3 | 213 MB | 678 ms | 953 ms | 1 ms | 7,083 ms | 17.3 MB | 1.83 GB | ✅ |

### Findings

- **No crashes** at any size tested, including 10,000 layers and 1,000-level nesting (no stack overflow).
- **Export time is dominated by PNG encoding** of large pixel layers (blend-stack, huge-canvas). Candidates: WebP output, worker-parallel encoding.
- **Output size grows quadratically with nesting depth**: each layer records its full layer path in
  `composition.json`, `report.json`, `layers.json` and the export README. Negligible at realistic depths (< 30); 92 MB at 1,000 levels.
- **Memory**: a 6000×6000 document with three full layers peaks at ~1.8 GB in Node. The browser lab will struggle well before that; large files should be converted with the CLI.
- **Security**: layer names and text are untrusted. Text is HTML-escaped; CSS comments derived from layer names are neutralized (`*/`, `<`, `>`), verified by the edge-case scenario.

## Fidelity baseline

See [PROGRESS.md](PROGRESS.md#fidelity-baseline-2026-11-30). Photoshop-authored test files come from the
[PhotoCraft corpus](https://github.com/storytold/photocraft-corpus) (`npm run corpus`).

# psd-to-html

**A Photoshop-to-web compiler.** It reads a `.psd` file and rebuilds it as structured, editable HTML and CSS:
real text instead of pictures of text, CSS gradients, shadows and blend modes instead of baked pixels,
SVG for vector shapes, and the original layer hierarchy as nested elements. Where the web cannot reproduce
a Photoshop feature, it falls back to Photoshop's own pixels, and it reports exactly which layers went which way.

```
poster.psd  ──►  index.html + css/ + assets/ + report
```

> Status: early development. Import, conversion, export, the conversion report and the fidelity harness work
> on real Photoshop files. The visual editor, Photoshop sync and creative-coding layers are planned —
> see [Roadmap](#roadmap).

---

## Contents

- [Why](#why)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Commands](#commands)
- [What a conversion produces](#what-a-conversion-produces)
- [Photoshop → web mapping](#photoshop--web-mapping)
- [Accuracy](#accuracy)
- [Repository layout](#repository-layout)
- [Testing](#testing)
- [Design decisions](#design-decisions)
- [Roadmap](#roadmap)

## Why

Getting a Photoshop design onto the web usually means one of two things:

- **Export a flat image.** It looks right but nothing is editable, searchable or accessible.
- **Rebuild it by hand.** Slow, and the result rarely matches exactly.

psd-to-html automates the second path and measures how close it gets. It reads the exact values Photoshop
stores (positions, fonts, colors, gradient stops, effect settings) and translates each one into its web
equivalent with deterministic rules — no AI in the conversion path, so the same PSD always produces the same code.

## How it works

```
 PSD bytes
    │
    ▼
 1. Read        ag-psd parses the file (layers, text engine data, effects, masks, pixels)
    │
    ▼
 2. Normalize   → composition model: our own JSON document, independent of Photoshop's format
    │             (packages/model, packages/import-psd)
    ▼
 3. Lower       for each layer choose: native CSS → SVG → raster fallback, and record why
    │
    ▼
 4. Emit        HTML tree + CSS rules + assets   (packages/emit-web)
    │
    ▼
 5. Export      organised project folder with README, layer map and report
    │
    ▼
 6. Verify      render in headless Chrome, pixel-diff against Photoshop's composite   (packages/fidelity)
```

Every layer ends up in one of five categories:

| Category | Meaning |
|---|---|
| **Native** | Reproduced with real HTML/CSS (text, boxes, gradients, shadows, blend modes) |
| **SVG** | Reproduced with inline SVG (custom vector paths) |
| **Raster** | An image — the layer *is* pixels, or Photoshop's render was used as a fallback |
| **Approximated** | Converted, but something was approximated or dropped (reason codes say what) |
| **Not converted** | Not reproduced yet (e.g. selective color adjustments) |

## Quick start

Requirements: **Node.js 22.6+**, **npm**, and **Google Chrome** (only for fidelity checks).

```sh
git clone https://github.com/ViShEsHK2412/psd-to-html.git
cd psd-to-html
npm install

npm run convert -- path/to/design.psd       # → out/design/index.html
```

Open `out/design/index.html` in a browser. No server or build step is needed.

To try it on real Photoshop files:

```sh
npm run corpus                               # downloads 258 Photoshop-authored test PSDs (~53 MB)
npm run convert -- fixtures/corpus/photoshop/text/paragraph-box-center.psd
```

## Commands

| Command | Description |
|---|---|
| `npm run convert -- <file.psd> [outDir]` | Convert a PSD to a standalone project (default `out/<name>/`) and print the report |
| `npm run fidelity -- <file\|folder>` | Render the result in Chrome, diff it against Photoshop's composite, print similarity and write diff images |
| `npm run batch -- <folder>` | Convert every PSD in a folder; summarize categories, approximation reasons and failures |
| `npm run inspect -- <file.psd> [--full]` | Print the raw PSD layer tree (debugging) |
| `npm run stress [-- --heavy]` | Stress test: huge, deep and complex synthetic documents with timing and memory |
| `npm run corpus` | Download the PhotoCraft corpus into `fixtures/corpus/` |
| `npm run fixtures` | Generate synthetic test PSDs into `fixtures/generated/` |
| `npm test` | Unit and complexity tests (Vitest) |
| `npm run typecheck` | TypeScript type check |
| `npm run lab` / `npm run lab:fast` | Local editor playground (`lab/`, not committed): dev server on :5180, or a production build on :5181 for full speed |

Environment: `PSDC_CHROME=<path>` overrides the Chrome executable used by `fidelity`.

## What a conversion produces

```
out/poster/
├── index.html                  composition markup — groups are nested <div>s, text is real HTML
├── README.md                   file tree, purpose of each file, full layer map
├── css/
│   ├── reset.css               page reset
│   ├── fonts.css               web font imports + list of fonts used
│   ├── tokens.css              canvas size and font stacks as custom properties
│   ├── composition.css         one rule per layer, in stacking order, commented with its Photoshop path
│   └── masks.css               layer/clipping masks embedded as data URIs (works from file://)
├── js/
│   └── fit.js                  optional: scales the design down on small screens
├── assets/
│   ├── images/<group>/<layer>.png      pixel layers, folders mirror Photoshop groups
│   ├── masks/<group>/<layer>.png       layer masks (CSS mask-image)
│   └── fallbacks/<group>/<layer>.png   Photoshop renders for layers CSS can't reproduce
├── data/
│   ├── composition.json        the editable composition model
│   ├── report.json             conversion report
│   └── layers.json             layer → CSS selector → category → files
└── reference/
    ├── photoshop-composite.png Photoshop's own render, for comparison
    └── report.html             human-readable conversion report
```

A rule in `composition.css` looks like this:

```css
/* Content / Hero Photo · image · raster */
.hero-photo {
  left: 120px;
  top: 110px;
  width: 300px;
  height: 300px;
  filter: drop-shadow(12px 20.78px 24px rgb(0 0 0 / 0.45));
  mask-position: 0px 0px;
  mask-size: 300px 300px;
  …
}
```

Adjustment layers become a `backdrop-filter` element over the layers beneath them:

```css
/* Curves · adjustment · native */
.curves {
  left: 0px; top: 0px; width: 1080px; height: 1350px;
  pointer-events: none;
  backdrop-filter: url(#curves-filter);   /* SVG lookup table generated from the curve points */
  opacity: 0.6;
}
```

**Layout strategy.** Posters and graphic compositions keep their exact design size. Every layer is
positioned relative to its parent group (not the whole document), so moving a group in CSS moves its
contents — the code reads as a hierarchy, not as thousands of absolute coordinates. Stacking follows DOM
order. `js/fit.js` scales the whole composition down on small screens without changing the layout.

## Photoshop → web mapping

| Photoshop | Web output |
|---|---|
| Layer groups | Nested `<div>`; pass-through groups stay non-isolating, others get `isolation: isolate` |
| Text layers | `<h1>`/`<p>` with `<span>` per style run, positioned by baseline; font, size, tracking, leading, color, caps, underline, alignment, rotation |
| Rectangle / rounded rectangle / ellipse | `<div>` with `background` and `border-radius` |
| Custom vector shapes | Inline `<svg><path>` with fill rule, stroke, gradient |
| Solid / gradient fills | `background-color`, `linear-gradient`, `radial-gradient`, `conic-gradient`; midpoints become CSS color hints |
| Pixel layers, smart objects | `<img>` with the layer's pixels |
| Opacity / fill opacity | `opacity`; fill opacity applied to content color only, so effects keep full strength |
| Blend modes | `mix-blend-mode` (16 exact modes); Photoshop-only modes use the closest mode and are flagged |
| Drop / inner shadow | `box-shadow`, `text-shadow`, or `filter: drop-shadow()` depending on layer type |
| Outer / inner glow | Zero-offset shadows |
| Stroke | `box-shadow` rings, `outline`, `-webkit-text-stroke`, or SVG stroke |
| Color / gradient overlay | Fill replacement or layered `background-image` (`background-clip: text` for text) |
| Layer masks | `mask-image` with an alpha PNG |
| Vector masks | `clip-path: path(...)` |
| Clipping masks | CSS mask built from the base layer's pixels or shape |
| Warped text, text on path, pattern fills | Raster fallback from Photoshop's own render |
| Adjustment layers | Element with `backdrop-filter` covering the layers below (opacity and mask apply as in Photoshop). Levels, curves, exposure, posterize, threshold, gradient map, channel mixer, colorize and invert use exact SVG lookup-table filters; brightness/contrast, hue/saturation, black & white and vibrance are approximated |
| Bevel & emboss, satin, pattern overlay | Reported (need the Photoshop or PhotoCraft raster backend — planned) |

## Accuracy

Measured with `npm run fidelity` against Photoshop's own render of each file, as the share of matching pixels
(pixelmatch threshold 0.1), on the [PhotoCraft corpus](https://github.com/storytold/photocraft-corpus):

| Corpus folder | Files | Mean similarity |
|---|---|---|
| Text | 56 | 96.6% |
| Smart filters | 30 | 97.8% |
| Layer comps | 4 | 97.8% |
| Layer effects | 37 | 85.7% |
| Adjustment layers | 111 | 85.7% (8-bit RGB: 94.2%, 16 of 22 pixel-exact) |
| **All** | **238** | **90.0%** |

Details and history: [docs/PROGRESS.md](docs/PROGRESS.md).

## Repository layout

```
packages/
├── model/          @psdc/model       composition document model, tree helpers, validation
├── import-psd/     @psdc/import-psd  PSD → model (colors, blend modes, gradients, paths, text, effects, masks)
├── emit-web/       @psdc/emit-web    model → HTML/CSS/SVG, conversion report, project export
├── editor-core/    @psdc/editor-core command-based editing, undo/redo, transactions, layer operations, geometry
├── css-sync/       @psdc/css-sync    edited CSS → model edits + preserved custom CSS
├── html-sync/      @psdc/html-sync   edited HTML → text, tags, attributes, order, grouping, deletions
├── color/          @psdc/color       every CSS color notation, OKLCH picker math, gamut mapping
├── sync/           @psdc/sync        Photoshop re-import (three-way merge, conflicts, incremental assets); placing PSDs, images and projects
├── raster/         @psdc/raster      PhotoCraft raster tier: renders effects CSS can't draw, opens Lab PSDs
├── project/        @psdc/project     projects on disk: document + write-once PNG assets, snapshots, presets
├── code-runtime/   @psdc/code-runtime isolated sketch runtime: Canvas, WebGL, p5, q5, three.js, PixiJS, Babylon, Hydra, …
└── fidelity/       @psdc/fidelity    headless Chrome render + pixel diff against the PSD composite
tools/
├── cli/            convert, batch, fidelity, inspect
├── fixtures/       synthetic PSD builder, corpus downloader
└── stress/         stress scenarios, output checks, complexity tests
docs/
├── PROGRESS.md     implemented phases, fidelity baseline, known gaps
├── TESTING.md      test levels, stress scenarios and measured results
├── DESIGN.md       design system for every UI in the project
├── CREATIVE-CODING.md  code layers: architecture, performance, research
├── PHOTOSHOP-SYNC.md   updating from a newer PSD: matching, three-way merge, conflicts
└── STUDIO-PLAN.md      plan: projects, blank canvas, sketch studio, heavy 3D, output
PLAN.md             research report and full architecture plan
```

The packages are TypeScript source consumed directly (no build step); Node runs the CLIs with
`--experimental-strip-types`, Vitest runs the tests.

## Testing

```sh
npm test                    # 319 unit, complexity, fuzz and real-browser tests
npm run photocraft:install  # optional: PhotoCraft as the raster backend (WSL on Windows)
npm run libs:update         # update the sketch libraries now (also runs daily on npm run lab)
npm run stress              # full-size stress scenarios
npm run stress -- --heavy   # includes a 6000×6000 canvas (≈2 GB RAM)
npm run fidelity -- fixtures/corpus
```

No crashes up to 10,000 layers, 1,000-level group nesting and a 6000×6000 canvas. Scenarios, checks and
results: [docs/TESTING.md](docs/TESTING.md).

## Design decisions

- **Own document model.** Photoshop's structure is an import format, not the internal representation.
  The model describes visual intent, so the emitter, the planned editor and other importers share one format.
- **Deterministic rules, no AI in the conversion path.** Exact values are translated with formulas;
  every approximation is explicit and reported. AI may later *suggest* names or structure, never convert.
- **Measure, don't guess.** Fidelity is a number from a real browser render compared with Photoshop's
  render, tracked over time.
- **ag-psd as the parser** (MIT, actively maintained, the most complete JavaScript PSD reader), pinned to an
  exact version and isolated behind `@psdc/import-psd` because it releases major versions often.
- **npm workspaces** for the monorepo: one lockfile, standard tooling, internal packages linked by npm.
- **TypeScript without a build step.** Erasable-only syntax (`erasableSyntaxOnly`) so Node can run the
  sources directly.

The full research behind these choices — every repository evaluated, licenses, reuse decisions and
architecture — is in [PLAN.md](PLAN.md).

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundations, fixtures, fidelity harness | ✅ |
| 1 | PSD inspection and normalization | ✅ |
| 2 | Core HTML/CSS conversion and export | ✅ first pass |
| 3 | Visual fidelity: adjustment layers, effect calibration, PhotoCraft raster tier, Lab PSDs | ✅ |
| 4 | Visual editor: canvas, layer panel, inspector, CSS and HTML editors in sync, adjustment properties, inline text, measurement, gradient handles, multiple fills | ✅ |
| 5 | Photoshop synchronization: re-import with three-way merge, conflict review, incremental assets ([details](docs/PHOTOSHOP-SYNC.md)) | ✅ |
| 6 | Creative coding: 22 starters (three.js, three.js WebGPU, React Three Fiber, p5, GLSL, PixiJS…), TS/JSX, several files ([details](docs/CREATIVE-CODING.md)) | ✅ |
| 7 | Export: folder or one HTML file, WebP images, embedded fonts, sketch still frames, offline from disk | ✅ |
| 9 | Heavy 3D, in parts: 9.1 performance HUD and adaptive resolution ✅ · 9.2 background-thread rendering ✅ · 9.3 WebGPU ✅ · 9.4 asset library ✅ · 9.5 npm imports and autocomplete ([plan](docs/STUDIO-PLAN.md)) | ⏳ |
| 8 | Studio: projects ([details](docs/PROJECTS.md)), placing PSDs, images and projects, sketch workspace with files, parameters and transport, file bar, rulers, guides, grid and snapping ([plan](docs/STUDIO-PLAN.md)) | ✅ |

## Acknowledgements

- [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT) — PSD parsing
- [PhotoCraft corpus](https://github.com/storytold/photocraft-corpus) (MIT/Apache-2.0) — Photoshop-authored test files
- [pixelmatch](https://github.com/mapbox/pixelmatch) (ISC), [fast-png](https://github.com/image-js/fast-png) (MIT),
  [Playwright](https://github.com/microsoft/playwright) (Apache-2.0)
- [Lezer](https://lezer.codemirror.net) (MIT) — JavaScript parsing for the loop guard;
  [three.js](https://threejs.org) (MIT) and [p5.js](https://p5js.org) (LGPL-2.1, loaded unmodified as a separate file) — sketch runtimes

## License

No license has been chosen yet; all rights reserved by the author until one is added.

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

- Adjustment layers are not converted yet (largest fidelity gap) → CSS/SVG filters on wrapped layers below, raster bake otherwise.
- Bevel/emboss, satin, pattern overlay have no raster source in file-only mode (needs Photoshop UXP or PhotoCraft rasterizer).
- Font metrics are estimated (0.93/0.24); real metrics via fontkit will tighten baseline placement.
- Lab color mode PSDs are rejected by ag-psd.
- Effect formulas (shadow blur/spread, glow) still need calibration against `photoshop/effects`.

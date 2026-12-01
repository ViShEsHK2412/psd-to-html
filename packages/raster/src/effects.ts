/**
 * Replaces layers whose effects CSS can't reproduce with PhotoCraft's render of them.
 *
 * Which layers: the emitter's own report decides (any layer with an `effect:` reason: bevel & emboss,
 * satin, pattern overlays, contoured or gradient glows, non-solid strokes, effects on shapes the CSS
 * can't carry). Each gets `meta.effectsRender = { assetId, dx, dy }`: the layer cropped to its
 * visible pixels, offset from the layer's own top-left, so it moves with the layer, its groups and
 * any placement. (Older documents stored `left`/`top` in document coordinates; the emitter reads both.)
 * Everything else stays editable HTML/CSS.
 */
import { decode } from 'fast-png';
import { emitDocument } from '@psdc/emit-web';
import { absolutePosition, hashBytes, type CompositionDocument, type ImageAsset, type Node } from '@psdc/model';
import type { LayerRender } from './photocraft.ts';

/**
 * Export keys of every non-group layer, as PhotoCraft names its exported files: per level, top to
 * bottom, art layers and groups counted separately; a layer inside groups is `g1/g2/…/index`.
 */
export function layerKeys(doc: CompositionDocument): Map<string, string> {
  const keys = new Map<string, string>();
  const visit = (id: string, prefix: number[]) => {
    const n = doc.nodes[id];
    if (!n || !('children' in n)) return;
    let art = 0;
    let group = 0;
    for (const c of [...n.children].reverse()) {
      const child = doc.nodes[c]!;
      if (child.type === 'group') visit(c, [...prefix, group++]);
      else keys.set(c, [...prefix, art++].join('/'));
    }
  };
  visit(doc.root, []);
  return keys;
}

/** Layers whose effects the CSS output can't reproduce (from the emitter's report). */
export function layersNeedingRaster(doc: CompositionDocument): string[] {
  const out = emitDocument(doc, { dataAttributes: false });
  return out.report.entries
    .filter((e) => e.type !== 'group' && e.type !== 'adjustment' && (e.reasons.some((r) => r.startsWith('effect:')) || e.notes.some((r) => /^effect:.*(precise|contour)/.test(r))))
    .map((e) => e.id);
}

export interface EffectsRasterResult {
  doc: CompositionDocument;
  rasterized: string[];
  missing: string[];
}

/** Attaches renders to the layers that need them. Returns a new document. */
export function applyEffectRenders(doc: CompositionDocument, renders: LayerRender[], only?: string[]): EffectsRasterResult {
  const targets = only ?? layersNeedingRaster(doc);
  const byKey = new Map(renders.map((r) => [r.key, r]));
  const keys = layerKeys(doc);
  const nodes = { ...doc.nodes };
  const assets = { ...doc.assets };
  const rasterized: string[] = [];
  const missing: string[] = [];
  for (const id of targets) {
    const key = keys.get(id);
    const render = key ? byKey.get(key) : undefined;
    if (!render) {
      missing.push(id);
      continue;
    }
    const img = decode(render.png);
    const crop = cropToAlpha(img);
    if (!crop) continue;
    const assetId = `${id}-fx`;
    const asset: ImageAsset = { kind: 'image', path: `assets/fallbacks/${id}.png`, mime: 'image/png', width: crop.width, height: crop.height, rgba: crop.data, hash: hashBytes(crop.data) };
    assets[assetId] = asset;
    const at = absolutePosition(doc, id);
    nodes[id] = { ...nodes[id]!, meta: { ...nodes[id]!.meta, effectsRender: { assetId, dx: crop.left - at.x, dy: crop.top - at.y } } } as Node;
    rasterized.push(id);
  }
  return { doc: { ...doc, nodes, assets }, rasterized, missing };
}

/** The image's visible pixels as 8-bit RGBA, with their offset. */
function cropToAlpha(img: ReturnType<typeof decode>): { left: number; top: number; width: number; height: number; data: Uint8ClampedArray } | undefined {
  const { width, height } = img;
  const ch = img.channels;
  const depth = img.depth;
  const src = img.data as ArrayLike<number>;
  const scale = depth === 16 ? 1 / 257 : 1;
  const at = (x: number, y: number, c: number) => {
    const i = (y * width + x) * ch;
    if (ch === 4) return src[i + c]! * scale;
    if (ch === 3) return c === 3 ? 255 : src[i + c]! * scale;
    if (ch === 2) return c === 3 ? src[i + 1]! * scale : src[i]! * scale;
    return c === 3 ? 255 : src[i]! * scale;
  };
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (at(x, y, 3) > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return undefined;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = Math.round(at(x0 + x, y0 + y, c));
  return { left: x0, top: y0, width: w, height: h, data };
}

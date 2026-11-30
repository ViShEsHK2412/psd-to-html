/**
 * Builds synthetic PSD fixtures with ag-psd's writer. Each fixture targets specific features so
 * the importer/emitter can be tested deterministically without Photoshop.
 *
 * Note: these files are written by ag-psd, not Photoshop — Photoshop-authored files (with real
 * text rendering and composites) belong in the fidelity corpus, not here.
 */
import { initializeCanvas, writePsdUint8Array, type Layer, type Psd } from 'ag-psd';

let ready = false;
function ensureCanvas() {
  if (ready) return;
  ready = true;
  if (typeof document !== 'undefined') return;
  initializeCanvas(
    () => {
      throw new Error('no canvas');
    },
    (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) as unknown as ImageData,
  );
}

export type Px = { width: number; height: number; data: Uint8ClampedArray };

export function fill(width: number, height: number, fn: (x: number, y: number) => [number, number, number, number]): Px {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fn(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  return { width, height, data };
}

/** Deterministic pseudo-random noise (mulberry32). */
export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pixelLayer(name: string, left: number, top: number, px: Px, extra: Partial<Layer> = {}): Layer {
  return { name, left, top, right: left + px.width, bottom: top + px.height, imageData: px, ...extra };
}

export const px = (value: number) => ({ units: 'Pixels' as const, value });

export function rectPath(l: number, t: number, r: number, b: number) {
  const k = (x: number, y: number) => ({ linked: true, points: [x, y, x, y, x, y] });
  return { open: false, fillRule: 'non-zero' as const, knots: [k(l, t), k(r, t), k(r, b), k(l, b)] };
}

export function ellipsePath(l: number, t: number, r: number, b: number) {
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const rx = (r - l) / 2;
  const ry = (b - t) / 2;
  const c = 0.5522847498;
  const k = (ax: number, ay: number, inx: number, iny: number, outx: number, outy: number) => ({
    linked: true,
    points: [inx, iny, ax, ay, outx, outy],
  });
  return {
    open: false,
    fillRule: 'non-zero' as const,
    knots: [
      k(cx, t, cx - rx * c, t, cx + rx * c, t),
      k(r, cy, r, cy - ry * c, r, cy + ry * c),
      k(cx, b, cx + rx * c, b, cx - rx * c, b),
      k(l, cy, l, cy + ry * c, l, cy - ry * c),
    ],
  };
}

export function shapeLayer(name: string, kind: 'rect' | 'rrect' | 'ellipse', l: number, t: number, r: number, b: number, fillContent: Layer['vectorFill'], extra: Partial<Layer> = {}): Layer {
  const radius = kind === 'rrect' ? 24 : 0;
  const path = kind === 'ellipse' ? ellipsePath(l, t, r, b) : rectPath(l, t, r, b);
  return {
    name,
    left: l,
    top: t,
    right: r,
    bottom: b,
    vectorFill: fillContent,
    vectorMask: { paths: [path] },
    vectorOrigination: {
      keyDescriptorList: [
        {
          keyOriginType: kind === 'ellipse' ? 5 : kind === 'rrect' ? 2 : 1,
          keyOriginResolution: 72,
          keyOriginShapeBoundingBox: { top: px(t), left: px(l), bottom: px(b), right: px(r) },
          ...(kind === 'rrect'
            ? { keyOriginRRectRadii: { topLeft: px(radius), topRight: px(radius), bottomRight: px(radius), bottomLeft: px(radius) } }
            : {}),
        },
      ],
    },
    ...extra,
  };
}

export function textLayer(name: string, text: string, x: number, y: number, size: number, font: string, color: { r: number; g: number; b: number }, extra: Partial<Layer['text']> = {}, layerExtra: Partial<Layer> = {}): Layer {
  return {
    name,
    text: {
      text,
      transform: [1, 0, 0, 1, x, y],
      antiAlias: 'smooth',
      style: { font: { name: font }, fontSize: size, fillColor: color, tracking: 0, autoLeading: true },
      paragraphStyle: { justification: 'left' },
      ...extra,
    },
    ...layerExtra,
  };
}

/** A poster exercising the core conversion features. */
export function buildPoster(): Psd {
  const W = 540;
  const H = 675;
  const random = rng(42);
  const grain = fill(W, H, () => {
    const v = 128 + (random() - 0.5) * 120;
    return [v, v, v, 255];
  });
  const photo = fill(300, 300, (x, y) => [40 + x * 0.6, 90 + y * 0.4, 160, 255]);
  const mask = fill(300, 300, (x, y) => {
    const d = Math.hypot(x - 150, y - 150);
    const v = d < 130 ? 255 : d < 150 ? Math.round(255 * (1 - (d - 130) / 20)) : 0;
    return [v, v, v, 255];
  });

  return {
    width: W,
    height: H,
    imageResources: { globalAngle: 120 },
    children: [
      shapeLayer('Background', 'rect', 0, 0, W, H, {
        type: 'solid',
        name: 'Sunset',
        style: 'linear',
        angle: -70,
        colorStops: [
          { color: { r: 255, g: 94, b: 58 }, location: 0, midpoint: 0.5 },
          { color: { r: 214, g: 36, b: 159 }, location: 0.55, midpoint: 0.5 },
          { color: { r: 40, g: 20, b: 90 }, location: 1, midpoint: 0.5 },
        ],
        opacityStops: [
          { opacity: 1, location: 0, midpoint: 0.5 },
          { opacity: 1, location: 1, midpoint: 0.5 },
        ],
      }),
      {
        name: 'Content',
        opened: true,
        blendMode: 'pass through',
        children: [
          pixelLayer('Hero Photo', 120, 110, photo, {
            mask: { top: 110, left: 120, bottom: 410, right: 420, defaultColor: 0, imageData: mask },
            effects: {
              dropShadow: [
                { enabled: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.45, angle: 120, distance: px(12), size: px(24), choke: px(0), blendMode: 'multiply', useGlobalLight: true },
              ],
            },
          }),
          shapeLayer('Button', 'rrect', 195, 590, 345, 630, { type: 'color', color: { r: 255, g: 122, b: 0 } }, {
            effects: {
              dropShadow: [{ enabled: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.3, angle: 90, distance: px(4), size: px(8), blendMode: 'multiply' }],
              stroke: [{ enabled: true, size: px(2), position: 'inside', fillType: 'color', color: { r: 255, g: 255, b: 255 }, opacity: 1, blendMode: 'normal' }],
            },
          }),
          shapeLayer('Sun', 'ellipse', 400, 40, 500, 140, { type: 'color', color: { r: 255, g: 210, b: 90 } }, { blendMode: 'screen', opacity: 0.9 }),
        ],
      },
      {
        name: 'Type',
        opened: true,
        children: [
          textLayer('Title', 'SUMMER\rFEST', 45, 520, 70, 'Anton-Regular', { r: 255, g: 245, b: 230 }, {}, {
            effects: {
              dropShadow: [{ enabled: true, color: { r: 40, g: 20, b: 90 }, opacity: 0.6, angle: 120, distance: px(4), size: px(0), blendMode: 'multiply' }],
              bevel: { enabled: true, style: 'inner bevel', technique: 'chisel hard', size: px(4), strength: 100 },
            },
          }),
          textLayer('Tagline', '3 days · 40 artists · one beach', 48, 570, 14, 'Inter-Medium', { r: 255, g: 255, b: 255 }, { style: { font: { name: 'Inter-Medium' }, fontSize: 14, fillColor: { r: 255, g: 255, b: 255 }, tracking: 50 } }, { opacity: 0.9, blendMode: 'screen' }),
          textLayer('Rotated', 'LIVE', 420, 300, 32, 'Anton-Regular', { r: 255, g: 255, b: 255 }, {
            transform: [Math.cos(-0.2), Math.sin(-0.2), -Math.sin(-0.2), Math.cos(-0.2), 420, 300],
          }),
        ],
      },
      pixelLayer('Grain', 0, 0, grain, { blendMode: 'overlay', opacity: 0.25 }),
      pixelLayer('Vivid Texture', 0, 0, fill(W, 120, (x) => [x % 255, 100, 200, 120]), { blendMode: 'vivid light' }),
      { ...pixelLayer('Hidden Layer', 10, 10, fill(10, 10, () => [255, 0, 0, 255])), hidden: true },
    ],
  };
}

/** Gives every layer a Photoshop layer id (lyid), as files saved by Photoshop have. */
export function withLayerIds(psd: Psd): Psd {
  let next = 1;
  const visit = (layers: Layer[] | undefined) => {
    for (const l of layers ?? []) {
      l.id ??= next++;
      visit(l.children);
    }
  };
  visit(psd.children);
  return psd;
}

/** The first layer with this name (depth-first). */
export function findLayer(psd: Psd, name: string): Layer {
  let hit: Layer | undefined;
  const visit = (layers: Layer[] | undefined) => {
    for (const l of layers ?? []) {
      if (!hit && l.name === name) hit = l;
      visit(l.children);
    }
  };
  visit(psd.children);
  if (!hit) throw new Error(`no layer named ${name}`);
  return hit;
}

/**
 * The poster after a round of changes in Photoshop (for "Update from Photoshop"): text, color,
 * position and blend changes, new pixels, a new layer and a deleted one. Layer ids match
 * `withLayerIds(buildPoster())`.
 */
export function buildPosterRevision(): Psd {
  const psd = withLayerIds(buildPoster());
  findLayer(psd, 'Title').text!.text = 'SUMMER\rFEST 26';
  findLayer(psd, 'Tagline').text!.text = '4 days · 50 artists · one beach';
  findLayer(psd, 'Button').vectorFill = { type: 'color', color: { r: 0, g: 140, b: 255 } };
  const sun = findLayer(psd, 'Sun');
  sun.left = 380;
  sun.right = 480;
  sun.blendMode = 'normal';
  findLayer(psd, 'Grain').opacity = 0.35;
  findLayer(psd, 'Hero Photo').imageData = fill(300, 300, (x, y) => [230 - x * 0.3, 120 + y * 0.3, 60, 255]);
  const content = findLayer(psd, 'Content');
  content.children!.push({ ...pixelLayer('Badge', 40, 40, fill(64, 64, (x, y) => (Math.hypot(x - 32, y - 32) < 30 ? [255, 230, 0, 255] : [0, 0, 0, 0]))), id: 900 });
  psd.children = psd.children!.filter((l) => l.name !== 'Hidden Layer');
  return psd;
}

export function writeFixture(psd: Psd): Uint8Array {
  ensureCanvas();
  return writePsdUint8Array(psd, { generateThumbnail: false, noBackground: true } as never);
}

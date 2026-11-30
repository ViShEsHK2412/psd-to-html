/**
 * Stress & complexity scenarios: synthetic PSDs that push the importer and emitter to extremes.
 * Every builder is deterministic (seeded) and parameterized by a size so the same scenario can run
 * small in unit tests and large in `npm run stress`.
 */
import type { BlendMode, Layer, LayerEffectsInfo, Psd } from 'ag-psd';
import { fill, pixelLayer, px, rng, shapeLayer, textLayer } from '../fixtures/build.ts';

export interface Scenario {
  name: string;
  description: string;
  build: (size: number) => Psd;
  /** default size for the stress run */
  size: number;
  /** only run with --heavy */
  heavy?: boolean;
}

const BLEND_MODES: BlendMode[] = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color dodge', 'color burn', 'hard light',
  'soft light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'linear dodge',
  'linear burn', 'vivid light', 'linear light', 'pin light', 'hard mix', 'subtract', 'divide', 'darker color',
  'lighter color', 'dissolve',
];

const black = { r: 0, g: 0, b: 0 };
const white = { r: 255, g: 255, b: 255 };

/** Every layer style Photoshop has, all enabled. */
export function allEffects(seed = 0): LayerEffectsInfo {
  const c = (n: number) => ({ r: (n * 53) % 256, g: (n * 97) % 256, b: (n * 151) % 256 });
  return {
    dropShadow: [
      { enabled: true, color: black, opacity: 0.5, angle: 120, distance: px(8), size: px(12), choke: px(10), blendMode: 'multiply' },
      { enabled: true, color: c(seed), opacity: 0.3, angle: 45, distance: px(2), size: px(30), blendMode: 'normal' },
    ],
    innerShadow: [{ enabled: true, color: black, opacity: 0.4, angle: 90, distance: px(3), size: px(6), blendMode: 'multiply' }],
    outerGlow: { enabled: true, color: c(seed + 1), opacity: 0.6, size: px(10), choke: px(20), blendMode: 'screen' },
    innerGlow: { enabled: true, color: white, opacity: 0.5, size: px(5), source: 'edge', blendMode: 'screen' },
    bevel: { enabled: true, style: 'inner bevel', technique: 'smooth', size: px(5), strength: 100 },
    satin: { enabled: true, color: black, opacity: 0.5, size: px(14), distance: px(11), angle: 19, blendMode: 'multiply' },
    solidFill: [{ enabled: true, color: c(seed + 2), opacity: 0.3, blendMode: 'normal' }],
    gradientOverlay: [
      {
        enabled: true, opacity: 0.4, blendMode: 'normal', type: 'linear', angle: 30, scale: 100,
        gradient: { name: 'g', type: 'solid', colorStops: [{ color: white, location: 0, midpoint: 0.5 }, { color: black, location: 1, midpoint: 0.3 }], opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 0, location: 1, midpoint: 0.5 }] },
      },
    ],
    patternOverlay: { enabled: true, opacity: 0.2, blendMode: 'normal', scale: 100, pattern: { name: 'Pattern', id: 'pat-1' } },
    stroke: [{ enabled: true, size: px(3), position: 'outside', fillType: 'color', color: c(seed + 3), opacity: 1, blendMode: 'normal' }],
  };
}

export const SCENARIOS: Scenario[] = [
  {
    name: 'many-layers',
    description: 'flat document with N mixed layers (shapes, text, pixels)',
    size: 3000,
    build: (n) => {
      const r = rng(1);
      const children: Layer[] = [];
      for (let i = 0; i < n; i++) {
        const x = Math.floor(r() * 1900);
        const y = Math.floor(r() * 1900);
        const kind = i % 3;
        if (kind === 0) children.push(shapeLayer(`Rect ${i}`, i % 2 ? 'rrect' : 'rect', x, y, x + 40, y + 30, { type: 'color', color: { r: i % 256, g: 80, b: 160 } }));
        else if (kind === 1) children.push(textLayer(`Label ${i}`, `Item ${i}`, x, y + 20, 14, 'Inter-Regular', { r: 20, g: 20, b: 20 }));
        else children.push(pixelLayer(`Pixels ${i}`, x, y, fill(24, 24, (a, b) => [a * 10, b * 10, i % 256, 255]), { opacity: 0.5 + (i % 5) / 10 }));
      }
      return { width: 2000, height: 2000, children };
    },
  },
  {
    name: 'deep-nesting',
    description: 'groups nested N levels deep, each with a shape and an offset',
    size: 100,
    build: (depth) => {
      let inner: Layer = shapeLayer('Leaf', 'ellipse', 500, 500, 540, 540, { type: 'color', color: { r: 255, g: 0, b: 0 } });
      for (let d = depth; d > 0; d--) {
        inner = {
          name: `Level ${d}`,
          opened: true,
          blendMode: d % 2 ? 'pass through' : 'normal',
          opacity: d % 7 === 0 ? 0.9 : 1,
          children: [shapeLayer(`Box ${d}`, 'rect', d * 4, d * 4, d * 4 + 10, d * 4 + 10, { type: 'color', color: { r: d * 2, g: 100, b: 100 } }), inner],
        };
      }
      return { width: 1200, height: 1200, children: [inner] };
    },
  },
  {
    name: 'complex-text',
    description: 'text layers with N style runs, multiple paragraphs, unicode, RTL, CJK, emoji and HTML-special characters',
    size: 400,
    build: (runs) => {
      const words = ['Hello', 'wörld', 'こんにちは', 'مرحبا', '😀🎨', '<b>', '&amp;', '"quoted"', "'single'", 'naïve', '—', ' ', 'ß', 'Ωmega'];
      let text = '';
      const styleRuns: { length: number; style: Record<string, unknown> }[] = [];
      for (let i = 0; i < runs; i++) {
        const w = `${words[i % words.length]}${i % 17 === 0 ? '\r' : ' '}`;
        text += w;
        styleRuns.push({
          length: w.length,
          style: {
            font: { name: ['Inter-Regular', 'Inter-Bold', 'Merriweather-Italic', 'NotoSansJP-Regular'][i % 4] },
            fontSize: 10 + (i % 9) * 2,
            fillColor: { r: (i * 37) % 256, g: (i * 59) % 256, b: (i * 83) % 256 },
            tracking: (i % 5) * 20 - 40,
            underline: i % 11 === 0,
            strikethrough: i % 13 === 0,
            fontCaps: i % 19 === 0 ? 2 : 0,
            baselineShift: i % 23 === 0 ? 3 : 0,
          },
        });
      }
      const box = textLayer('Paragraph Box', text, 40, 60, 14, 'Inter-Regular', black, {
        styleRuns: styleRuns as never,
        shapeType: 'box',
        boxBounds: [0, -14, 900, 1200],
        paragraphStyle: { justification: 'justify-left', firstLineIndent: 12, spaceAfter: 6 },
      });
      const point = textLayer('Point Multiline', 'Line one\rLine two\r\rLine four after blank', 980, 80, 24, 'Anton-Regular', black, {
        paragraphStyle: { justification: 'right' },
      });
      const rotated = textLayer('Rotated Center', 'ROTATED ↻ <script>alert(1)</script>', 980, 600, 40, 'Anton-Regular', black, {
        transform: [Math.cos(0.5), Math.sin(0.5), -Math.sin(0.5), Math.cos(0.5), 980, 600],
        paragraphStyle: { justification: 'center' },
      });
      const scaled = textLayer('Scaled 2x', 'Scaled', 100, 1300, 20, 'Inter-Regular', black, { transform: [2, 0, 0, 2, 100, 1300] });
      const warped = textLayer('Warped', 'WARPED', 600, 1350, 40, 'Anton-Regular', black, { warp: { style: 'arc', value: 50 } });
      return { width: 1400, height: 1400, children: [box, point, rotated, scaled, warped] };
    },
  },
  {
    name: 'effect-heavy',
    description: 'N layers (shapes, text, pixels, paths) each with every layer style enabled',
    size: 300,
    build: (n) => {
      const children: Layer[] = [];
      for (let i = 0; i < n; i++) {
        const x = (i % 20) * 60;
        const y = Math.floor(i / 20) * 60;
        const effects = allEffects(i);
        const kind = i % 3;
        if (kind === 0) children.push(shapeLayer(`FX Shape ${i}`, i % 2 ? 'ellipse' : 'rrect', x, y, x + 40, y + 40, { type: 'color', color: { r: 200, g: 100, b: 50 } }, { effects }));
        else if (kind === 1) children.push(textLayer(`FX Text ${i}`, 'Aa', x, y + 30, 24, 'Anton-Regular', white, {}, { effects }));
        else children.push(pixelLayer(`FX Pixels ${i}`, x, y, fill(40, 40, (a, b) => [a * 6, b * 6, 128, a + b < 40 ? 255 : 0]), { effects, fillOpacity: 0.5 }));
      }
      return { width: 1200, height: Math.ceil(n / 20) * 60 + 60, children };
    },
  },
  {
    name: 'blend-stack',
    description: 'N full-canvas textures stacked with every blend mode, masks, clipping chains and nested isolated groups',
    size: 60,
    build: (n) => {
      const W = 800;
      const H = 800;
      const r = rng(7);
      const texture = (seed: number) => fill(W, H, (x, y) => {
        const v = (Math.sin((x + seed * 13) / 17) + Math.cos((y - seed * 7) / 23)) * 60 + 128 + (r() - 0.5) * 40;
        return [v, (v + seed * 20) % 256, 255 - v, 255];
      });
      const mask = fill(W, H, (x, y) => {
        const v = Math.round(((x + y) / (W + H)) * 255);
        return [v, v, v, 255];
      });
      const children: Layer[] = [pixelLayer('Base', 0, 0, texture(0))];
      for (let i = 1; i < n; i++) {
        const layer = pixelLayer(`Texture ${i} (${BLEND_MODES[i % BLEND_MODES.length]})`, 0, 0, texture(i), {
          blendMode: BLEND_MODES[i % BLEND_MODES.length],
          opacity: 0.2 + (i % 8) / 10,
          ...(i % 4 === 0 ? { mask: { left: 0, top: 0, right: W, bottom: H, defaultColor: 0, imageData: mask } } : {}),
          ...(i % 5 === 3 ? { clipping: true } : {}),
        });
        if (i % 10 === 0) children.push({ name: `Isolated Group ${i}`, blendMode: 'normal', opacity: 0.8, children: [layer] });
        else children.push(layer);
      }
      return { width: W, height: H, children };
    },
  },
  {
    name: 'edge-cases',
    description: 'empty groups, zero-size and off-canvas layers, hostile names, zero opacity, hidden groups, vector masks',
    size: 1,
    build: () => ({
      width: 500,
      height: 500,
      children: [
        { name: 'Empty Group', children: [] },
        { name: 'Hidden Group', hidden: true, children: [shapeLayer('Inside hidden', 'rect', 0, 0, 50, 50, { type: 'color', color: black })] },
        { name: 'Zero Size', left: 10, top: 10, right: 10, bottom: 10 },
        pixelLayer('Off Canvas', -300, -300, fill(100, 100, () => [255, 0, 0, 255])),
        pixelLayer('Partly Off', 450, 450, fill(100, 100, () => [0, 255, 0, 255])),
        shapeLayer('Zero Opacity', 'rect', 100, 100, 200, 200, { type: 'color', color: black }, { opacity: 0 }),
        shapeLayer('*/ </style><script>alert("x")</script>', 'rect', 10, 10, 60, 60, { type: 'color', color: black }),
        shapeLayer('Duplicate', 'rect', 10, 10, 20, 20, { type: 'color', color: black }),
        shapeLayer('Duplicate', 'rect', 30, 10, 40, 20, { type: 'color', color: black }),
        shapeLayer('', 'ellipse', 60, 60, 90, 90, { type: 'color', color: black }),
        shapeLayer('Émoji 🎨 名前', 'rect', 200, 300, 260, 360, { type: 'color', color: black }),
        pixelLayer('With Vector Mask', 300, 300, fill(100, 100, () => [0, 0, 255, 255]), {
          vectorMask: { paths: [{ open: false, fillRule: 'non-zero', knots: [{ linked: true, points: [300, 300, 300, 300, 300, 300] }, { linked: true, points: [400, 300, 400, 300, 400, 300] }, { linked: true, points: [350, 400, 350, 400, 350, 400] }] }] },
        }),
        shapeLayer('Pattern Fill', 'rect', 10, 400, 100, 490, { type: 'pattern', name: 'Pat', id: 'p1' } as never),
        { name: 'Adjustment', adjustment: { type: 'invert' } },
        textLayer('Empty Text', '', 10, 300, 20, 'Inter-Regular', black),
      ],
    }),
  },
  {
    name: 'huge-canvas',
    description: 'N×N canvas with three full-size pixel layers and a mask (memory pressure)',
    size: 6000,
    heavy: true,
    build: (s) => {
      const big = (seed: number) => fill(s, s, (x, y) => [(x + seed) & 255, (y + seed) & 255, (x ^ y) & 255, 255]);
      const mask = fill(s, s, (x) => {
        const v = x < s / 2 ? 255 : 0;
        return [v, v, v, 255];
      });
      return {
        width: s,
        height: s,
        children: [
          pixelLayer('Big A', 0, 0, big(0)),
          pixelLayer('Big B', 0, 0, big(50), { blendMode: 'multiply', mask: { left: 0, top: 0, right: s, bottom: s, defaultColor: 0, imageData: mask } }),
          pixelLayer('Big C', 0, 0, big(100), { blendMode: 'screen', opacity: 0.5 }),
        ],
      };
    },
  },
];

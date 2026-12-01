/**
 * The per-pixel adjustment reference (adjust-math.ts) against Photoshop's own composites: each
 * corpus file has one adjustment layer over a test chart. Mean absolute error in 8-bit levels.
 * Skips when the corpus isn't downloaded (npm run corpus).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readPsdBytes } from '@psdc/import-psd';
import * as M from '../src/adjust-math.ts';

const DIR = 'fixtures/corpus/photoshop/adjustments/rgb8';
type RGB = M.RGB;
type P = Record<string, any>;

function load(name: string) {
  const psd = readPsdBytes(readFileSync(`${DIR}/${name}.psd`));
  const base = psd.children![0]!;
  const adj = (psd.children![1] as { adjustment?: P }).adjustment!;
  const W = psd.width;
  const img = base.imageData!;
  const src = img.data;
  const comp = psd.imageData!.data;
  const pairs: [RGB, RGB][] = [];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const gx = x + (base.left ?? 0);
      const gy = y + (base.top ?? 0);
      const j = (gy * W + gx) * 4;
      if (src[i + 3]! < 255) continue;
      pairs.push([
        [src[i]! / 255, src[i + 1]! / 255, src[i + 2]! / 255],
        [comp[j]! / 255, comp[j + 1]! / 255, comp[j + 2]! / 255],
      ]);
    }
  return { pairs, adj };
}

/** Mean and max absolute error, in 8-bit levels, of `f` against Photoshop. */
function score(name: string, f: (c: RGB, adj: P) => RGB) {
  const { pairs, adj } = load(name);
  let sum = 0;
  let max = 0;
  for (const [s, ps] of pairs) {
    const o = f(s, adj);
    for (let k = 0; k < 3; k++) {
      const e = Math.abs(Math.round(o[k]! * 255) - Math.round(ps[k]! * 255));
      sum += e;
      max = Math.max(max, e);
    }
  }
  return { mean: sum / pairs.length / 3, max };
}

const levelsCh = (c: P | undefined): M.LevelsChannel =>
  c
    ? { inBlack: c.shadowInput / 255, inWhite: c.highlightInput / 255, outBlack: c.shadowOutput / 255, outWhite: c.highlightOutput / 255, gamma: c.midtoneInput || 1 }
    : { inBlack: 0, inWhite: 1, outBlack: 0, outWhite: 1, gamma: 1 };
const RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
const SEL = [...RANGES, 'whites', 'neutrals', 'blacks'] as const;

/** Photoshop adjustment parameters (as ag-psd reads them) → the reference function. */
export const REFERENCE: Record<string, (c: RGB, a: P) => RGB> = {
  invert: (c) => c.map((v) => 1 - v) as RGB,
  levels: (c, a) => {
    const ch: P[] = a.channels ?? [];
    return c.map((v, i) => M.levels8(levelsCh(ch[0]), ch[i + 1] ? M.levels8(levelsCh(ch[i + 1]), v) : v)) as RGB;
  },
  curves: (c, a) => {
    const ch: { input: number; output: number }[][] = (a.channels ?? []).map((pts: P[]) => pts.map((p) => ({ input: p.input / 255, output: p.output / 255 })));
    return c.map((v, i) => {
      const own = ch[i + 1]?.length ? M.curveAt(ch[i + 1]!, v) : v;
      return ch[0]?.length ? M.curveAt(ch[0]!, own) : own;
    }) as RGB;
  },
  exposure: (c, a) => c.map((v) => M.exposure(v, a.exposure ?? 0, a.offset ?? 0, a.gamma ?? 1)) as RGB,
  posterize: (c, a) => c.map((v) => M.posterize(v, a.levels ?? 4)) as RGB,
  threshold: (c, a) => (M.thresholdWhite(c, a.level ?? 128) ? [1, 1, 1] : [0, 0, 0]),
  'brightness/contrast': (c, a) =>
    c.map((v) => (a.useLegacy ? M.legacyBrightnessContrast(v, a.brightness ?? 0, a.contrast ?? 0) : M.modernContrast(M.modernBrightness(v, a.brightness ?? 0), a.contrast ?? 0))) as RGB,
  'color balance': (c, a) => {
    const t = (k: string): RGB => [a[k]?.cyanRed ?? 0, a[k]?.magentaGreen ?? 0, a[k]?.yellowBlue ?? 0];
    const tones: [RGB, RGB, RGB] = [t('shadows'), t('midtones'), t('highlights')];
    return c.map((v, i) => M.colorBalanceCurve(tones, !!a.preserveLuminosity, i as 0 | 1 | 2)(v)) as RGB;
  },
  'selective color': (c, a) =>
    M.selectiveColor(
      c,
      a.mode !== 'absolute',
      SEL.map((k) => [a[k]?.c ?? 0, a[k]?.m ?? 0, a[k]?.y ?? 0, a[k]?.k ?? 0]),
    ),
  'photo filter': (c, a) => M.photoFilter(c, photoFilterColor(a.color), a.density ?? 0.25, a.preserveLuminosity !== false),
  'black & white': (c, a) => {
    const g = Math.min(1, Math.max(0, M.blackWhiteGray(c, RANGES.map((k) => a[k] ?? 0))));
    if (!a.useTint || !a.tintColor) return [g, g, g];
    return M.setLum([a.tintColor.r / 255, a.tintColor.g / 255, a.tintColor.b / 255], g).map((v) => Math.min(1, Math.max(0, v))) as RGB;
  },
  'hue/saturation': (c, a) => {
    const master = a.colorize ? a.colorization : (a.master ?? { hue: 0, saturation: 0, lightness: 0 });
    const ranges = a.colorize ? [] : RANGES.map((k) => a[k]).filter(Boolean).map((r: P) => ({ hue: r.hue, saturation: r.saturation, lightness: r.lightness, bounds: [r.a, r.b, r.c, r.d] as [number, number, number, number] }));
    return M.hueSaturation(c, master, !!a.colorize, ranges);
  },
  vibrance: (c, a) => M.vibrance(c, a.vibrance ?? 0, a.saturation ?? 0),
  'channel mixer': (c, a) => {
    const row = (r: P | undefined, d: number[]) => (r ? [r.red / 100, r.green / 100, r.blue / 100, r.constant / 100] : d);
    const rows = a.monochrome ? [row(a.gray, [0.4, 0.4, 0.2, 0])] : [row(a.red, [1, 0, 0, 0]), row(a.green, [0, 1, 0, 0]), row(a.blue, [0, 0, 1, 0])];
    const mix = (r: number[]) => Math.min(1, Math.max(0, r[0]! * c[0] + r[1]! * c[1] + r[2]! * c[2] + r[3]!));
    return a.monochrome ? ([mix(rows[0]!), mix(rows[0]!), mix(rows[0]!)] as RGB) : (rows.map(mix) as RGB);
  },
};

/** ag-psd's Lab colour (l 0–1, a/b scaled by 1/127) → sRGB. */
export function photoFilterColor(col: P | undefined): RGB {
  if (!col) return [0.925, 0.541, 0];
  if ('l' in col) return M.labToSrgb(col.l * 100, col.a * 127, col.b * 127);
  return [col.r / 255, col.g / 255, col.b / 255];
}

const FILES: Record<string, string> = {
  invert: 'invert',
  levels: 'levels',
  curves: 'curves',
  'curves-per-channel': 'curves',
  exposure: 'exposure',
  'posterize-4': 'posterize',
  'threshold-128': 'threshold',
  'brightness-contrast': 'brightness/contrast',
  'brightness-contrast-legacy': 'brightness/contrast',
  'color-balance': 'color balance',
  'selective-color': 'selective color',
  'photo-filter': 'photo filter',
  'black-white-tint': 'black & white',
  'hue-saturation': 'hue/saturation',
  'hue-saturation-colorize': 'hue/saturation',
  vibrance: 'vibrance',
  'channel-mixer': 'channel mixer',
};

describe.skipIf(!existsSync(DIR))('adjustment reference vs Photoshop (rgb8 corpus)', () => {
  it('prints and checks the error of every adjustment', () => {
    const rows: string[] = [];
    const results: Record<string, { mean: number; max: number }> = {};
    for (const [file, kind] of Object.entries(FILES)) {
      const r = score(file, REFERENCE[kind]!);
      results[file] = r;
      rows.push(`${file.padEnd(28)} mean ${r.mean.toFixed(2).padStart(6)}  max ${r.max}`);
    }
    console.log(rows.join('\n'));
    for (const [file, r] of Object.entries(results)) expect(r.mean, file).toBeLessThan(LIMITS[file] ?? 1);
  });
});

/** Mean error allowed (8-bit levels); most are well under a level. */
const LIMITS: Record<string, number> = { vibrance: 3 };

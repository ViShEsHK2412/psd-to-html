/**
 * The SVG filter graphs (adjustments.ts) evaluated on the CPU with 8-bit intermediates, as Chrome
 * renders them, against the per-pixel reference (adjust-math.ts) on random colours.
 */
import { describe, expect, it } from 'vitest';
import * as M from '../src/adjust-math.ts';
import { lowerAdjustment } from '../src/adjustments.ts';

type RGB = M.RGB;
const cl = (v: number) => Math.min(1, Math.max(0, v));
const q8 = (v: number) => Math.round(cl(v) * 255) / 255;

/** Runs a filter's primitives (the subset adjustments.ts emits) on one colour. */
export function runFilter(svg: string, c: RGB): RGB {
  const imgs = new Map<string, number[]>([['SourceGraphic', [...c]]]);
  const linearFilter = /<filter[^>]*color-interpolation-filters="linearRGB"/.test(svg);
  let last: number[] = [...c];
  for (const mm of svg.matchAll(/<feComponentTransfer([^>]*)>(.*?)<\/feComponentTransfer>|<(feColorMatrix|feBlend|feComposite)([^>]*)\/>/g)) {
    const tag = mm[1] !== undefined ? 'feComponentTransfer' : mm[3]!;
    const attrs = mm[1] ?? mm[4]!;
    const attr = (k: string) => new RegExp(`\\s${k}="([^"]*)"`).exec(attrs)?.[1];
    const a = imgs.get(attr('in')!)!;
    // Each primitive works in its colour space: the filter's, or its own color-interpolation-filters.
    const own = attr('color-interpolation-filters');
    const linear = own ? own === 'linearRGB' : linearFilter;
    const to = (x: number[]) => (linear ? x.map(M.srgbToLinear) : x);
    const from = (x: number[]) => (linear ? x.map((v) => M.linearToSrgb(cl(v))) : x);
    let out: number[];
    if (tag === 'feColorMatrix') {
      const v = attr('values')!.split(' ').map(Number);
      const x = to(a);
      out = from([0, 1, 2].map((r) => cl(v[r * 5]! * x[0]! + v[r * 5 + 1]! * x[1]! + v[r * 5 + 2]! * x[2]! + v[r * 5 + 4]!)));
    } else if (tag === 'feComponentTransfer') {
      const t = [...mm[2]!.matchAll(/tableValues="([^"]*)"/g)].map((x) => x[1]!.split(' ').map(Number));
      const x = to(a);
      out = from(
        [0, 1, 2].map((i) => {
          const tb = t[i]!;
          const p = x[i]! * (tb.length - 1);
          const k = Math.min(tb.length - 2, Math.floor(p));
          return tb[k]! + (tb[k + 1]! - tb[k]!) * (p - k);
        }),
      );
    } else {
      const b = imgs.get(attr('in2')!)!;
      const xa = to(a);
      const xb = to(b);
      if (tag === 'feBlend') {
        const f = attr('mode') === 'lighten' ? Math.max : Math.min;
        out = from([0, 1, 2].map((i) => f(xa[i]!, xb[i]!)));
      } else {
        const [k1, k2, k3, k4] = ['k1', 'k2', 'k3', 'k4'].map((k) => Number(attr(k)));
        out = from([0, 1, 2].map((i) => cl(k1! * xa[i]! * xb[i]! + k2! * xa[i]! + k3! * xb[i]! + k4!)));
      }
    }
    out = out.map(q8); // 8-bit intermediates
    imgs.set(attr('result')!, out);
    last = out;
  }
  return last as RGB;
}

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const randomColor = (): RGB => [Math.round(rnd() * 255) / 255, Math.round(rnd() * 255) / 255, Math.round(rnd() * 255) / 255];

function compare(kind: string, params: Record<string, unknown>, reference: (c: RGB) => RGB, samples = 4000) {
  const low = lowerAdjustment(kind, params, 'f')!;
  let sum = 0;
  let worst = 0;
  for (let i = 0; i < samples; i++) {
    const c = randomColor();
    const got = runFilter(low.svgFilter!, c);
    const ref = reference(c);
    for (let k = 0; k < 3; k++) {
      const e = Math.abs(Math.round(got[k]! * 255) - Math.round(cl(ref[k]!) * 255));
      sum += e;
      worst = Math.max(worst, e);
    }
  }
  return { mean: sum / samples / 3, worst };
}

const SEL = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks'] as const;

// Thousands of simulated filter runs: slow when the browser tests run alongside.
describe('adjustment filter graphs vs the reference (8-bit, random colours)', { timeout: 60_000 }, () => {
  it('color balance (lookup tables): exact', () => {
    const tones: [RGB, RGB, RGB] = [[20, -10, 0], [-15, 10, 30], [0, 0, -20]];
    const p = { shadows: { cyanRed: 20, magentaGreen: -10, yellowBlue: 0 }, midtones: { cyanRed: -15, magentaGreen: 10, yellowBlue: 30 }, highlights: { cyanRed: 0, magentaGreen: 0, yellowBlue: -20 }, preserveLuminosity: true };
    const r = compare('color balance', p, (c) => c.map((v, i) => M.colorBalanceCurve(tones, true, i as 0 | 1 | 2)(v)) as RGB);
    expect(r.worst).toBeLessThanOrEqual(1);
  });

  it('selective color, relative and absolute', () => {
    const adj = { reds: { c: -30, m: 10, y: 0, k: 0 }, blues: { c: 20, m: -20, y: 0, k: 5 }, neutrals: { c: 10, m: 0, y: -10, k: 0 }, whites: { c: 0, m: 0, y: 15, k: 0 } };
    const rows = SEL.map((k) => {
      const o = (adj as Record<string, { c: number; m: number; y: number; k: number }>)[k];
      return [o?.c ?? 0, o?.m ?? 0, o?.y ?? 0, o?.k ?? 0] as [number, number, number, number];
    });
    for (const mode of ['relative', 'absolute'] as const) {
      const r = compare('selective color', { mode, ...adj }, (c) => M.selectiveColor(c, mode === 'relative', rows));
      expect(r.mean, mode).toBeLessThan(0.8);
      expect(r.worst, mode).toBeLessThanOrEqual(4);
    }
  });

  it('black & white with and without tint', () => {
    const w = { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 };
    const weights = [40, 60, 40, 60, 20, 80];
    const plain = compare('black & white', w, (c) => {
      const g = cl(M.blackWhiteGray(c, weights));
      return [g, g, g];
    });
    expect(plain.worst).toBeLessThanOrEqual(3);
    const tinted = compare('black & white', { ...w, useTint: true, tintColor: { r: 225, g: 211, b: 179 } }, (c) => M.setLum([225 / 255, 211 / 255, 179 / 255], cl(M.blackWhiteGray(c, weights))));
    expect(tinted.worst).toBeLessThanOrEqual(5);
    expect(tinted.mean).toBeLessThan(1);
  });

  it('photo filter (linear-light matrix + luminosity)', () => {
    const color: RGB = [236 / 255, 138 / 255, 0];
    const r = compare('photo filter', { color: { r: 236, g: 138, b: 0 }, density: 0.4, preserveLuminosity: false }, (c) => M.photoFilter(c, color, 0.4, false));
    expect(r.worst).toBeLessThanOrEqual(2);
    const lum = compare('photo filter', { color: { r: 236, g: 138, b: 0 }, density: 0.4, preserveLuminosity: true }, (c) => M.photoFilter(c, color, 0.4, true));
    expect(lum.mean).toBeLessThan(1.5); // Photoshop's ClipColor isn't reproduced where the restore clips
  });

  it('hue/saturation: exact HSL hue rotation, lightness, and saturation with the S = 1 clamp', () => {
    for (const master of [{ hue: 40, saturation: 0, lightness: 0 }, { hue: -75, saturation: 0, lightness: -10 }, { hue: 0, saturation: -40, lightness: 0 }, { hue: 40, saturation: 25, lightness: -10 }]) {
      const r = compare('hue/saturation', { master }, (c) => M.hueSaturation(c, master, false), 2500);
      expect(r.mean, JSON.stringify(master)).toBeLessThan(0.8);
      expect(r.worst, JSON.stringify(master)).toBeLessThanOrEqual(master.saturation > 0 ? 8 : 3);
    }
  });

  it('colorize and threshold', () => {
    const c = { hue: 200, saturation: 40, lightness: 5 };
    expect(compare('hue/saturation', { colorize: true, colorization: c }, (x) => M.hueSaturation(x, c, true)).worst).toBeLessThanOrEqual(2);
    expect(compare('threshold', { level: 128 }, (x) => (M.thresholdWhite(x, 128) ? [1, 1, 1] : [0, 0, 0])).mean).toBeLessThan(2); // rounding at the edge
  });
});

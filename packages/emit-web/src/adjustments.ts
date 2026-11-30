/**
 * Adjustment layers → CSS backdrop-filter.
 *
 * An adjustment layer changes the colors of everything beneath it. On the web, an element with
 * `backdrop-filter` does exactly that to whatever is painted behind it, and its opacity and
 * mask behave like the adjustment layer's opacity and mask. Exact per-channel color math
 * (levels, curves, exposure, posterize, threshold, gradient map, channel mixer) becomes an SVG
 * filter with 256-entry lookup tables, referenced as `backdrop-filter: url(#id)`.
 *
 * All SVG filters use color-interpolation-filters="sRGB" so the math runs on sRGB values,
 * like Photoshop's 8-bit RGB documents.
 */
import { round } from '@psdc/model';

export interface AdjustmentLowering {
  /** value for backdrop-filter */
  backdropFilter: string;
  /** <filter> element markup, when backdropFilter references one */
  svgFilter?: string;
  /** true when the result should match Photoshop closely */
  exact: boolean;
  reasons: string[];
}

type Lut = number[]; // 256 values in 0–1

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const identity = (): Lut => Array.from({ length: 256 }, (_, i) => i / 255);

function lutString(lut: Lut): string {
  return lut.map((v) => round(clamp01(v), 4)).join(' ');
}

function componentTransfer(r: Lut, g: Lut, b: Lut, type: 'table' | 'discrete' = 'table'): string {
  return (
    '<feComponentTransfer>' +
    `<feFuncR type="${type}" tableValues="${lutString(r)}"/>` +
    `<feFuncG type="${type}" tableValues="${lutString(g)}"/>` +
    `<feFuncB type="${type}" tableValues="${lutString(b)}"/>` +
    '</feComponentTransfer>'
  );
}

/** Luminance → gray (Rec. 601 weights, as Photoshop uses for 8-bit RGB luminosity). */
const GRAY_MATRIX = '<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0"/>';

/**
 * HSL lightness → gray: (max(R,G,B) + min(R,G,B)) / 2. SVG has no max/min of channels, but
 * blending single-channel copies with lighten/darken computes them per pixel.
 */
const HSL_LIGHTNESS =
  '<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 1 0" result="psdc-r"/>' +
  '<feColorMatrix in="SourceGraphic" type="matrix" values="0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 1 0" result="psdc-g"/>' +
  '<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 1 0" result="psdc-b"/>' +
  '<feBlend in="psdc-r" in2="psdc-g" mode="lighten" result="psdc-max1"/><feBlend in="psdc-max1" in2="psdc-b" mode="lighten" result="psdc-max"/>' +
  '<feBlend in="psdc-r" in2="psdc-g" mode="darken" result="psdc-min1"/><feBlend in="psdc-min1" in2="psdc-b" mode="darken" result="psdc-min"/>' +
  '<feComposite in="psdc-max" in2="psdc-min" operator="arithmetic" k2="0.5" k3="0.5"/>';

function filter(id: string, body: string): string {
  return `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${body}</filter>`;
}

const compose = (inner: Lut, outer: Lut): Lut => inner.map((v) => outer[Math.round(clamp01(v) * 255)]!);

// ---------------------------------------------------------------------------
// Lookup-table builders (exported for tests)
// ---------------------------------------------------------------------------

export interface LevelsChannel {
  shadowInput: number;
  highlightInput: number;
  shadowOutput: number;
  highlightOutput: number;
  midtoneInput: number;
}

export function levelsLut(c: LevelsChannel): Lut {
  const span = Math.max(1, c.highlightInput - c.shadowInput);
  const gamma = c.midtoneInput > 0 ? c.midtoneInput : 1;
  return identity().map((v) => {
    let t = clamp01((v * 255 - c.shadowInput) / span);
    t = t ** (1 / gamma);
    return (c.shadowOutput + t * (c.highlightOutput - c.shadowOutput)) / 255;
  });
}

/** Natural cubic spline through curve points (input/output 0–255), sampled at 256 inputs. */
export function curveLut(points: { input: number; output: number }[]): Lut {
  const pts = [...points].sort((a, b) => a.input - b.input);
  if (pts.length < 2) return identity();
  const n = pts.length;
  const x = pts.map((p) => p.input);
  const y = pts.map((p) => p.output);
  // second derivatives (natural spline: 0 at the ends)
  const m = new Array<number>(n).fill(0);
  if (n > 2) {
    const a = new Array<number>(n).fill(0);
    const b = new Array<number>(n).fill(0);
    const c = new Array<number>(n).fill(0);
    const d = new Array<number>(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      a[i] = x[i]! - x[i - 1]!;
      b[i] = 2 * (x[i + 1]! - x[i - 1]!);
      c[i] = x[i + 1]! - x[i]!;
      d[i] = 6 * ((y[i + 1]! - y[i]!) / (x[i + 1]! - x[i]! || 1) - (y[i]! - y[i - 1]!) / (x[i]! - x[i - 1]! || 1));
    }
    for (let i = 2; i < n - 1; i++) {
      const w = a[i]! / b[i - 1]!;
      b[i] = b[i]! - w * c[i - 1]!;
      d[i] = d[i]! - w * d[i - 1]!;
    }
    for (let i = n - 2; i >= 1; i--) m[i] = (d[i]! - c[i]! * m[i + 1]!) / b[i]!;
  }
  return identity().map((v) => {
    const xi = v * 255;
    if (xi <= x[0]!) return y[0]! / 255;
    if (xi >= x[n - 1]!) return y[n - 1]! / 255;
    let i = 0;
    while (i < n - 2 && xi > x[i + 1]!) i++;
    const h = x[i + 1]! - x[i]! || 1;
    const t1 = (x[i + 1]! - xi) / h;
    const t2 = (xi - x[i]!) / h;
    const val = t1 * y[i]! + t2 * y[i + 1]! + ((t1 ** 3 - t1) * m[i]! + (t2 ** 3 - t2) * m[i + 1]!) * (h * h) / 6;
    return val / 255;
  });
}

const toLinear = (u: number) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
const toSrgb = (u: number) => {
  const c = clamp01(u);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
};

/** Photoshop Exposure works in linear light: out = ((in·2^exposure) + offset)^(1/gamma). */
export function exposureLut(exposure: number, offset: number, gamma: number): Lut {
  const g = gamma > 0 ? gamma : 1;
  return identity().map((v) => toSrgb(Math.max(0, toLinear(v) * 2 ** exposure + offset) ** (1 / g)));
}

export function posterizeLut(levels: number): Lut {
  const n = Math.max(2, Math.round(levels));
  return identity().map((v) => Math.min(n - 1, Math.floor(v * n)) / (n - 1));
}

/**
 * Brightness/Contrast. Legacy mode is linear. The modern mode is a smooth curve in Photoshop;
 * approximated here with a gamma-style brightness and a contrast S-curve around the mean.
 */
export function brightnessContrastLut(brightness: number, contrast: number, legacy: boolean, mean = 127): Lut {
  const mid = mean / 255;
  if (legacy) {
    return identity().map((v) => {
      const b = v + brightness / 255;
      return (b - mid) * (1 + contrast / 100) + mid;
    });
  }
  const gamma = brightness >= 0 ? 1 / (1 + brightness / 100) : 1 - brightness / 100;
  const k = contrast >= 0 ? 1 + (contrast / 100) * 1.5 : 1 / (1 - (contrast / 100) * 1.5);
  return identity().map((v) => {
    const bv = v ** gamma;
    // logistic-shaped contrast around the mean, normalized to keep 0→0 and 1→1
    const s = (u: number) => 1 / (1 + Math.exp(-k * 4 * (u - mid)));
    const lo = s(0);
    const hi = s(1);
    return k === 1 ? bv : (s(bv) - lo) / (hi - lo);
  });
}

/** HSL (all 0–1) → RGB (0–1). */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
}

// ---------------------------------------------------------------------------

type Params = Record<string, unknown>;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Converts an adjustment layer to a backdrop-filter. Returns undefined if it has no web equivalent yet. */
export function lowerAdjustment(kind: string, p: Params, filterId: string): AdjustmentLowering | undefined {
  const url = `url(#${filterId})`;
  switch (kind) {
    case 'invert':
      return { backdropFilter: 'invert(1)', exact: true, reasons: [] };

    case 'levels': {
      const ch = (p.channels as LevelsChannel[] | undefined) ?? [];
      const master = ch[0] ? levelsLut(ch[0]) : identity();
      const per = [1, 2, 3].map((i) => (ch[i] ? compose(levelsLut(ch[i]!), master) : master));
      return { backdropFilter: url, svgFilter: filter(filterId, componentTransfer(per[0]!, per[1]!, per[2]!)), exact: true, reasons: [] };
    }

    case 'curves': {
      const ch = (p.channels as { input: number; output: number }[][] | undefined) ?? [];
      const master = ch[0] ? curveLut(ch[0]) : identity();
      const per = [1, 2, 3].map((i) => (ch[i]?.length ? compose(curveLut(ch[i]!), master) : master));
      return { backdropFilter: url, svgFilter: filter(filterId, componentTransfer(per[0]!, per[1]!, per[2]!)), exact: true, reasons: [] };
    }

    case 'exposure': {
      const lut = exposureLut(num(p.exposure), num(p.offset), num(p.gamma, 1));
      return { backdropFilter: url, svgFilter: filter(filterId, componentTransfer(lut, lut, lut)), exact: true, reasons: [] };
    }

    case 'posterize': {
      const lut = posterizeLut(num(p.levels, 4));
      return { backdropFilter: url, svgFilter: filter(filterId, componentTransfer(lut, lut, lut)), exact: true, reasons: [] };
    }

    case 'threshold': {
      const level = num(p.level, 128);
      const lut = identity().map((v) => (v * 255 >= level ? 1 : 0));
      return { backdropFilter: url, svgFilter: filter(filterId, GRAY_MATRIX + componentTransfer(lut, lut, lut)), exact: true, reasons: [] };
    }

    case 'brightness/contrast': {
      const legacy = !!p.useLegacy;
      const lut = brightnessContrastLut(num(p.brightness), num(p.contrast), legacy, num(p.meanValue, 127));
      return {
        backdropFilter: url,
        svgFilter: filter(filterId, componentTransfer(lut, lut, lut)),
        exact: legacy,
        reasons: legacy ? [] : ['adjustment:brightness-contrast-curve-approximated'],
      };
    }

    case 'gradient map': {
      const stops = ((p.colorStops as { color: Record<string, number>; location: number; midpoint: number }[] | undefined) ?? []).slice().sort((a, b) => a.location - b.location);
      if (!stops.length || p.gradientType === 'noise') return undefined;
      const reverse = !!p.reverse;
      const sample = (t: number, channel: 'r' | 'g' | 'b') => {
        const u = reverse ? 1 - t : t;
        if (u <= stops[0]!.location) return num(stops[0]!.color[channel]) / 255;
        for (let i = 0; i < stops.length - 1; i++) {
          const a = stops[i]!;
          const b = stops[i + 1]!;
          if (u <= b.location) {
            let f = (u - a.location) / (b.location - a.location || 1);
            const mid = Math.min(0.99, Math.max(0.01, a.midpoint ?? 0.5));
            f = f <= mid ? (f / mid) * 0.5 : 0.5 + ((f - mid) / (1 - mid)) * 0.5;
            return (num(a.color[channel]) + (num(b.color[channel]) - num(a.color[channel])) * f) / 255;
          }
        }
        return num(stops[stops.length - 1]!.color[channel]) / 255;
      };
      const lut = (c: 'r' | 'g' | 'b') => identity().map((v) => sample(v, c));
      return { backdropFilter: url, svgFilter: filter(filterId, GRAY_MATRIX + componentTransfer(lut('r'), lut('g'), lut('b'))), exact: true, reasons: [] };
    }

    case 'channel mixer': {
      type Ch = { red: number; green: number; blue: number; constant: number };
      const mono = !!p.monochrome;
      const row = (c: Ch | undefined, fallback: [number, number, number]) => {
        const v = c ? [c.red, c.green, c.blue].map((x) => x / 100) : fallback;
        return `${v.map((x) => round(x, 4)).join(' ')} 0 ${round((c?.constant ?? 0) / 100, 4)}`;
      };
      const gray = p.gray as Ch | undefined;
      const rows = mono
        ? [row(gray, [0.4, 0.4, 0.2]), row(gray, [0.4, 0.4, 0.2]), row(gray, [0.4, 0.4, 0.2])]
        : [row(p.red as Ch, [1, 0, 0]), row(p.green as Ch, [0, 1, 0]), row(p.blue as Ch, [0, 0, 1])];
      const matrix = `<feColorMatrix type="matrix" values="${rows.join(' ')} 0 0 0 1 0"/>`;
      return { backdropFilter: url, svgFilter: filter(filterId, matrix), exact: true, reasons: [] };
    }

    case 'hue/saturation': {
      if (p.colorize) {
        // Colorize: every pixel becomes HSL(hue, saturation, L ± lightness) where L is the pixel's HSL
        // lightness — a function of L only, so: compute L, then three lookup tables.
        const c = (p.colorization as { hue: number; saturation: number; lightness: number } | undefined) ?? { hue: 0, saturation: 25, lightness: 0 };
        const l = c.lightness / 100;
        const rgbAt = (lum: number) => {
          const L = l >= 0 ? lum + (1 - lum) * l : lum * (1 + l);
          return hslToRgb(c.hue / 360, c.saturation / 100, L);
        };
        const lut = (i: 0 | 1 | 2) => identity().map((v) => rgbAt(v)[i]);
        return {
          backdropFilter: url,
          svgFilter: filter(filterId, HSL_LIGHTNESS + componentTransfer(lut(0), lut(1), lut(2))),
          exact: true,
          reasons: [],
        };
      }
      const master = (p.master as { hue: number; saturation: number; lightness: number } | undefined) ?? { hue: 0, saturation: 0, lightness: 0 };
      const reasons = ['adjustment:hue-saturation-approximated'];
      const ranges = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'].filter((k) => {
        const r = p[k] as { hue: number; saturation: number; lightness: number } | undefined;
        return r && (r.hue || r.saturation || r.lightness);
      });
      if (ranges.length) reasons.push('adjustment:hue-saturation-color-ranges-ignored');
      const parts: string[] = [];
      if (master.hue) parts.push(`hue-rotate(${round(master.hue, 2)}deg)`);
      if (master.saturation) parts.push(`saturate(${round(1 + master.saturation / 100, 3)})`);
      if (master.lightness > 0) {
        // lighten toward white: v + (1 - v)·l
        const l = master.lightness / 100;
        const lut = identity().map((v) => v + (1 - v) * l);
        return {
          backdropFilter: [...parts, url].join(' '),
          svgFilter: filter(filterId, componentTransfer(lut, lut, lut)),
          exact: false,
          reasons,
        };
      }
      if (master.lightness < 0) parts.push(`brightness(${round(1 + master.lightness / 100, 3)})`);
      return { backdropFilter: parts.join(' ') || 'none', exact: false, reasons };
    }

    case 'black & white':
      return { backdropFilter: url, svgFilter: filter(filterId, GRAY_MATRIX), exact: false, reasons: ['adjustment:black-white-uses-luminosity'] };

    case 'vibrance': {
      const s = num(p.saturation) + num(p.vibrance) * 0.5;
      return { backdropFilter: `saturate(${round(1 + s / 100, 3)})`, exact: false, reasons: ['adjustment:vibrance-approximated'] };
    }

    default:
      // color balance, selective color, photo filter, color lookup: not yet expressible
      return undefined;
  }
}

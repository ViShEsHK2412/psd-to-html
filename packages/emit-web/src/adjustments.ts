/**
 * Adjustment layers → CSS backdrop-filter.
 *
 * An adjustment layer changes the colors of everything beneath it. On the web, an element with
 * `backdrop-filter` does exactly that to whatever is painted behind it, and its opacity and
 * mask behave like the adjustment layer's opacity and mask.
 *
 * The per-pixel math is Photoshop's as reverse-engineered by PhotoCraft (see adjust-math.ts, which
 * the tests check against Photoshop's own composites). Here it becomes SVG filter graphs:
 *
 * - Tone curves that work channel by channel (levels, curves, exposure, posterize, brightness/
 *   contrast, color balance, threshold and gradient-map lookups) are 256-entry tables: exact.
 * - Linear maps are color matrices, in linear light where Photoshop works there (photo filter,
 *   vibrance's saturation): exact up to 8-bit rounding.
 * - Rules that depend on which channel is largest or smallest (selective color, black & white) are
 *   built from per-pixel max/min (lighten/darken blends) and arithmetic composites.
 *
 * SVG arithmetic also applies to alpha and clamps every intermediate to 0–1, so subtraction uses an
 * inverted image (1 − x) and signed sums an offset encoding (0.5 + x/2), keeping alpha at 1.
 * All filters use color-interpolation-filters="sRGB" (Photoshop's 8-bit RGB documents) unless a
 * primitive needs linear light.
 */
import { round } from '@psdc/model';
import * as M from './adjust-math.ts';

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
type RGB = M.RGB;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const identity = (): Lut => Array.from({ length: 256 }, (_, i) => i / 255);
const lutOf = (f: (v: number) => number): Lut => identity().map((v) => clamp01(f(v)));
const lutString = (lut: Lut) => lut.map((v) => round(clamp01(v), 4)).join(' ');
const n4 = (v: number) => round(v, 6);

// ---------------------------------------------------------------------------------------------
// Lookup tables (exported for tests and tools)
// ---------------------------------------------------------------------------------------------

export interface LevelsChannel {
  shadowInput: number;
  highlightInput: number;
  shadowOutput: number;
  highlightOutput: number;
  midtoneInput: number;
}

const toLevels = (c: LevelsChannel): M.LevelsChannel => ({
  inBlack: c.shadowInput / 255,
  inWhite: c.highlightInput / 255,
  outBlack: c.shadowOutput / 255,
  outWhite: c.highlightOutput / 255,
  gamma: c.midtoneInput > 0 ? c.midtoneInput : 1,
});

/** Levels on whole levels, with Photoshop's shadow toe above gamma 1. */
export function levelsLut(c: LevelsChannel): Lut {
  const ch = toLevels(c);
  return lutOf((v) => M.levels8(ch, v));
}

/** Natural cubic spline through curve points (input/output 0–255), sampled at 256 inputs. */
export function curveLut(points: { input: number; output: number }[]): Lut {
  const pts = points.map((p) => ({ input: p.input / 255, output: p.output / 255 }));
  return lutOf((v) => M.curveAt(pts, v));
}

/** Exposure in linear light through a 2.2 gamma (as Photoshop does in 8/16-bit RGB). */
export function exposureLut(exposure: number, offset: number, gamma: number): Lut {
  return lutOf((v) => M.exposure(v, exposure, offset, gamma));
}

export function posterizeLut(levels: number): Lut {
  return lutOf((v) => M.posterize(v, levels));
}

/** Brightness/Contrast: legacy (linear around 128) or modern (Photoshop's smooth curves). */
export function brightnessContrastLut(brightness: number, contrast: number, legacy: boolean): Lut {
  return lutOf((v) => (legacy ? M.legacyBrightnessContrast(v, brightness, contrast) : M.modernContrast(M.modernBrightness(v, brightness), contrast)));
}

export const hslToRgb = M.hslToRgb;

// ---------------------------------------------------------------------------------------------
// SVG filter graph builder
// ---------------------------------------------------------------------------------------------

/** Builds a filter body; each step returns its result name. */
class Graph {
  private parts: string[] = [];
  private n = 0;
  private readonly prefix: string;
  constructor(prefix: string) {
    this.prefix = prefix;
  }

  private name(): string {
    return `${this.prefix}${this.n++}`;
  }
  private add(markup: (result: string) => string): string {
    const r = this.name();
    this.parts.push(markup(r));
    return r;
  }

  /** 4×5 color matrix rows for R, G, B (alpha kept). `linear`: in linear-light RGB. */
  matrix(input: string, rows: [number[], number[], number[]], linear = false): string {
    const v = [...rows.map((r) => [...r.slice(0, 3), 0, r[3] ?? 0].map(n4).join(' ')), '0 0 0 1 0'].join(' ');
    const cif = linear ? ' color-interpolation-filters="linearRGB"' : '';
    return this.add((r) => `<feColorMatrix in="${input}"${cif} type="matrix" values="${v}" result="${r}"/>`);
  }
  /** Gray image of a weighted sum of channels. */
  gray(input: string, w: RGB): string {
    return this.matrix(input, [[...w], [...w], [...w]]);
  }
  /** One channel copied to all three. */
  channel(input: string, i: 0 | 1 | 2): string {
    const w: RGB = [0, 0, 0];
    w[i] = 1;
    return this.gray(input, w);
  }
  tables(input: string, r: Lut, g: Lut = r, b: Lut = r): string {
    return this.add(
      (res) =>
        `<feComponentTransfer in="${input}" result="${res}"><feFuncR type="table" tableValues="${lutString(r)}"/><feFuncG type="table" tableValues="${lutString(g)}"/><feFuncB type="table" tableValues="${lutString(b)}"/></feComponentTransfer>`,
    );
  }
  invert(input: string): string {
    return this.tables(input, [1, 0], [1, 0], [1, 0]);
  }
  blend(a: string, b: string, mode: 'lighten' | 'darken'): string {
    return this.add((r) => `<feBlend in="${a}" in2="${b}" mode="${mode}" result="${r}"/>`);
  }
  /** k1·a·b + k2·a + k3·b + k4 per channel (alpha too: keep k1+k2+k3+k4 ≥ 1 for opaque input). */
  arith(a: string, b: string, k1: number, k2: number, k3: number, k4: number): string {
    return this.add((r) => `<feComposite in="${a}" in2="${b}" operator="arithmetic" k1="${n4(k1)}" k2="${n4(k2)}" k3="${n4(k3)}" k4="${n4(k4)}" result="${r}"/>`);
  }
  add2(a: string, b: string): string {
    return this.arith(a, b, 0, 1, 1, 0);
  }
  /** max(0, a − b), via a + (1 − b) − 1. */
  minus(a: string, b: string): string {
    return this.arith(a, this.invert(b), 0, 1, 1, -1);
  }
  mul(a: string, b: string): string {
    return this.arith(a, b, 1, 0, 0, 0);
  }
  /** Per-channel max and min of the other two channels: (max(G,B), max(R,B), max(R,G)) and min. */
  others(input: string): { max: string; min: string } {
    const p1 = this.matrix(input, [[0, 1, 0], [1, 0, 0], [1, 0, 0]]);
    const p2 = this.matrix(input, [[0, 0, 1], [0, 0, 1], [0, 1, 0]]);
    return { max: this.blend(p1, p2, 'lighten'), min: this.blend(p1, p2, 'darken') };
  }
  /** Gray images of the pixel's largest and smallest channel. */
  extremes(input: string): { max: string; min: string } {
    const r = this.channel(input, 0);
    const g = this.channel(input, 1);
    const b = this.channel(input, 2);
    return { max: this.blend(this.blend(r, g, 'lighten'), b, 'lighten'), min: this.blend(this.blend(r, g, 'darken'), b, 'darken') };
  }
  /** Weighted channel sums with signed weights, as an offset-encoded image 0.5 + (Σ)/(2·scale). */
  build(): string {
    return this.parts.join('');
  }
}

/** The document an adjustment belongs to: Photoshop's math depends on its depth and mode. */
export interface AdjustmentContext {
  /** 8, 16 or 32 bits per channel */
  bitDepth?: number;
  /** 'RGB', 'Grayscale', 'CMYK', … */
  colorMode?: string;
}

// Set for the duration of one lowerAdjustment call.
let ctx = { linear: false, exposureGamma: 2.2, gray: false };

function filter(id: string, body: string): string {
  // 32-bit documents hold linear light: Photoshop adjusts those values, so the whole graph does.
  const space = ctx.linear ? 'linearRGB' : 'sRGB';
  return `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="${space}">${body}</filter>`;
}

const tableFilter = (id: string, r: Lut, g: Lut = r, b: Lut = r): AdjustmentLowering => {
  const gph = new Graph(`${id}-`);
  gph.tables('SourceGraphic', r, g, b);
  return { backdropFilter: `url(#${id})`, svgFilter: filter(id, gph.build()), exact: true, reasons: [] };
};

/** W3C luminosity weights (0.30, 0.59, 0.11): Photoshop's threshold and gradient map use them. */
const LUM: RGB = [0.3, 0.59, 0.11];

/**
 * `color` plus an offset-encoded signed delta: out = color + scale·(2·enc − 1), where enc is a gray
 * or per-channel image 0.5 + delta/(2·scale).
 */
function applySigned(g: Graph, color: string, enc: string, scale: number): string {
  return g.arith(color, enc, 0, 1, 2 * scale, -scale);
}

/** Offset encoding of pos − neg: 0.5·(pos/scale) + 0.5·(1 − neg/scale). */
function signedPair(g: Graph, pos: string, neg: string): string {
  return g.arith(pos, g.invert(neg), 0, 0.5, 0.5, 0);
}

/**
 * Σ over (image, 3×3 coefficient rows) of rows·image, split into positive and negative parts and
 * offset-encoded at `scale` (so sums up to `scale` don't clip). Returns the encoded image.
 */
function signedSum(g: Graph, terms: { image: string; rows: [RGB, RGB, RGB] }[], scale: number): string {
  const part = (sign: 1 | -1) => {
    let acc: string | undefined;
    for (const t of terms) {
      const rows = t.rows.map((r) => r.map((v) => (Math.sign(v) === sign ? Math.abs(v) / scale : 0))) as [RGB, RGB, RGB];
      if (rows.every((r) => r.every((v) => v === 0))) continue;
      const img = g.matrix(t.image, rows);
      acc = acc ? g.add2(acc, img) : img;
    }
    return acc;
  };
  const pos = part(1);
  const neg = part(-1);
  const black = () => g.matrix('SourceGraphic', [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  return signedPair(g, pos ?? black(), neg ?? black());
}

// ---------------------------------------------------------------------------------------------
// Exact HSL hue rotation
// ---------------------------------------------------------------------------------------------

/**
 * Rotating the HSL hue keeps a colour's largest and smallest channel; the result is linear in the
 * colour within each of 12 regions: the 6 orderings of R, G, B (hue sectors), each split where the
 * rotated hue crosses into the next sector. So: exact 8-bit comparisons pick the region, and each
 * region applies its own 3×3 matrix (solved from the reference rotation). Continuous at every
 * boundary, so 8-bit rounding there is harmless.
 */
function hslHueRotate(g: Graph, input: string, degrees: number): string {
  const turn = ((((degrees / 60) % 6) + 6) % 6); // rotation in sectors
  const k0 = Math.floor(turn);
  const phi = turn - k0;
  // X ≥ Y on whole 8-bit levels: clamp(255·(X − Y) + 1). Its complement is 1 − mask.
  const ge = (a: 0 | 1 | 2, b: 0 | 1 | 2) => {
    const row: number[] = [0, 0, 0];
    row[a] = 255;
    row[b] = -255;
    return g.matrix(input, [[...row, 1], [...row, 1], [...row, 1]]);
  };
  const rg = ge(0, 1);
  const gb = ge(1, 2);
  const rb = ge(0, 2);
  const not = (m: string) => g.invert(m);
  // Sector s: hue in [s, s+1) · 60°. Channels (max, mid, min) per sector, mid rising on even sectors.
  const sectors: { mask: string; max: number; mid: number; min: number }[] = [
    { mask: g.mul(rg, gb), max: 0, mid: 1, min: 2 }, // R ≥ G ≥ B
    { mask: g.mul(not(rg), rb), max: 1, mid: 0, min: 2 }, // G > R ≥ B
    { mask: g.mul(gb, not(rb)), max: 1, mid: 2, min: 0 }, // G ≥ B > R
    { mask: g.mul(not(gb), not(rg)), max: 2, mid: 1, min: 0 }, // B > G > R
    { mask: g.mul(not(rb), rg), max: 2, mid: 0, min: 1 }, // B > R ≥ G
    { mask: g.mul(rb, not(gb)), max: 0, mid: 2, min: 1 }, // R ≥ B > G
  ];
  const rotate = (c: RGB): RGB => {
    const [h, sat, l] = M.rgbToHsl(c);
    return M.hslToRgb((((h + degrees / 360) % 1) + 1) % 1, sat, l);
  };
  // A colour of sector s at fraction f (0–1) with largest channel hi and smallest lo.
  const sample = (sIdx: number, f: number, hi: number, lo: number): RGB => {
    const sec = sectors[sIdx]!;
    const c: number[] = [0, 0, 0];
    c[sec.max] = hi;
    c[sec.min] = lo;
    c[sec.mid] = lo + (hi - lo) * (sIdx % 2 === 0 ? f : 1 - f);
    return c as RGB;
  };
  const solve = (src: RGB[], dst: RGB[]): [RGB, RGB, RGB] => {
    // B = D · S⁻¹ (columns are samples).
    const S = [0, 1, 2].map((r) => [0, 1, 2].map((c) => src[c]![r]!));
    const det =
      S[0]![0]! * (S[1]![1]! * S[2]![2]! - S[1]![2]! * S[2]![1]!) -
      S[0]![1]! * (S[1]![0]! * S[2]![2]! - S[1]![2]! * S[2]![0]!) +
      S[0]![2]! * (S[1]![0]! * S[2]![1]! - S[1]![1]! * S[2]![0]!);
    const inv = [0, 1, 2].map((r) =>
      [0, 1, 2].map((c) => {
        const m = [0, 1, 2].filter((i) => i !== c).map((i) => [0, 1, 2].filter((j) => j !== r).map((j) => S[i]![j]!));
        const minor = m[0]![0]! * m[1]![1]! - m[0]![1]! * m[1]![0]!;
        return (((r + c) % 2 === 0 ? 1 : -1) * minor) / det;
      }),
    );
    return [0, 1, 2].map((r) => [0, 1, 2].map((c) => [0, 1, 2].reduce((acc, k) => acc + dst[k]![r]! * inv[k]![c]!, 0))) as [RGB, RGB, RGB];
  };
  let acc: string | undefined;
  sectors.forEach((sec, sIdx) => {
    // Split at f = 1 − φ: before it the rotated hue is in sector s+k0, after it in s+k0+1.
    const pieces: { from: number; to: number }[] = phi > 1e-9 ? [{ from: 0, to: 1 - phi }, { from: 1 - phi, to: 1 }] : [{ from: 0, to: 1 }];
    let split: string | undefined;
    if (pieces.length === 2) {
      // f ≥ 1 − φ as a linear test on (mid − min) against (max − min).
      const t = 1 - phi;
      const row: [number, number, number] = [0, 0, 0];
      const even = sIdx % 2 === 0;
      // even: (mid − min) − t(max − min) ≥ 0; odd: f = 1 − (mid−min)/(max−min) ≥ t ⇔ (1 − t)(max − min) − (mid − min) ≥ 0
      const a = even ? 1 : -1;
      const bMax = even ? -t : 1 - t;
      row[sec.mid as 0 | 1 | 2] += a * 255;
      row[sec.max as 0 | 1 | 2] += bMax * 255;
      row[sec.min as 0 | 1 | 2] += (-a - bMax) * 255;
      split = g.matrix(input, [[...row, 1], [...row, 1], [...row, 1]]);
    }
    pieces.forEach((piece, j) => {
      const fs = [0.25, 0.5, 0.75].map((u) => piece.from + (piece.to - piece.from) * u);
      const src = [sample(sIdx, fs[0]!, 0.9, 0.1), sample(sIdx, fs[1]!, 0.7, 0.25), sample(sIdx, fs[2]!, 0.85, 0.05)];
      const B = solve(src, src.map(rotate));
      const mapped = g.matrix(input, B.map((r) => [...r]) as [number[], number[], number[]]);
      let mask = sec.mask;
      if (split) mask = g.mul(mask, j === 0 ? g.invert(split) : split);
      const term = g.mul(mapped, mask);
      acc = acc ? g.add2(acc, term) : term;
    });
  });
  return acc!;
}

/**
 * Raised HSL saturation with Photoshop's clamp at S = 1: every channel moves away from the
 * lightness L by min(k, W/d), d = max − min, W = 1 − |2L − 1|. The largest and smallest channels
 * have closed forms, L ± E/2 with E = min(k·d, W); the middle one is min + t·E with the hue fraction
 * t = (mid − min)/d, computed as exp(ln(mid − min) − ln d) through lookup tables (no division in
 * SVG). Channels are then placed by exact 8-bit comparisons.
 */
function hslSaturateUp(g: Graph, input: string, k: number): string {
  const r = g.channel(input, 0);
  const gr = g.channel(input, 1);
  const b = g.channel(input, 2);
  const max = g.blend(g.blend(r, gr, 'lighten'), b, 'lighten');
  const min = g.blend(g.blend(r, gr, 'darken'), b, 'darken');
  // median = max(min(R,G), min(max(R,G), B))
  const mid = g.blend(g.blend(r, gr, 'darken'), g.blend(g.blend(r, gr, 'lighten'), b, 'darken'), 'lighten');
  const L = g.arith(max, min, 0, 0.5, 0.5, 0);
  const d = g.minus(max, min);
  const W = g.tables(L, lutOf((v) => 1 - Math.abs(2 * v - 1)));
  const E = g.blend(g.tables(d, lutOf((v) => k * v)), W, 'darken');
  const hiOut = g.arith(L, E, 0, 1, 0.5, 0); // L + E/2
  const loOut = g.arith(L, g.invert(E), 0, 1, 0.5, -0.5); // L − E/2
  // t = (mid − min)/d via logs: e(x) = 1 + ln(max(x, 1/255))/ln 255, t = exp(ln255·(e(u) − e(d))).
  const K = Math.log(255);
  const ln = lutOf((v) => 1 + Math.log(Math.max(v, 1 / 255)) / K);
  const enc = g.arith(g.tables(g.minus(mid, min), ln), g.invert(g.tables(d, ln)), 0, 1, 1, 0); // 1 + e(u) − e(d)
  const t = g.tables(enc, lutOf((v) => Math.exp(K * (v - 1))));
  const midOut = g.add2(loOut, g.mul(t, E));
  // Place them: channel i is the largest when ≥ both others, the smallest when strictly below both.
  const { max: oMax, min: oMin } = g.others(input);
  const isMax = g.arith(input, g.invert(oMax), 0, 255, 255, -254); // clamp(255·(c − max others) + 1)
  const isMin = g.arith(oMin, g.invert(input), 0, 255, 255, -255); // clamp(255·(min others − c))
  const isMid = g.minus(g.invert(isMax), isMin);
  return g.add2(g.add2(g.mul(isMax, hiOut), g.mul(isMin, loOut)), g.mul(isMid, midOut));
}

// ---------------------------------------------------------------------------------------------

type Params = Record<string, unknown>;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, number>) : undefined);
const RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;

/** ag-psd's Lab colour (l 0–1, a/b scaled by 1/127) or RGB colour → sRGB 0–1. */
export function psdColor(col: unknown, fallback: RGB): RGB {
  const c = obj(col);
  if (!c) return fallback;
  if ('l' in c) return M.labToSrgb(num(c.l) * 100, num(c.a) * 127, num(c.b) * 127);
  if ('r' in c) return [num(c.r) / 255, num(c.g) / 255, num(c.b) / 255];
  if ('k' in c) return [1 - num(c.k) / 255, 1 - num(c.k) / 255, 1 - num(c.k) / 255];
  return fallback;
}

/** Converts an adjustment layer to a backdrop-filter. Returns undefined if it has no web equivalent. */
export function lowerAdjustment(kind: string, p: Params, filterId: string, context: AdjustmentContext = {}): AdjustmentLowering | undefined {
  const linear = context.bitDepth === 32;
  // Exposure's tone curve: 2.2 in RGB, 1.732 in grayscale, none (linear samples) at 32 bits.
  const gray = /gray/i.test(context.colorMode ?? '');
  ctx = { linear, exposureGamma: linear ? 1 : gray ? 1.732 : 2.2, gray };
  const url = `url(#${filterId})`;
  switch (kind) {
    case 'invert':
      return { backdropFilter: 'invert(1)', exact: true, reasons: [] };

    case 'levels': {
      const ch = (p.channels as LevelsChannel[] | undefined) ?? [];
      const master = ch[0] ? toLevels(ch[0]) : undefined;
      const per = [1, 2, 3].map((i) => {
        // Grayscale documents store their one channel at index 1: it applies to all three here.
        const own = (gray ? ch[1] : ch[i]) ? toLevels((gray ? ch[1] : ch[i])!) : undefined;
        return lutOf((v) => {
          const lv = linear ? M.levelsFloat : M.levels8;
          const a = own ? lv(own, v) : v;
          return master ? lv(master, a) : a;
        });
      });
      return tableFilter(filterId, per[0]!, per[1]!, per[2]!);
    }

    case 'curves': {
      const ch = ((p.channels as { input: number; output: number }[][] | undefined) ?? []).map((pts) => pts.map((q) => ({ input: q.input / 255, output: q.output / 255 })));
      const per = [1, 2, 3].map((i) =>
        lutOf((v) => {
          const c = gray ? ch[1] : ch[i];
          const own = c?.length ? M.curveAt(c, v) : v;
          return ch[0]?.length ? M.curveAt(ch[0]!, own) : own;
        }),
      );
      return tableFilter(filterId, per[0]!, per[1]!, per[2]!);
    }

    case 'exposure':
      return tableFilter(filterId, lutOf((v) => M.exposure(v, num(p.exposure), num(p.offset), num(p.gamma, 1), ctx.exposureGamma)));

    case 'posterize':
      return tableFilter(filterId, posterizeLut(num(p.levels, 4)));

    case 'brightness/contrast':
      return tableFilter(filterId, p.useLegacy ? lutOf((v) => M.legacyBrightnessContrast(v, num(p.brightness), num(p.contrast), linear ? 127 : 128)) : brightnessContrastLut(num(p.brightness), num(p.contrast), false));

    case 'threshold': {
      const level = Math.round(num(p.level, 128));
      const g = new Graph(`${filterId}-`);
      // White when 30R + 59G + 11B > 100·level − 50, i.e. the rounded luminosity reaches the level.
      g.tables(g.gray('SourceGraphic', LUM), identity().map((_, i) => (i >= level ? 1 : 0)));
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: true, reasons: [] };
    }

    case 'gradient map': {
      const stops = ((p.colorStops as { color: Record<string, number>; location: number; midpoint: number }[] | undefined) ?? []).slice().sort((a, b) => a.location - b.location);
      if (!stops.length || p.gradientType === 'noise') return undefined;
      const reverse = !!p.reverse;
      // Grayscale stops hold ink (k: 0 white, 255 black).
      const comp = (c: Record<string, number>, ch: 'r' | 'g' | 'b') => (ch in c ? num(c[ch]) : 'k' in c ? 255 - num(c.k) : 0);
      const sample = (t: number, channel: 'r' | 'g' | 'b') => {
        const u = reverse ? 1 - t : t;
        if (u <= stops[0]!.location) return comp(stops[0]!.color, channel) / 255;
        for (let i = 0; i < stops.length - 1; i++) {
          const a = stops[i]!;
          const b = stops[i + 1]!;
          if (u <= b.location) {
            let f = (u - a.location) / (b.location - a.location || 1);
            const mid = Math.min(0.99, Math.max(0.01, a.midpoint ?? 0.5));
            f = f <= mid ? (f / mid) * 0.5 : 0.5 + ((f - mid) / (1 - mid)) * 0.5;
            return (comp(a.color, channel) + (comp(b.color, channel) - comp(a.color, channel)) * f) / 255;
          }
        }
        return comp(stops[stops.length - 1]!.color, channel) / 255;
      };
      const lut = (c: 'r' | 'g' | 'b') => identity().map((v) => sample(v, c));
      const g = new Graph(`${filterId}-`);
      // Driven by the W3C luminosity, not the Rec. 601 gray (within a level of Photoshop).
      g.tables(g.gray('SourceGraphic', LUM), lut('r'), lut('g'), lut('b'));
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: true, reasons: [] };
    }

    case 'channel mixer': {
      type Ch = { red: number; green: number; blue: number; constant: number };
      const row = (c: Ch | undefined, fallback: number[]) => (c ? [c.red / 100, c.green / 100, c.blue / 100, c.constant / 100] : fallback);
      const gray = row(p.gray as Ch, [0.4, 0.4, 0.2, 0]);
      const rows = (p.monochrome ? [gray, gray, gray] : [row(p.red as Ch, [1, 0, 0, 0]), row(p.green as Ch, [0, 1, 0, 0]), row(p.blue as Ch, [0, 0, 1, 0])]) as [number[], number[], number[]];
      const g = new Graph(`${filterId}-`);
      g.matrix('SourceGraphic', rows);
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: true, reasons: [] };
    }

    case 'color balance': {
      const t = (k: string): RGB => {
        const o = obj(p[k]);
        return [num(o?.cyanRed), num(o?.magentaGreen), num(o?.yellowBlue)];
      };
      const tones: [RGB, RGB, RGB] = [t('shadows'), t('midtones'), t('highlights')];
      const keep = p.preserveLuminosity !== false;
      const [r, g, b] = ([0, 1, 2] as const).map((ch) => lutOf(M.colorBalanceCurve(tones, keep, ch)));
      return tableFilter(filterId, r!, g!, b!);
    }

    case 'photo filter': {
      const color = psdColor(p.color, [0.925, 0.541, 0]);
      // 32-bit: Preserve Luminosity keeps luminance Y in the matrix; 8/16-bit restore it like the Luminosity blend.
      const m = M.photoFilterMatrix(color, num(p.density, 0.25), linear && p.preserveLuminosity !== false);
      const g = new Graph(`${filterId}-`);
      // The filter is a fixed map of D50 XYZ, i.e. a matrix in linear light.
      const f = g.matrix('SourceGraphic', m.map((r) => [...r]) as [number[], number[], number[]], true);
      if (p.preserveLuminosity !== false && !linear) {
        // Luminosity blend with the original: f + (lum(src) − lum(f)), offset-encoded.
        const d = signedPair(g, g.gray('SourceGraphic', LUM), g.gray(f, LUM));
        applySigned(g, f, d, 1);
      }
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: true, reasons: [] };
    }

    case 'black & white': {
      const w = RANGES.map((k) => num(p[k], [40, 60, 40, 60, 20, 80][RANGES.indexOf(k)]) / 100);
      const g = new Graph(`${filterId}-`);
      const { max: oMax, min: oMin } = g.others('SourceGraphic');
      const top = g.minus('SourceGraphic', oMax); // (R,G,B) − max(others): primary parts
      const bottom = g.minus(oMin, 'SourceGraphic'); // min(others) − (R,G,B): secondary parts
      const { min } = g.extremes('SourceGraphic');
      // gray = min + Σ top·w(primary) + Σ bottom·w(secondary); primaries R,G,B = reds, greens, blues;
      // the secondary on the smallest channel: B → yellows, R → cyans, G → magentas.
      const prim: RGB = [w[0]!, w[2]!, w[4]!];
      const sec: RGB = [w[3]!, w[5]!, w[1]!];
      const scale = Math.max(1, Math.max(...prim.map(Math.abs)) + Math.max(...sec.map(Math.abs)));
      const enc = signedSum(
        g,
        [
          { image: top, rows: [prim, prim, prim] },
          { image: bottom, rows: [sec, sec, sec] },
        ],
        scale,
      );
      const gray = applySigned(g, min, enc, scale);
      if (p.useTint && p.tintColor) {
        const tint = psdColor(p.tintColor, [1, 1, 1]);
        // Tinted like the Color blend mode: SetLum(tint, gray), a function of the gray alone.
        const at = (i: 0 | 1 | 2) => identity().map((v) => clamp01(M.setLum(tint, v)[i]));
        g.tables(gray, at(0), at(1), at(2));
      }
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: scale === 1, reasons: scale === 1 ? [] : ['adjustment:black-white-weights-beyond-100-percent-reduced-precision'] };
    }

    case 'selective color': {
      const relative = p.mode !== 'absolute';
      const SEL = [...RANGES, 'whites', 'neutrals', 'blacks'] as const;
      const d = SEL.map((k) => {
        const o = obj(p[k]);
        const kk = num(o?.k) / 100;
        return [num(o?.c) / 100 + kk, num(o?.m) / 100 + kk, num(o?.y) / 100 + kk] as RGB;
      });
      if (d.every((r) => r.every((v) => v === 0))) return { backdropFilter: 'none', exact: true, reasons: [] };
      const g = new Graph(`${filterId}-`);
      const src = 'SourceGraphic';
      const { max: oMax, min: oMin } = g.others(src);
      const top = g.minus(src, oMax); // channels: reds, greens, blues membership
      const bottom = g.minus(oMin, src); // channels: cyans, magentas, yellows membership
      const { max, min } = g.extremes(src);
      const whites = g.tables(min, lutOf((v) => 2 * v - 1));
      const blacks = g.tables(max, lutOf((v) => 1 - 2 * v));
      const neutrals = g.arith(g.tables(max, lutOf((v) => 1 - Math.abs(v - 0.5))), g.tables(min, lutOf((v) => 1 - Math.abs(v - 0.5))), 0, 1, 1, -1);
      // Rows: output channel i gets Σ_range membership · d[range][i].
      const rowsFor = (ranges: number[]): [RGB, RGB, RGB] => [0, 1, 2].map((i) => ranges.map((r) => d[r]![i]!) as RGB) as [RGB, RGB, RGB];
      const terms = [
        { image: top, rows: rowsFor([0, 2, 4]) }, // reds, greens, blues
        { image: bottom, rows: rowsFor([3, 5, 1]) }, // cyans (R lowest), magentas (G), yellows (B)
        { image: whites, rows: rowsFor([6, 6, 6]).map((r) => [r[0], 0, 0]) as [RGB, RGB, RGB] },
        { image: neutrals, rows: rowsFor([7, 7, 7]).map((r) => [r[0], 0, 0]) as [RGB, RGB, RGB] },
        { image: blacks, rows: rowsFor([8, 8, 8]).map((r) => [r[0], 0, 0]) as [RGB, RGB, RGB] },
      ];
      const bound = (rows: number[][]) => Math.max(...[0, 1, 2].map((i) => Math.max(...rows.map((r) => Math.abs(r[i]!)))));
      const scale = Math.max(1, bound([d[0]!, d[2]!, d[4]!]) + bound([d[1]!, d[3]!, d[5]!]) + Math.max(bound([d[6]!]), bound([d[8]!])) + bound([d[7]!]));
      // Inks scale the shift: relative by the ink present (1 − channel), absolute by the room it
      // has (adding: min(1, 2·channel); removing: min(1, 2 − 2·channel)).
      const posFactor = relative ? g.invert(src) : g.tables(src, lutOf((v) => Math.min(1, 2 * v)));
      const negFactor = relative ? posFactor : g.tables(src, lutOf((v) => Math.min(1, 2 - 2 * v)));
      // Positive ink shifts darken the channel: out = src − factor⁺·S⁺ + factor⁻·S⁻.
      const part = (sign: 1 | -1) => {
        let acc: string | undefined;
        for (const t of terms) {
          const rows = t.rows.map((r) => r.map((v) => (Math.sign(v) === sign ? Math.abs(v) / scale : 0))) as [RGB, RGB, RGB];
          if (rows.every((r) => r.every((v) => v === 0))) continue;
          const img = g.matrix(t.image, rows);
          acc = acc ? g.add2(acc, img) : img;
        }
        return acc;
      };
      const sPos = part(1);
      const sNeg = part(-1);
      const zero = () => g.matrix(src, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
      const darken = sPos ? g.mul(sPos, posFactor) : zero();
      const lighten = sNeg ? g.mul(sNeg, negFactor) : zero();
      applySigned(g, src, signedPair(g, lighten, darken), scale);
      return {
        backdropFilter: url,
        svgFilter: filter(filterId, g.build()),
        exact: scale === 1,
        reasons: scale === 1 ? [] : ['adjustment:selective-color-large-shifts-reduced-precision'],
      };
    }

    case 'hue/saturation': {
      const g = new Graph(`${filterId}-`);
      if (p.colorize) {
        // Colorize: HSL(hue, saturation, lightened L) — a function of the pixel's HSL lightness.
        const c = (p.colorization as { hue: number; saturation: number; lightness: number } | undefined) ?? { hue: 0, saturation: 25, lightness: 0 };
        const at = (i: 0 | 1 | 2) => identity().map((v) => M.hueSaturation([v, v, v], c, true)[i]);
        const { max, min } = g.extremes('SourceGraphic');
        g.tables(g.arith(max, min, 0, 0.5, 0.5, 0), at(0), at(1), at(2));
        return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: true, reasons: [] };
      }
      const master = (p.master as { hue: number; saturation: number; lightness: number } | undefined) ?? { hue: 0, saturation: 0, lightness: 0 };
      const reasons: string[] = [];
      const ranges = RANGES.filter((k) => {
        const r = obj(p[k]);
        return r && (r.hue || r.saturation || r.lightness);
      });
      if (ranges.length) reasons.push('adjustment:hue-saturation-color-ranges-ignored');
      // Lightness first (per channel, exact), then the saturation scale around the HSL lightness.
      const l = Math.min(1, Math.max(-1, master.lightness / 100));
      let cur = 'SourceGraphic';
      if (l) cur = g.tables(cur, lutOf((v) => (l > 0 ? v + (1 - v) * l : v * (1 + l))));
      if (master.hue) cur = hslHueRotate(g, cur, master.hue);
      const s = Math.min(1, Math.max(-1, master.saturation / 100));
      if (s) {
        const k = s > 0 ? 1 / Math.max(1 / 512, 1 - s) : 1 + s;
        if (s < 0) {
          // Lowering never clips: a uniform scale toward the HSL lightness.
          const { max, min } = g.extremes(cur);
          cur = g.arith(cur, g.arith(max, min, 0, 0.5, 0.5, 0), 0, k, 1 - k, 0);
        } else cur = hslSaturateUp(g, cur, k);
      }
      if (cur === 'SourceGraphic') return { backdropFilter: 'none', exact: !ranges.length, reasons };
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: reasons.length === 0, reasons };
    }

    case 'vibrance': {
      const s = num(p.saturation) / 100;
      const v = num(p.vibrance) / 100;
      // Saturation: away from the grey 0.288 R + 0.712 G in linear light (exact); vibrance's
      // chroma-dependent boost is approximated by a gentler linear-light saturation.
      const k = 1 + s + v * 0.35;
      const [gr, gg] = M.VIBRANCE_GREY;
      const rows = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? k : 0) + (1 - k) * (j === 0 ? gr : j === 1 ? gg : 0))) as [number[], number[], number[]];
      const g = new Graph(`${filterId}-`);
      g.matrix('SourceGraphic', rows, true);
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: v === 0, reasons: v === 0 ? [] : ['adjustment:vibrance-approximated'] };
    }

    case 'color lookup': {
      const data = p.lut3DFileData as Uint8Array | undefined;
      const parsed = data && p.lutFormat === 'cube' ? M.parseCube(new TextDecoder().decode(data)) : undefined;
      if (!parsed) return undefined;
      // A 3D LUT has no SVG form: keep its response along the grey axis per channel.
      const at = (i: 0 | 1 | 2) => identity().map((v) => M.lut3dSample(parsed.table, parsed.size, [v, v, v])[i]);
      const g = new Graph(`${filterId}-`);
      g.tables('SourceGraphic', at(0), at(1), at(2));
      return { backdropFilter: url, svgFilter: filter(filterId, g.build()), exact: false, reasons: ['adjustment:color-lookup-3d-reduced-to-per-channel-curves'] };
    }

    default:
      return undefined;
  }
}

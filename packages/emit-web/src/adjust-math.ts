/**
 * Photoshop adjustment math, per pixel (sRGB 0–1, 8-bit RGB documents).
 *
 * Ported from PhotoCraft's compose crate (https://github.com/storytold/photocraft,
 * crates/compose/src/adjust/{tone,color,channels}.rs and crates/color/src/blend.rs; MIT OR
 * Apache-2.0), whose formulas were reverse-engineered from Photoshop output and fitted on the
 * same corpus this project tests against. Comments keep their measurements.
 *
 * This is the reference: lookup tables for the SVG filters are sampled from it, and the tests
 * compare it with Photoshop's composites. Per-pixel functions that SVG can't express exactly are
 * approximated in adjustments.ts and measured against these.
 */

export type RGB = [number, number, number];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const max3 = (c: RGB) => Math.max(c[0], c[1], c[2]);
const min3 = (c: RGB) => Math.min(c[0], c[1], c[2]);

// ---- colour spaces ---------------------------------------------------------------------------

export const srgbToLinear = (u: number) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (u: number) => (u <= 0.0031308 ? u * 12.92 : 1.055 * u ** (1 / 2.4) - 0.055);

/** D50 white, and Bradford-adapted sRGB ↔ D50 XYZ (as in the ICC sRGB profile). */
export const D50: RGB = [0.96422, 1.0, 0.82521];
export const SRGB_TO_XYZ_D50: [RGB, RGB, RGB] = [
  [0.436074, 0.385064, 0.14308],
  [0.222504, 0.716878, 0.060618],
  [0.013932, 0.097104, 0.714173],
];
export const XYZ_D50_TO_SRGB: [RGB, RGB, RGB] = [
  [3.133856, -1.616867, -0.490615],
  [-0.978768, 1.916142, 0.033454],
  [0.071945, -0.228991, 1.405243],
];
export const mat3Mul = (m: [RGB, RGB, RGB], v: RGB): RGB => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

/** CIE L*a*b* (D50) → encoded sRGB. */
export function labToSrgb(L: number, a: number, b: number): RGB {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const e = 6 / 29;
  const finv = (t: number) => (t > e ? t ** 3 : 3 * e * e * (t - 4 / 29));
  const xyz: RGB = [finv(fx) * D50[0], finv(fy) * D50[1], finv(fz) * D50[2]];
  return mat3Mul(XYZ_D50_TO_SRGB, xyz).map((v) => clamp01(linearToSrgb(clamp01(v)))) as RGB;
}

// ---- blend-mode helpers (W3C compositing) ---------------------------------------------------------

/** Luminosity of the blend modes: 0.30 R + 0.59 G + 0.11 B. */
export const lum = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

function clipColor(c: RGB): RGB {
  const l = lum(c);
  const n = min3(c);
  const x = max3(c);
  let out: RGB = [...c];
  if (n < 0) {
    const d = l - n;
    out = out.map((v) => (l > 0 && d > 0 ? l + ((v - l) * l) / d : l)) as RGB;
  }
  if (x > 1) {
    const d = x - l;
    out = out.map((v) => (l < 1 && d > 0 ? l + ((v - l) * (1 - l)) / d : l)) as RGB;
  }
  return out;
}

/** SetLum + ClipColor: `c` with luminosity `l` (the Luminosity/Color blend modes). */
export function setLum(c: RGB, l: number): RGB {
  const d = l - lum(c);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
}

// ---- tone curves ------------------------------------------------------------------------------

export interface LevelsChannel {
  /** 0–1 */
  inBlack: number;
  inWhite: number;
  outBlack: number;
  outWhite: number;
  gamma: number;
}

const LEVELS_TOE_POWER = 2.2;

/** Levels' midtone gamma: u^(1/g), with Photoshop's shadow toe above gamma 1 (fitted). */
export function levelsGamma(u: number, g: number): number {
  const c = 1 / g;
  if (g <= 1) return u ** c;
  const a = 2 ** g;
  const q = LEVELS_TOE_POWER;
  const u1 = ((1 - c / q) / (a * (1 - 1 / q))) ** (1 / (1 - c));
  if (u >= u1 || u1 <= 0) return u ** c;
  const b = (a * u1 - u1 ** c) / u1 ** q;
  if (!Number.isFinite(b)) return u ** c;
  return a * u - b * u ** q;
}

/** Levels on whole 8-bit levels (stretch, gamma and output each rounded half up). */
export function levels8(ch: LevelsChannel, v: number): number {
  const q = 255;
  const whole = (x: number) => Math.floor(x * q + 0.5) / q;
  const range = Math.max(1e-6, ch.inWhite - ch.inBlack);
  const vv = Math.round(v * q) / q;
  const u = Math.floor(clamp01((vv - ch.inBlack) / range) * q + 0.5 + 1e-3) / q;
  const t = whole(levelsGamma(u, Math.max(0.01, ch.gamma)));
  return whole(ch.outBlack + t * (ch.outWhite - ch.outBlack));
}

/** Levels in a 32-bit document: plain power gamma, no whole-level rounding. */
export function levelsFloat(ch: LevelsChannel, v: number): number {
  const t = clamp01((v - ch.inBlack) / Math.max(1e-6, ch.inWhite - ch.inBlack));
  const g = ch.gamma === 1 ? t : t ** (1 / Math.max(0.01, ch.gamma));
  return clamp01(ch.outBlack + g * (ch.outWhite - ch.outBlack));
}

/** Photoshop curve: natural cubic spline through the points (0–1), constant outside, clamped. */
export function curveAt(points: { input: number; output: number }[], xv: number): number {
  const pts = [...points].sort((a, b) => a.input - b.input).filter((p, i, a) => i === 0 || Math.abs(p.input - a[i - 1]!.input) > 1e-6);
  if (pts.length < 2) return xv;
  const n = pts.length;
  const x = pts.map((p) => p.input);
  const y = pts.map((p) => p.output);
  const m2 = new Array<number>(n).fill(0);
  if (n > 2) {
    const c = new Array<number>(n).fill(0);
    const d = new Array<number>(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      const h0 = x[i]! - x[i - 1]!;
      const h1 = x[i + 1]! - x[i]!;
      const a = h0 / 6;
      const b = (h0 + h1) / 3;
      const cc = h1 / 6;
      const r = (y[i + 1]! - y[i]!) / h1 - (y[i]! - y[i - 1]!) / h0;
      const denom = b - a * c[i - 1]!;
      c[i] = cc / denom;
      d[i] = (r - a * d[i - 1]!) / denom;
    }
    for (let i = n - 2; i >= 1; i--) m2[i] = d[i]! - c[i]! * m2[i + 1]!;
  }
  if (xv <= x[0]!) return clamp01(y[0]!);
  if (xv >= x[n - 1]!) return clamp01(y[n - 1]!);
  let i = 0;
  while (i < n - 2 && xv > x[i + 1]!) i++;
  const h = x[i + 1]! - x[i]!;
  const a = (x[i + 1]! - xv) / h;
  const b = (xv - x[i]!) / h;
  return clamp01(a * y[i]! + b * y[i + 1]! + (((a ** 3 - a) * m2[i]! + (b ** 3 - b) * m2[i + 1]!) * h * h) / 6);
}

/**
 * Exposure in linear light through the document's tone curve: 2.2 for RGB (fitted on the corpus),
 * 1.732 for grayscale, 1 for 32-bit (already linear).
 */
export function exposure(v: number, ev: number, offset: number, gamma: number, transfer = 2.2): number {
  const g = Math.max(0.01, gamma);
  const lin = Math.max(0, v ** transfer * 2 ** ev + offset);
  return clamp01((g === 1 ? lin : lin ** (1 / g)) ** (1 / transfer));
}

/** Posterize: n equal input bins over 0–255, output floor(k·255/(n−1)) (exact on the corpus). */
export function posterize(v: number, levels: number): number {
  const n = Math.min(255, Math.max(2, Math.round(levels)));
  const x = Math.round(clamp01(v) * 255);
  const bin = Math.min(n - 1, Math.floor((x * n) / 256));
  return Math.floor((bin * 255) / (n - 1)) / 255;
}

/** Threshold (8-bit): white when 30R+59G+11B over whole levels exceeds 100·level − 50. */
export function thresholdWhite(c: RGB, level: number): boolean {
  const [r, g, b] = c.map((v) => Math.round(clamp01(v) * 255));
  return 30 * r! + 59 * g! + 11 * b! > 100 * Math.round(level) - 50;
}

/** Legacy Brightness/Contrast: contrast around 128 (127 in 32-bit), brightness before raised / after lowered contrast. */
export function legacyBrightnessContrast(v: number, brightness: number, contrast: number, pivotLevel = 128): number {
  const pivot = pivotLevel / 255;
  const b = brightness / 255;
  const c = Math.min(99, Math.max(-100, contrast));
  const k = c >= 0 ? 1 / (1 - c / 100) : 1 + c / 100;
  const [pre, post] = c >= 0 ? [b, 0] : [0, b];
  return clamp01((v + pre - pivot) * k + pivot + post);
}

// Modern Brightness/Contrast ------------------------------------------------------------------------

const BRIGHTNESS_KNEE = 126 / 255;
const BRIGHTNESS_EASE_FROM = 109.5;

function brightness150(x0: number): number {
  const S = 2.585;
  const C = 0.131;
  const D = 0.4 / 255;
  const X1 = 52 / 255;
  const X2 = 168 / 255;
  const tail = (x: number) => 1 - D * (Math.exp((1 - x) / C) - 1);
  const x = clamp01(x0);
  if (x <= X1) return S * x;
  if (x >= X2) return Math.min(1, tail(x));
  const y1 = S * X1;
  const y2 = tail(X2);
  const m2 = (D / C) * Math.exp((1 - X2) / C);
  const h = X2 - X1;
  const t = (x - X1) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * h * S + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * h * m2;
}

function raisedBrightness(b: number): (x: number) => number {
  const s = 1.375 ** (b / 50);
  const e = 1 / (1 + 0.084 * b);
  const x0 = Math.min(1, BRIGHTNESS_KNEE / s);
  const secant = (1 - BRIGHTNESS_KNEE) / Math.max(1e-6, 1 - x0);
  const alpha = s / secant;
  const beta = e / secant;
  const hermite = alpha * alpha + beta * beta <= 9;
  const toward150 = clamp01((b - BRIGHTNESS_EASE_FROM) / (150 - BRIGHTNESS_EASE_FROM));
  const roll = (x: number) => {
    const y0 = BRIGHTNESS_KNEE;
    if (x <= x0) return Math.min(y0, s * x);
    const h = Math.max(1e-6, 1 - x0);
    const t = clamp01((x - x0) / h);
    const y = hermite
      ? (2 * t ** 3 - 3 * t ** 2 + 1) * y0 + (t ** 3 - 2 * t ** 2 + t) * h * s + (-2 * t ** 3 + 3 * t ** 2) + (t ** 3 - t ** 2) * h * e
      : 1 - (1 - y0) * (1 - t) ** alpha;
    return clamp01(y);
  };
  return (x) => {
    const y = roll(x);
    if (toward150 <= 0) return y;
    const target = brightness150(x);
    const held = Math.min(y, target);
    return clamp01(held + toward150 * (target - held));
  };
}

/** Modern (CS3+) Brightness: a smooth curve pinning black and white; lowered = inverse of raised. */
export function modernBrightness(v: number, brightness: number): number {
  if (!brightness) return v;
  const up = raisedBrightness(Math.abs(brightness));
  const x = clamp01(v);
  if (brightness > 0) return up(x);
  if (x <= 0 || x >= 1) return x;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (up(mid) < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Modern Contrast: a symmetric cubic-Hermite S-curve around 0.5 (≤ 0.5/255 from Photoshop). */
export function modernContrast(v: number, contrast: number): number {
  if (!contrast) return v;
  const k = contrast / 128;
  const end = 1 - k;
  const mid = 1 + k;
  const half = (t: number) => end * 0.5 * (t ** 3 - 2 * t * t + t) + (-2 * t ** 3 + 3 * t * t) * 0.5 + mid * 0.5 * (t ** 3 - t * t);
  const x = clamp01(v);
  return x <= 0.5 ? half(x / 0.5) : 1 - half((1 - x) / 0.5);
}

// ---- colour --------------------------------------------------------------------------------------

/** Color Balance: one Levels per channel (black point, white point, gamma), within 0.8/255. */
export function colorBalanceCurve(tones: [RGB, RGB, RGB], preserveLuminosity: boolean, ch: 0 | 1 | 2): (v: number) => number {
  const [shadows, midtones, highlights] = tones.map((t) => t.map((s) => (Number.isFinite(s) ? Math.min(100, Math.max(-100, s)) : 0)) as RGB);
  const own = (t: RGB) => t[ch];
  const [black, white, m] = preserveLuminosity
    ? [max3(shadows!) - own(shadows!), own(highlights!) - min3(highlights!), own(midtones!) - (max3(midtones!) + min3(midtones!)) / 2]
    : [Math.max(0, -own(shadows!)), Math.max(0, own(highlights!)), own(midtones!) + (own(shadows!) + own(highlights!)) / 2];
  const gamma = 2 ** (m / 100);
  const e = 1 / Math.max(0.01, gamma);
  let knee: { u0: number; s0: number; p: number; d: number } | undefined;
  if (gamma > 1) {
    const s0 = 2 ** gamma;
    const u0 = Math.min(1, 2 * s0 ** (1 / (e - 1)));
    if (!Number.isNaN(u0) && u0 > 0) knee = { u0, s0, p: u0 ** e, d: e * u0 ** (e - 1) };
  }
  const b = black / 255;
  const w = 1 - white / 255;
  return (v0) => {
    const v = Number.isFinite(v0) ? clamp01(v0) : 0;
    if (v >= w) return 1;
    if (v <= b) return 0;
    const u = (v - b) / (w - b);
    if (knee && u < knee.u0) {
      const t = u / knee.u0;
      const t2 = t * t;
      const t3 = t2 * t;
      return clamp01((t3 - 2 * t2 + t) * knee.u0 * knee.s0 + (3 * t2 - 2 * t3) * knee.p + (t3 - t2) * knee.u0 * knee.d);
    }
    return u ** e;
  };
}

/** Selective Color range weights: reds, yellows, greens, cyans, blues, magentas, whites, neutrals, blacks. */
export function selectiveColorWeights(c: RGB): number[] {
  const mx = max3(c);
  const mn = min3(c);
  const mid = c[0] + c[1] + c[2] - mx - mn;
  const top = (i: number) => (c[i]! >= mx ? mx - mid : 0);
  const bottom = (i: number) => (c[i]! <= mn ? mid - mn : 0);
  return [top(0), bottom(2), top(1), bottom(0), top(2), bottom(1), Math.max(0, (mn - 0.5) * 2), clamp01(1 - Math.abs(mx - 0.5) - Math.abs(mn - 0.5)), Math.max(0, (0.5 - mx) * 2)];
}

/** Selective Color: inks (1 − R, G, B) shifted by each range's C, M, Y (+K), weighted by membership. */
export function selectiveColor(c: RGB, relative: boolean, adj: [number, number, number, number][]): RGB {
  const w = selectiveColorWeights(c);
  const delta = [0, 0, 0];
  w.forEach((wr, r) => {
    if (wr <= 0) return;
    const a = adj[r]!.map((v) => v / 100);
    for (let i = 0; i < 3; i++) {
      const ink = 1 - c[i]!;
      let d = a[i]! + a[3]!;
      d = relative ? d * ink : d > 0 ? d * Math.min(1, 2 * (1 - ink)) : d * Math.min(1, 2 * ink);
      delta[i]! += d * wr;
    }
  });
  return [0, 1, 2].map((i) => clamp01(c[i]! - delta[i]!)) as RGB;
}

/** Photo Filter's linear-light matrix: D50 XYZ multiplied by the filter colour's, mixed by density. */
export function photoFilterMatrix(color: RGB, density: number, normalizeY = false): [RGB, RGB, RGB] {
  const d = clamp01(Number.isFinite(density) ? density : 0);
  const xyz = mat3Mul(SRGB_TO_XYZ_D50, color.map((v) => srgbToLinear(clamp01(v))) as RGB);
  let s = [0, 1, 2].map((i) => 1 - d + (d * xyz[i]!) / D50[i]!);
  if (normalizeY && s[1]! > 1e-6) s = s.map((v) => v / s[1]!);
  const out: [RGB, RGB, RGB] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r]![c]! += XYZ_D50_TO_SRGB[r]![k]! * s[k]! * SRGB_TO_XYZ_D50[k]![c]!;
  return out;
}

export function photoFilter(c: RGB, color: RGB, density: number, preserveLuminosity: boolean): RGB {
  const m = photoFilterMatrix(color, density);
  let f = mat3Mul(m, c.map(srgbToLinear) as RGB).map((v) => linearToSrgb(Math.max(0, v))) as RGB;
  if (preserveLuminosity) f = setLum(f, lum(c));
  return f.map(clamp01) as RGB;
}

/** Black & White grey: min + (mid−min)·secondary + (max−mid)·primary (weights in percent). */
export function blackWhiteGray(c: RGB, weights: number[]): number {
  const [r, g, b] = c;
  const mx = max3(c);
  const mn = min3(c);
  const mid = r + g + b - mx - mn;
  const primary = r >= g && r >= b ? 0 : g >= b ? 2 : 4;
  const secondary = b <= r && b <= g ? 1 : r <= g ? 3 : 5;
  return mn + ((mid - mn) * weights[secondary]!) / 100 + ((mx - mid) * weights[primary]!) / 100;
}

export function rgbToHsl(c: RGB): [number, number, number] {
  const mx = max3(c);
  const mn = min3(c);
  const l = (mx + mn) / 2;
  if (Math.abs(mx - mn) < 1e-7) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === c[0] ? (((c[1] - c[2]) / d) % 6 + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hueRgb(h: number, p: number, q: number): RGB {
  const f = (t0: number) => {
    const t = ((t0 % 1) + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 0.5) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

export function hslToRgb(h: number, s: number, l: number): RGB {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  return hueRgb(h, 2 * l - q, q);
}

/** A Hue/Saturation colour range's weight at hue `deg` (bounds: fade-in start, full, full end, fade-out end). */
export function hueRangeWeight(bounds: [number, number, number, number], deg: number): number {
  const [a] = bounds;
  const rel = (x: number) => (((x - a) % 360) + 360) % 360;
  const b = rel(bounds[1]);
  const c = Math.max(b, rel(bounds[2]));
  const d = Math.max(c, rel(bounds[3]));
  const h = rel(deg);
  if (h <= b) return b <= 0 ? 1 : h / b;
  if (h <= c) return 1;
  if (h <= d) return d <= c ? 1 : (d - h) / (d - c);
  return 0;
}

export interface HueRange {
  hue: number;
  saturation: number;
  lightness: number;
  bounds: [number, number, number, number];
}

/**
 * Hue/Saturation (8-bit). Lightness first, then the hue rotation and saturation scale (raising
 * divides by 1 − s, lowering multiplies by 1 + s); colour ranges follow the pixel's original hue,
 * and a range's lightness moves channels toward the brightest (raised) or darkest (lowered) one.
 */
export function hueSaturation(c: RGB, master: { hue: number; saturation: number; lightness: number }, colorize: boolean, ranges: HueRange[] = []): RGB {
  let dh = 0;
  let ds = 0;
  let dl = 0;
  if (!colorize && ranges.length) {
    const h0 = rgbToHsl(c)[0] * 360;
    for (const r of ranges) {
      if (!r.hue && !r.saturation && !r.lightness) continue;
      const w = hueRangeWeight(r.bounds, h0);
      dh += w * r.hue;
      ds += (w * r.saturation) / 100;
      dl += (w * r.lightness) / 100;
    }
  }
  const s = Math.min(1, Math.max(-1, master.saturation / 100 + ds));
  const l = Math.min(1, Math.max(-1, master.lightness / 100));
  const hue = master.hue + dh;
  const lighten = (v: number) => (l > 0 ? v + (1 - v) * l : v * (1 + l));
  let out: RGB;
  if (colorize) {
    const ll = rgbToHsl(c)[2];
    out = hslToRgb((((hue % 360) + 360) % 360) / 360, Math.min(1, Math.abs(s)), lighten(ll));
  } else {
    const lc = c.map(lighten) as RGB;
    const [hh0, ss0, ll] = rgbToHsl(lc);
    const hh = (((hh0 + hue / 360) % 1) + 1) % 1;
    const ss = clamp01(s > 0 ? ss0 / Math.max(1 / 512, 1 - s) : ss0 * (1 + s));
    out = hslToRgb(hh, ss, ll);
  }
  if (dl) {
    const lr = Math.min(1, Math.max(-1, dl));
    const target = lr > 0 ? max3(out) : min3(out);
    out = out.map((v) => v + (target - v) * Math.abs(lr)) as RGB;
  }
  return out;
}

/** Vibrance › Saturation grey (linear light): 0.288 R + 0.712 G (blue has no weight). */
export const VIBRANCE_GREY = [0.288, 0.712] as const;
const VIBRANCE_BOOST = [0.5001, 0.0887, 0.4374, 0.7573, -0.8113, 0.5154, 2.8026];

function vibranceSkin(h: number): number {
  if (h <= 30) return 1;
  if (h < 45) return (45 - h) / 15;
  if (h < 300) return 0;
  return (h - 300) / 60;
}

function vibranceLin(c: RGB, v: number): RGB {
  const mx = max3(c);
  const mn = min3(c);
  if (mx <= 0 || mx - mn <= 1e-9) return c;
  const t = 1 - mn / mx;
  const shape = t * (1 - t) * (2 - t + t * t) * mx * Math.max(0, 1 - mx);
  let t2: number;
  let v2: number;
  if (v < 0) {
    const a = -v;
    t2 = t * (1 - a / 4) * (1 - a + (a * t * (1 + t)) / 2);
    v2 = mx - a * shape;
  } else {
    const [c0, c1, p, q, r0, ra, rt] = VIBRANCE_BOOST as [number, number, number, number, number, number, number];
    const d = mx - mn;
    let h = mx === c[0] ? ((((c[1] - c[2]) / d) % 6) + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    h *= 60;
    const w = vibranceSkin(h);
    const a = v * (1 - w) + 0.64 * v ** 1.6 * w;
    const boost = (c0 * a + c1 * a * a) * t ** p * (1 - t) ** q * Math.exp((r0 + ra * a + rt * (1 - t)) * Math.max(0, 1 - mx));
    t2 = Math.min(1, t * (1 + boost));
    v2 = mx + (v / 4) * shape;
  }
  const m2 = v2 * (1 - t2);
  const k = (v2 - m2) / (mx - mn);
  return c.map((x) => m2 + (x - mn) * k) as RGB;
}

/** Vibrance then Saturation, in linear light (Photoshop 25.4 measurements; vibrance boost fitted). */
export function vibrance(c: RGB, vib: number, sat: number): RGB {
  let l = c.map(srgbToLinear) as RGB;
  if (vib) l = vibranceLin(l, vib / 100);
  if (sat) {
    const g = VIBRANCE_GREY[0] * l[0] + VIBRANCE_GREY[1] * l[1];
    l = l.map((x) => clamp01(g + (1 + sat / 100) * (x - g))) as RGB;
  }
  return l.map((x) => clamp01(linearToSrgb(clamp01(x)))) as RGB;
}

/** Samples a 3D LUT (n³ RGB triplets, red fastest), trilinear. */
export function lut3dSample(lut: ArrayLike<number>, n: number, c: RGB): RGB {
  if (n < 2 || lut.length < n * n * n * 3) return c;
  const m = n - 1;
  const pos = c.map((v) => clamp01(v) * m);
  const i0 = pos.map((p) => Math.min(n - 2, Math.floor(p)));
  const f = pos.map((p, k) => p - i0[k]!);
  const at = (dr: number, dg: number, db: number): RGB => {
    const idx = (((i0[2]! + db) * n + i0[1]! + dg) * n + i0[0]! + dr) * 3;
    return [lut[idx]!, lut[idx + 1]!, lut[idx + 2]!];
  };
  const lerp = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const c00 = lerp(at(0, 0, 0), at(1, 0, 0), f[0]!);
  const c10 = lerp(at(0, 1, 0), at(1, 1, 0), f[0]!);
  const c01 = lerp(at(0, 0, 1), at(1, 0, 1), f[0]!);
  const c11 = lerp(at(0, 1, 1), at(1, 1, 1), f[0]!);
  return lerp(lerp(c00, c10, f[1]!), lerp(c01, c11, f[1]!), f[2]!);
}

/** Parses a .cube 3D LUT (LUT_3D_SIZE, optional DOMAIN_MIN/MAX). */
export function parseCube(text: string): { size: number; table: Float32Array } | undefined {
  let size = 0;
  const values: number[] = [];
  let lo: RGB = [0, 0, 0];
  let hi: RGB = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (parts[0] === 'DOMAIN_MIN') lo = parts.slice(1, 4).map(Number) as RGB;
    else if (parts[0] === 'DOMAIN_MAX') hi = parts.slice(1, 4).map(Number) as RGB;
    else if (/^[-+\d.]/.test(parts[0]!) && parts.length >= 3) values.push(...parts.slice(0, 3).map(Number));
  }
  if (size < 2 || values.length < size ** 3 * 3) return undefined;
  const table = new Float32Array(size ** 3 * 3);
  for (let i = 0; i < table.length; i++) table[i] = (values[i]! - lo[i % 3]!) / (hi[i % 3]! - lo[i % 3]! || 1);
  return { size, table };
}

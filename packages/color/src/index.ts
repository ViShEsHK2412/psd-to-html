/**
 * Color for the editor: parse any CSS Color 4 value, convert between spaces, map out-of-gamut
 * colors the way CSS Color 4 specifies (OKLCH chroma reduction), and format in every CSS notation.
 *
 * The picker works in OKLCH (perceptually even, like DialKit's control); the model keeps an
 * sRGB fallback plus the exact CSS value when it isn't plain sRGB (`Color.css`).
 *
 * Built on culori (MIT) via its tree-shakeable `culori/fn` entry.
 */
import {
  clampChroma,
  converter,
  formatCss,
  formatHex,
  formatHex8,
  modeHsl,
  modeHsv,
  modeHwb,
  modeLab,
  modeLch,
  modeLrgb,
  modeOklab,
  modeOklch,
  modeP3,
  modeRec2020,
  modeRgb,
  modeXyz50,
  modeXyz65,
  parse,
  toGamut,
  useMode,
  type Color as CuloriColor,
  type Oklch,
} from 'culori/fn';
import type { Color } from '@psdc/model';

useMode(modeRgb);
useMode(modeLrgb);
useMode(modeHsl);
useMode(modeHsv);
useMode(modeHwb);
useMode(modeLab);
useMode(modeLch);
useMode(modeOklab);
useMode(modeOklch);
useMode(modeP3);
useMode(modeRec2020);
useMode(modeXyz50);
useMode(modeXyz65);

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'hwb' | 'lab' | 'lch' | 'oklab' | 'oklch' | 'p3';
export const COLOR_FORMATS: { value: ColorFormat; label: string }[] = [
  { value: 'hex', label: 'Hex' },
  { value: 'rgb', label: 'RGB' },
  { value: 'hsl', label: 'HSL' },
  { value: 'hwb', label: 'HWB' },
  { value: 'oklch', label: 'OKLCH' },
  { value: 'oklab', label: 'OKLab' },
  { value: 'lch', label: 'LCH' },
  { value: 'lab', label: 'Lab' },
  { value: 'p3', label: 'Display P3' },
];

/** OKLCH with alpha: l 0–1, c ≥ 0, h degrees, a 0–1. */
export interface Lch {
  l: number;
  c: number;
  h: number;
  a: number;
}

const toOklch = converter('oklch');
const toRgb = converter('rgb');
const toP3 = converter('p3');
const toHsl = converter('hsl');
const toHsv = converter('hsv');
const toHwb = converter('hwb');
const toLab = converter('lab');
const toLch = converter('lch');
const toOklab = converter('oklab');
const mapToSrgb = toGamut('rgb', 'oklch');
const mapToP3 = toGamut('p3', 'oklch');

const fromLch = (c: Lch): Oklch => ({ mode: 'oklch', l: c.l, c: c.c, h: c.h, alpha: c.a });
const asLch = (c: CuloriColor): Lch => {
  const o = toOklch(c);
  return { l: clamp01(o.l), c: Math.max(0, o.c ?? 0), h: o.h ?? 0, a: o.alpha ?? 1 };
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Which notation a CSS value is written in (so edits keep the user's format). */
export function formatOf(value: string): ColorFormat {
  const v = value.trim().toLowerCase();
  if (v.startsWith('#')) return 'hex';
  const fn = /^([a-z-]+)\(/.exec(v)?.[1];
  if (fn === 'rgb' || fn === 'rgba') return 'rgb';
  if (fn === 'hsl' || fn === 'hsla') return 'hsl';
  if (fn === 'hwb' || fn === 'lab' || fn === 'lch' || fn === 'oklab' || fn === 'oklch') return fn;
  if (fn === 'color') return v.includes('display-p3') ? 'p3' : 'rgb';
  return 'hex'; // named colors
}

/** Parses any CSS color (named, hex, rgb, hsl, hwb, lab, lch, oklab, oklch, color()). */
export function parseCss(value: string): Lch | undefined {
  const c = parse(value.trim());
  if (!c) return undefined;
  // rgb()/rgba() channels clamp at parse time (CSS Color 4 §5.1); color(srgb …) does not.
  if (c.mode === 'rgb' && /^\s*rgba?\(/i.test(value)) {
    const k = (v: number) => Math.min(1, Math.max(0, v));
    return asLch({ ...c, r: k(c.r), g: k(c.g), b: k(c.b) });
  }
  return asLch(c);
}

const EPS = 1e-4; // round-off from conversions must not flip a color out of gamut
export function isInGamut(c: Lch, gamut: 'srgb' | 'p3' = 'srgb'): boolean {
  const m = gamut === 'p3' ? toP3(fromLch(c)) : toRgb(fromLch(c));
  return [m.r, m.g, m.b].every((v) => v >= -EPS && v <= 1 + EPS);
}

/** CSS Color 4 gamut mapping (reduce OKLCH chroma until in gamut, with a JND tolerance). */
export function fitGamut(c: Lch, gamut: 'srgb' | 'p3' = 'srgb'): Lch {
  if (isInGamut(c, gamut)) return c;
  const mapped = gamut === 'p3' ? mapToP3(fromLch(c)) : mapToSrgb(fromLch(c));
  const out = asLch(mapped);
  // Keep the hue the user chose only where it is meaningless (achromatic results).
  return { ...out, h: out.c < 1e-4 ? c.h : out.h, a: c.a };
}

/** Largest chroma available at a lightness and hue (the right edge of the picker plane). */
export function maxChroma(l: number, h: number, gamut: 'srgb' | 'p3' = 'srgb'): number {
  if (l <= 0 || l >= 1) return 0;
  return clampChroma({ mode: 'oklch', l, c: 0.5, h }, 'oklch', gamut === 'p3' ? 'p3' : 'rgb').c;
}

const r = (v: number, digits: number) => {
  const p = 10 ** digits;
  return Math.round((v ?? 0) * p) / p;
};
const pct = (v: number, digits = 1) => `${r(v * 100, digits)}%`;
const alphaPart = (a: number) => (a < 1 ? ` / ${r(a, 3)}` : '');

/** Formats in a CSS notation. sRGB-bounded notations are gamut-mapped first. */
export function formatColor(c: Lch, format: ColorFormat): string {
  const col = fromLch(c);
  switch (format) {
    case 'hex': {
      const m = mapToSrgb(col);
      return c.a < 1 ? formatHex8(m) : formatHex(m);
    }
    case 'rgb': {
      const m = toRgb(mapToSrgb(col));
      return `rgb(${Math.round(clamp01(m.r) * 255)} ${Math.round(clamp01(m.g) * 255)} ${Math.round(clamp01(m.b) * 255)}${alphaPart(c.a)})`;
    }
    case 'hsl': {
      const m = toHsl(mapToSrgb(col));
      return `hsl(${r(m.h ?? 0, 1)} ${pct(m.s)} ${pct(m.l)}${alphaPart(c.a)})`;
    }
    case 'hwb': {
      const m = toHwb(mapToSrgb(col));
      return `hwb(${r(m.h ?? 0, 1)} ${pct(m.w)} ${pct(m.b)}${alphaPart(c.a)})`;
    }
    case 'lab': {
      const m = toLab(col);
      return `lab(${r(m.l, 2)}% ${r(m.a, 2)} ${r(m.b, 2)}${alphaPart(c.a)})`;
    }
    case 'lch': {
      const m = toLch(col);
      return `lch(${r(m.l, 2)}% ${r(m.c, 2)} ${r(m.h ?? 0, 1)}${alphaPart(c.a)})`;
    }
    case 'oklab': {
      const m = toOklab(col);
      return `oklab(${r(m.l, 4)} ${r(m.a, 4)} ${r(m.b, 4)}${alphaPart(c.a)})`;
    }
    case 'oklch':
      return `oklch(${r(c.l, 4)} ${r(c.c, 4)} ${r(c.h, 2)}${alphaPart(c.a)})`;
    case 'p3': {
      const m = toP3(mapToP3(col));
      return `color(display-p3 ${r(clamp01(m.r), 4)} ${r(clamp01(m.g), 4)} ${r(clamp01(m.b), 4)}${alphaPart(c.a)})`;
    }
  }
}

/** HSB (HSV) channels for the picker's readout (not a CSS notation). */
export function toHsb(c: Lch): { h: number; s: number; b: number } {
  const m = toHsv(mapToSrgb(fromLch(c)));
  return { h: m.h ?? 0, s: m.s, b: m.v };
}

// ---------------------------------------------------------------------------
// Model bridge

/** Model color → OKLCH (exact CSS value when present, else the sRGB channels). */
export function fromModel(color: Color): Lch {
  if (color.css) {
    const p = parseCss(color.css);
    if (p) return p;
  }
  return asLch({ mode: 'rgb', r: color.r / 255, g: color.g / 255, b: color.b / 255, alpha: color.a });
}

/**
 * OKLCH → model color in a format: sRGB channels (gamut-mapped) for compatibility, plus the exact
 * CSS value whenever the notation isn't plain hex/rgb or the color lies outside sRGB.
 */
export function toModel(c: Lch, format: ColorFormat): Color {
  const m = toRgb(mapToSrgb(fromLch(c)));
  const out: Color = { r: Math.round(clamp01(m.r) * 255), g: Math.round(clamp01(m.g) * 255), b: Math.round(clamp01(m.b) * 255), a: r(c.a, 4) };
  if ((format !== 'hex' && format !== 'rgb') || !isInGamut(c)) out.css = formatColor(c, format);
  return out;
}

/** The CSS a model color should be written as. */
export function modelToCss(color: Color): string {
  return color.css ?? (color.a < 1 ? `rgb(${color.r} ${color.g} ${color.b} / ${r(color.a, 3)})` : formatHex({ mode: 'rgb', r: color.r / 255, g: color.g / 255, b: color.b / 255 }));
}

export { formatCss };

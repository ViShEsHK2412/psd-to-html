/**
 * Photoshop value → CSS value conversions. Every function here is pure and unit-tested;
 * the formulas marked CALIBRATE are first approximations to be tuned against
 * Photoshop-rendered fixtures by the fidelity harness.
 */
import { colorToCss, round, type BlendMode, type Color, type GradientPaint, type Paint, type ShadowEffect } from '@psdc/model';

export const CSS_BLEND_MODES = new Set<BlendMode>([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter',
]);

/** Closest CSS blend mode for Photoshop-only modes (used when we must approximate). */
export const BLEND_FALLBACK: Partial<Record<BlendMode, BlendMode>> = {
  dissolve: 'normal',
  'linear-burn': 'multiply',
  'darker-color': 'darken',
  'lighter-color': 'lighten',
  'vivid-light': 'overlay',
  'linear-light': 'overlay',
  'pin-light': 'hard-light',
  'hard-mix': 'hard-light',
  subtract: 'difference',
  divide: 'color-dodge',
  'pass-through': 'normal',
};

export function cssBlendMode(mode: BlendMode): { value: BlendMode; exact: boolean } {
  if (CSS_BLEND_MODES.has(mode)) return { value: mode, exact: true };
  return { value: BLEND_FALLBACK[mode] ?? 'normal', exact: mode === 'pass-through' };
}

const px = (v: number) => `${round(v, 2)}px`;
const pct = (v: number) => `${round(v * 100, 2)}%`;

export function cssColor(c: Color, alpha = 1): string {
  return colorToCss(c, alpha);
}

/** Applies the Photoshop "scale" of a gradient (compresses stops around the center). */
function scaledOffset(offset: number, scale: number): number {
  return scale === 1 ? offset : 0.5 + (offset - 0.5) * scale;
}

function stopList(g: GradientPaint, alpha: number, mirror = false): string {
  let stops = g.stops.map((s) => ({ ...s, offset: scaledOffset(s.offset, g.scale) }));
  if (mirror) {
    // reflected gradient: stops go 1→0 on the first half, 0→1 on the second
    const first = [...stops].reverse().map((s) => ({ ...s, offset: (1 - s.offset) / 2, midpoint: undefined }));
    const second = stops.map((s) => ({ ...s, offset: 0.5 + s.offset / 2 }));
    stops = [...first, ...second];
  }
  const parts: string[] = [];
  stops.forEach((s, i) => {
    parts.push(`${cssColor(s.color, alpha)} ${pct(s.offset)}`);
    const next = stops[i + 1];
    if (next && s.midpoint !== undefined) parts.push(pct(s.offset + (next.offset - s.offset) * s.midpoint));
  });
  return parts.join(', ');
}

export interface CssGradient {
  value: string;
  exact: boolean;
}

/** Converts a model gradient to a CSS <image>. */
export function cssGradient(g: GradientPaint, alpha = 1): CssGradient {
  const exact = !g.approximated;
  switch (g.kind) {
    case 'linear':
      return { value: `linear-gradient(${round(g.angle, 2)}deg, ${stopList(g, alpha)})`, exact };
    case 'reflected':
      return { value: `linear-gradient(${round(g.angle, 2)}deg, ${stopList(g, alpha, true)})`, exact };
    case 'radial':
      // CALIBRATE: Photoshop's radial radius at 100% scale vs. CSS sizing keywords.
      return { value: `radial-gradient(circle farthest-side at 50% 50%, ${stopList(g, alpha)})`, exact: false };
    case 'angle':
      // Photoshop angle gradients start at the gradient angle and sweep counter-clockwise.
      return { value: `conic-gradient(from ${round(g.angle, 2)}deg at 50% 50%, ${stopList({ ...g, stops: [...g.stops].reverse().map((s) => ({ ...s, offset: 1 - s.offset })) }, alpha)})`, exact: false };
    case 'diamond':
      return { value: `radial-gradient(closest-side at 50% 50%, ${stopList(g, alpha)})`, exact: false };
  }
}

/** CSS background layer for a paint, or undefined if the paint has no CSS equivalent. */
export function cssPaint(p: Paint, alpha = 1): { image?: string; color?: string; exact: boolean } | undefined {
  if (p.type === 'solid') return { color: cssColor(p.color, alpha), exact: true };
  if (p.type === 'gradient') {
    const g = cssGradient(p, alpha);
    return { image: g.value, exact: g.exact };
  }
  return undefined;
}

export interface ShadowGeometry {
  x: number;
  y: number;
  blur: number;
  spread: number;
}

/**
 * Photoshop shadow → CSS shadow geometry.
 * Offset: Photoshop's angle is where the light comes from (CCW from 3 o'clock); the shadow is cast
 * the opposite way, so x = -cos(a)·d, y = sin(a)·d (screen y points down). Matches Adobe's sontocss.
 * Size/spread: spread% turns part of the size into a hard edge. CALIBRATE: blur ≈ size − spreadPx.
 */
/**
 * Photoshop blurs soft effects with two box passes of width `size` (a tent, variance size²/6);
 * CSS blurs with a Gaussian of σ = blur/2. Matching the variance: blur = 2·size/√6 ≈ 0.816·size.
 * (From PhotoCraft, fitted on psd-tools layer_effects.psd.)
 */
export const TENT_TO_CSS_BLUR = 2 / Math.sqrt(6);

/**
 * Spread / choke of a soft effect: a dilation of whole pixels (size × spread, rounded) and a blur
 * of the rest, size × (1 − spread) (PhotoCraft spread_split; ag-psd effects 10.6 → 3.8 % off).
 */
export function softGeometry(size: number, spreadPercent: number): { blur: number; spread: number } {
  const s = Math.min(100, Math.max(0, spreadPercent)) / 100;
  return { blur: round(Math.max(0, size * (1 - s)) * TENT_TO_CSS_BLUR, 2), spread: Math.round(size * s) };
}

export function shadowGeometry(e: Pick<ShadowEffect, 'angle' | 'distance' | 'size' | 'spread'>): ShadowGeometry {
  const a = (e.angle * Math.PI) / 180;
  return {
    x: round(-Math.cos(a) * e.distance, 2),
    y: round(Math.sin(a) * e.distance, 2),
    ...softGeometry(e.size, e.spread),
  };
}

export function boxShadow(g: ShadowGeometry, color: string, inset = false): string {
  return `${inset ? 'inset ' : ''}${px(g.x)} ${px(g.y)} ${px(g.blur)} ${px(g.spread)} ${color}`;
}

export function textShadow(g: ShadowGeometry, color: string): string {
  return `${px(g.x)} ${px(g.y)} ${px(g.blur)} ${color}`;
}

export function dropShadowFilter(g: ShadowGeometry, color: string): string {
  // CALIBRATE: verify drop-shadow() blur against box-shadow blur radius in the fidelity harness.
  return `drop-shadow(${px(g.x)} ${px(g.y)} ${px(g.blur)} ${color})`;
}

export function cssPx(v: number): string {
  return px(v);
}

/** Escapes text for HTML element content. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Quotes a font family name for CSS when needed. */
export function cssFontFamily(family: string): string {
  return /^[a-z-]+$/i.test(family) && !/\s/.test(family) ? family : `"${family.replace(/"/g, '\\"')}"`;
}

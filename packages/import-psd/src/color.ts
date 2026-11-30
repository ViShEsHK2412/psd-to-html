import type { Color as PsdColor } from 'ag-psd';
import type { Color } from '@psdc/model';

const clamp255 = (v: number) => Math.min(255, Math.max(0, v));

/** Converts any ag-psd color representation to sRGB 0–255. */
export function convertColor(c: PsdColor | undefined, alpha = 1): Color {
  if (!c) return { r: 0, g: 0, b: 0, a: alpha };
  const any = c as unknown as Record<string, number>;
  if ('r' in any && 'g' in any && 'b' in any) {
    return { r: clamp255(any.r!), g: clamp255(any.g!), b: clamp255(any.b!), a: alpha * ('a' in any ? any.a! : 1) };
  }
  if ('fr' in any) {
    return { r: clamp255(any.fr! * 255), g: clamp255(any.fg! * 255), b: clamp255(any.fb! * 255), a: alpha };
  }
  if ('h' in any && 's' in any) {
    return { ...hsbToRgb(any.h!, any.s!, any.b!), a: alpha };
  }
  if ('c' in any && 'm' in any) {
    // Naive (profile-less) CMYK → RGB. ag-psd scales CMYK to 0–255.
    const k = any.k! / 255;
    return {
      r: clamp255(255 * (1 - any.c! / 255) * (1 - k)),
      g: clamp255(255 * (1 - any.m! / 255) * (1 - k)),
      b: clamp255(255 * (1 - any.y! / 255) * (1 - k)),
      a: alpha,
    };
  }
  if ('l' in any && 'a' in any) {
    return { ...labToRgb(any.l!, any.a!, any.b!), a: alpha };
  }
  if ('k' in any) {
    const v = clamp255(any.k!);
    return { r: v, g: v, b: v, a: alpha };
  }
  return { r: 0, g: 0, b: 0, a: alpha };
}

/** h: 0–1 (fraction of a turn) or degrees (>1), s/b: 0–1 */
function hsbToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const hue = (h > 1 ? h / 360 : h) * 6;
  const i = Math.floor(hue) % 6;
  const f = hue - Math.floor(hue);
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const table: [number, number, number][] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ];
  const [r, g, b] = table[i] ?? [v, v, v];
  return { r: r * 255, g: g * 255, b: b * 255 };
}

/** CIE L*a*b* (D50, Photoshop) → sRGB, approximate. */
function labToRgb(l: number, a: number, bb: number): { r: number; g: number; b: number } {
  let y = (l + 16) / 116;
  let x = a / 500 + y;
  let z = y - bb / 200;
  const f = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  x = 0.96422 * f(x);
  y = 1.0 * f(y);
  z = 0.82521 * f(z);
  // D50 → linear sRGB (Bradford-adapted)
  let r = x * 3.1338561 + y * -1.6168667 + z * -0.4906146;
  let g = x * -0.9787684 + y * 1.9161415 + z * 0.033454;
  let b = x * 0.0719453 + y * -0.2289914 + z * 1.4052427;
  const gamma = (u: number) => (u > 0.0031308 ? 1.055 * u ** (1 / 2.4) - 0.055 : 12.92 * u);
  r = gamma(r);
  g = gamma(g);
  b = gamma(b);
  return { r: clamp255(r * 255), g: clamp255(g * 255), b: clamp255(b * 255) };
}

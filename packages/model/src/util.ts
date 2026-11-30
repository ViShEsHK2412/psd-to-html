import type { Color } from './types.ts';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function rgba(r: number, g: number, b: number, a = 1): Color {
  return { r, g, b, a };
}

/** Formats a color as the shortest exact CSS form (#rrggbb or rgb(r g b / a)), or its exact CSS value. */
export function colorToCss(c: Color, alphaMultiplier = 1): string {
  // An exact CSS value (OKLCH, Display P3, Lab…) wins; alpha multipliers use relative color syntax.
  if (c.css) return alphaMultiplier === 1 ? c.css : `oklch(from ${c.css} l c h / calc(alpha * ${round(clamp(alphaMultiplier, 0, 1), 3)}))`;
  const r = Math.round(clamp(c.r, 0, 255));
  const g = Math.round(clamp(c.g, 0, 255));
  const b = Math.round(clamp(c.b, 0, 255));
  const a = round(clamp(c.a * alphaMultiplier, 0, 1), 3);
  if (a >= 1) {
    const hex = [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    if (hex[0] === hex[1] && hex[2] === hex[3] && hex[4] === hex[5]) return `#${hex[0]}${hex[2]}${hex[4]}`;
    return `#${hex}`;
  }
  return `rgb(${r} ${g} ${b} / ${a})`;
}

export function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

/** Converts a layer name to a readable, CSS-safe class name. */
export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!s) return 'layer';
  return /^[0-9]/.test(s) ? `l-${s}` : s;
}

/** Hands out unique slugs: "title", "title-2", "title-3"... */
export class SlugRegistry {
  private used = new Map<string, number>();
  take(name: string): string {
    const base = slugify(name);
    const n = (this.used.get(base) ?? 0) + 1;
    this.used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  }
}

/** Small, fast, non-cryptographic 53-bit hash (cyrb53) — used for change detection, not security. */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function hashBytes(bytes: ArrayLike<number>): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i]!;
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

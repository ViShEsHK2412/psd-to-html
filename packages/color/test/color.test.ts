import { describe, expect, it } from 'vitest';
import { colorToCss } from '@psdc/model';
import { COLOR_FORMATS, fitGamut, formatColor, formatOf, fromModel, isInGamut, maxChroma, modelToCss, parseCss, toModel, type ColorFormat } from '../src/index.ts';

describe('@psdc/color', () => {
  it('parses every CSS notation to the same color', () => {
    const red = ['#ff0000', 'red', 'rgb(255 0 0)', 'rgba(255, 0, 0, 1)', 'hsl(0 100% 50%)', 'hwb(0 0% 0%)', 'color(srgb 1 0 0)', 'oklch(0.628 0.2577 29.23)'];
    const ref = parseCss('#ff0000')!;
    for (const v of red) {
      const c = parseCss(v)!;
      expect(c, v).toBeDefined();
      expect(c.l).toBeCloseTo(ref.l, 2);
      expect(c.c).toBeCloseTo(ref.c, 2);
    }
    expect(parseCss('not a color')).toBeUndefined();
    expect(parseCss('')).toBeUndefined();
  });

  it('formats round-trip in every notation (in-gamut colors)', () => {
    const samples = ['#3d9bff', '#00000080', 'rgb(12 200 80)', 'hsl(280 60% 40% / 0.5)', 'oklch(0.5 0.1 200)'];
    for (const s of samples) {
      const c = parseCss(s)!;
      for (const { value } of COLOR_FORMATS) {
        const out = formatColor(c, value);
        const back = parseCss(out)!;
        expect(back, `${s} → ${value}: ${out}`).toBeDefined();
        expect(back.l).toBeCloseTo(c.l, 1);
        expect(back.a).toBeCloseTo(c.a, 1);
        expect(formatOf(out)).toBe(value);
      }
    }
  });

  it('known values', () => {
    expect(formatColor(parseCss('white')!, 'oklch')).toBe('oklch(1 0 0)');
    expect(formatColor(parseCss('#3d9bff')!, 'hex')).toBe('#3d9bff');
    expect(formatColor(parseCss('#3d9bff')!, 'rgb')).toBe('rgb(61 155 255)');
    expect(formatColor(parseCss('hsl(0 100% 50% / 0.25)')!, 'rgb')).toBe('rgb(255 0 0 / 0.25)');
  });

  it('maps out-of-gamut colors per CSS Color 4 (lightness and hue kept)', () => {
    const vivid = parseCss('oklch(0.7 0.4 150)')!;
    expect(isInGamut(vivid)).toBe(false);
    const m = fitGamut(vivid);
    expect(isInGamut(m)).toBe(true);
    expect(m.l).toBeCloseTo(0.7, 1);
    expect(Math.abs(m.h - 150)).toBeLessThan(5);
    expect(isInGamut(parseCss('color(display-p3 0 1 0)')!, 'p3')).toBe(true);
    expect(isInGamut(parseCss('color(display-p3 0 1 0)')!, 'srgb')).toBe(false);
    expect(formatColor(vivid, 'hex')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('maxChroma: 0 at black/white, larger in P3 than sRGB', () => {
    expect(maxChroma(0, 120)).toBe(0);
    expect(maxChroma(1, 120)).toBe(0);
    const s = maxChroma(0.7, 150, 'srgb');
    const p = maxChroma(0.7, 150, 'p3');
    expect(s).toBeGreaterThan(0.1);
    expect(p).toBeGreaterThan(s);
  });

  it('bridges to the model: plain sRGB stays r/g/b, other notations keep the exact CSS', () => {
    const blue = toModel(parseCss('#3d9bff')!, 'hex');
    expect(blue).toEqual({ r: 61, g: 155, b: 255, a: 1 });
    expect(colorToCss(blue)).toBe('#3d9bff');
    const ok = toModel(parseCss('oklch(0.7 0.15 30)')!, 'oklch');
    expect(ok.css).toBe('oklch(0.7 0.15 30)');
    expect(colorToCss(ok)).toBe('oklch(0.7 0.15 30)');
    expect(colorToCss(ok, 0.5)).toBe('oklch(from oklch(0.7 0.15 30) l c h / calc(alpha * 0.5))');
    const wide = toModel(parseCss('color(display-p3 0 1 0)')!, 'p3');
    expect(wide.css).toMatch(/^color\(display-p3/);
    expect(wide.g).toBeGreaterThan(200); // sRGB fallback
    expect(fromModel(ok).c).toBeCloseTo(0.15, 3);
    expect(modelToCss({ r: 0, g: 0, b: 0, a: 0.5 })).toBe('rgb(0 0 0 / 0.5)');
  });

  it('fuzz: 2,000 random OKLCH colors survive every format without NaN', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2000; i++) {
      const c = { l: rnd(), c: rnd() * 0.45, h: rnd() * 360, a: Math.round(rnd() * 100) / 100 };
      for (const { value } of COLOR_FORMATS) {
        const s = formatColor(c, value as ColorFormat);
        expect(s.includes('NaN'), s).toBe(false);
        expect(parseCss(s), s).toBeDefined();
      }
    }
  });
});

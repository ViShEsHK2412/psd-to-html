import { describe, expect, it } from 'vitest';
import { appendChild, createDocument, nodeDefaults, type AdjustmentNode, type GroupNode } from '@psdc/model';
import {
  brightnessContrastLut,
  curveLut,
  emitDocument,
  exposureLut,
  levelsLut,
  lowerAdjustment,
  posterizeLut,
} from '../src/index.ts';
import { hslToRgb } from '../src/adjustments.ts';

const at = (lut: number[], v: number) => Math.round(lut[v]! * 255);

describe('adjustment lookup tables', () => {
  it('levels: input/output range and midtone gamma', () => {
    const lut = levelsLut({ shadowInput: 15, highlightInput: 230, shadowOutput: 10, highlightOutput: 245, midtoneInput: 1 });
    expect(at(lut, 0)).toBe(10);
    expect(at(lut, 15)).toBe(10);
    expect(at(lut, 230)).toBe(245);
    expect(at(lut, 255)).toBe(245);
    const gamma = levelsLut({ shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 2 });
    expect(at(gamma, 128)).toBeGreaterThan(170); // gamma > 1 brightens midtones
  });

  it('curves: passes through every control point', () => {
    const pts = [{ input: 0, output: 0 }, { input: 60, output: 35 }, { input: 190, output: 225 }, { input: 255, output: 255 }];
    const lut = curveLut(pts);
    for (const p of pts) expect(Math.abs(at(lut, p.input) - p.output)).toBeLessThanOrEqual(1);
    expect(at(curveLut([{ input: 0, output: 255 }, { input: 255, output: 0 }]), 100)).toBe(155); // inverted line
  });

  it('exposure: +1 stop doubles light through a 2.2 gamma (as Photoshop in 8-bit RGB)', () => {
    const lut = exposureLut(1, 0, 1);
    expect(at(lut, 0)).toBe(0);
    expect(at(lut, 255)).toBe(255);
    expect(at(lut, 128)).toBe(175); // (128/255)^2.2 · 2 → ^(1/2.2) = 175.4
  });

  it('posterize: N output levels', () => {
    const lut = posterizeLut(4);
    expect(new Set(lut.map((v) => Math.round(v * 255)))).toEqual(new Set([0, 85, 170, 255]));
  });

  it('brightness/contrast legacy is linear', () => {
    const lut = brightnessContrastLut(20, 0, true);
    expect(at(lut, 100)).toBe(120);
  });

  it('hslToRgb', () => {
    expect(hslToRgb(0, 1, 0.5).map((v) => Math.round(v * 255))).toEqual([255, 0, 0]);
    // Photoshop colorize sample (hue 200, sat 40%) produced 86,149,183; allow ±1 for rounding of L
    hslToRgb(200 / 360, 0.4, 0.527).forEach((v, i) => expect(Math.abs(Math.round(v * 255) - [86, 149, 183][i]!)).toBeLessThanOrEqual(1));
  });
});

describe('lowerAdjustment', () => {
  it('maps invert to a CSS function and table-based adjustments to SVG filters', () => {
    expect(lowerAdjustment('invert', {}, 'f')).toEqual({ backdropFilter: 'invert(1)', exact: true, reasons: [] });
    const levels = lowerAdjustment('levels', { channels: [{ shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 }] }, 'lv')!;
    expect(levels.backdropFilter).toBe('url(#lv)');
    expect(levels.svgFilter).toContain('<filter id="lv"');
    expect(levels.svgFilter).toContain('color-interpolation-filters="sRGB"');
    expect(levels.svgFilter).toContain('<feFuncR type="table"');
  });

  it('lowers every Photoshop adjustment; color lookup needs its embedded .cube', () => {
    for (const k of ['selective color', 'photo filter', 'color balance', 'black & white', 'vibrance', 'hue/saturation']) {
      const out = lowerAdjustment(k, { reds: { c: 10, m: 0, y: 0, k: 0 } }, 'x');
      expect(out, k).toBeDefined();
    }
    expect(lowerAdjustment('color lookup', {}, 'x')).toBeUndefined();
    const cube = ['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1', ''].join('\n');
    const lut = lowerAdjustment('color lookup', { lutFormat: 'cube', lut3DFileData: new TextEncoder().encode(cube) }, 'x')!;
    expect(lut.svgFilter).toContain('feFuncR');
    expect(lut.exact).toBe(false);
  });
});

describe('adjustment layers in the emitter', () => {
  it('emits a backdrop-filter element, SVG defs, and makes isolated groups backdrop roots', () => {
    const doc = createDocument({ name: 'Adj', width: 100, height: 100 });
    const group: GroupNode = { ...nodeDefaults(), id: 'g', name: 'Group', type: 'group', parent: null, width: 100, height: 100, children: [] };
    const adj: AdjustmentNode = {
      ...nodeDefaults(), id: 'a', name: 'Curves', type: 'adjustment', parent: null, width: 100, height: 100, opacity: 0.6,
      kind: 'curves', params: { channels: [[{ input: 0, output: 255 }, { input: 255, output: 0 }]] },
    };
    appendChild(doc, doc.root, group);
    appendChild(doc, 'g', adj);
    const out = emitDocument(doc);
    expect(out.html).toContain('<svg class="psdc-filters"');
    expect(out.html).toContain('<filter id="curves-filter"');
    expect(out.css).toMatch(/\.curves \{[^}]*backdrop-filter: url\(#curves-filter\);[^}]*opacity: 0\.6;/);
    expect(out.css).toMatch(/\.group \{[^}]*isolation: isolate;[^}]*filter: opacity\(1\);/);
    expect(out.report.entries.find((e) => e.id === 'a')!.category).toBe('native');
  });
});

import { describe, expect, it } from 'vitest';
import { validateDocument, type GroupNode, type ShapeNode, type TextNode, type ImageNode } from '@psdc/model';
import { buildPoster, writeFixture } from '../../../tools/fixtures/build.ts';
import { importPsd, parsePostScriptName, psAngleToCss, bezierPathsToSvg, convertColor } from '../src/index.ts';

const doc = importPsd(writeFixture(buildPoster()), { fileName: 'poster.psd' });
const byName = (name: string) => Object.values(doc.nodes).find((n) => n.name === name)!;

describe('importPsd (poster fixture)', () => {
  it('produces a valid document mirroring the layer tree', () => {
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.width).toBe(540);
    expect(doc.height).toBe(675);
    const stage = doc.nodes[doc.root] as GroupNode;
    expect(stage.children.map((id) => doc.nodes[id]!.name)).toEqual([
      'Background', 'Content', 'Type', 'Grain', 'Vivid Texture', 'Hidden Layer',
    ]);
  });

  it('keeps layer ids and paths for sync', () => {
    const hero = byName('Hero Photo');
    expect(hero.source).toMatchObject({ kind: 'psd', path: ['Content', 'Hero Photo'] });
    expect(hero.source && 'descriptorHash' in hero.source && hero.source.descriptorHash).toBeTruthy();
  });

  it('positions children relative to their group', () => {
    const content = byName('Content') as GroupNode;
    const hero = byName('Hero Photo');
    expect(content.x + hero.x).toBe(120);
    expect(content.y + hero.y).toBe(110);
  });

  it('maps group blend mode, opacity, blend modes and visibility', () => {
    expect(byName('Content').blendMode).toBe('pass-through');
    expect(byName('Grain')).toMatchObject({ blendMode: 'overlay' });
    expect(byName('Grain').opacity).toBeCloseTo(0.25, 2);
    expect(byName('Vivid Texture').blendMode).toBe('vivid-light');
    expect(byName('Hidden Layer').visible).toBe(false);
  });

  it('detects shape primitives from vector origination', () => {
    const button = byName('Button') as ShapeNode;
    expect(button.type).toBe('shape');
    expect(button.primitive).toBe('rect');
    expect(button.radii).toEqual([24, 24, 24, 24]);
    expect([button.width, button.height]).toEqual([150, 40]);
    expect((byName('Sun') as ShapeNode).primitive).toBe('ellipse');
  });

  it('converts gradient fills to CSS angles and stops', () => {
    const bg = byName('Background') as ShapeNode;
    expect(bg.fill).toMatchObject({ type: 'gradient', kind: 'linear', angle: 160 });
    if (bg.fill?.type !== 'gradient') throw new Error('expected gradient');
    expect(bg.fill.stops.map((s) => s.offset)).toEqual([0, 0.55, 1]);
    expect(bg.fill.stops[0]!.color).toMatchObject({ r: 255, g: 94, b: 58, a: 1 });
  });

  it('imports text with runs, fonts and geometry', () => {
    const title = byName('Title') as TextNode;
    expect(title.text.content).toBe('SUMMER\nFEST');
    expect(title.text.mode).toBe('point');
    expect(title.text.baseline).toEqual({ x: 45, y: 520 });
    expect(title.text.runs[0]).toMatchObject({ fontFamily: 'Anton', fontWeight: 400, fontSize: 70 });
    const tagline = byName('Tagline') as TextNode;
    expect(tagline.text.runs[0]!.letterSpacing).toBeCloseTo(0.05);
    expect(tagline.text.runs[0]!.fontWeight).toBe(500);
    expect((byName('Rotated') as TextNode).rotation).toBeCloseTo((-0.2 * 180) / Math.PI, 3);
    expect(doc.assets['font-Anton-Regular']).toMatchObject({ kind: 'font', family: 'Anton' });
  });

  it('imports effects in Photoshop stacking order', () => {
    const title = byName('Title');
    expect(title.effects.map((e) => e.type)).toEqual(['dropShadow', 'bevel']);
    const shadow = byName('Hero Photo').effects[0]!;
    expect(shadow).toMatchObject({ type: 'dropShadow', angle: 120, distance: 12, size: 24, enabled: true });
    expect(byName('Button').effects.map((e) => e.type)).toEqual(['dropShadow', 'stroke']);
  });

  it('imports raster masks as alpha assets in node-local coordinates', () => {
    const hero = byName('Hero Photo') as ImageNode;
    expect(hero.mask).toMatchObject({ type: 'raster', x: 0, y: 0, width: 300, height: 300 });
    if (hero.mask?.type !== 'raster') throw new Error('expected raster mask');
    const asset = doc.assets[hero.mask.assetId];
    expect(asset).toMatchObject({ kind: 'mask', width: 300, height: 300 });
    const rgba = asset && 'rgba' in asset ? asset.rgba! : new Uint8ClampedArray();
    expect(rgba[(150 * 300 + 150) * 4 + 3]).toBe(255); // center visible
    expect(rgba[3]).toBe(0); // corner hidden
  });

  it('stores image pixels as assets', () => {
    const hero = byName('Hero Photo') as ImageNode;
    expect(doc.assets[hero.assetId]).toMatchObject({ kind: 'image', width: 300, height: 300 });
  });
});

describe('text edge cases', () => {
  it('does not treat the empty Photoshop text-path record as text on a path', () => {
    const psd = buildPoster();
    const title = psd.children!.find((c) => c.name === 'Type')!.children!.find((c) => c.name === 'Title')!;
    title.text!.textPath = { data: { textRange: [-1, -1], frameMatrix: [], pathData: {} } };
    title.text!.paragraphStyle = { justification: 'center' };
    title.text!.paragraphStyleRuns = [{ length: 11, style: { spaceAfter: 0 } }];
    const d = importPsd(writeFixture(psd));
    const t = Object.values(d.nodes).find((n) => n.name === 'Title') as TextNode;
    expect(t.text.warped).toBeUndefined();
    expect(t.text.paragraph.align).toBe('center');
  });
});

describe('conversion helpers', () => {
  it('converts Photoshop angles to CSS', () => {
    expect(psAngleToCss(90)).toBe(0); // PS up → CSS to top
    expect(psAngleToCss(0)).toBe(90); // PS right → CSS to right
    expect(psAngleToCss(-90)).toBe(180);
    expect(psAngleToCss(180)).toBe(270);
  });

  it('parses PostScript font names', () => {
    expect(parsePostScriptName('OpenSans-SemiBoldItalic')).toEqual({ family: 'Open Sans', weight: 600, style: 'italic' });
    expect(parsePostScriptName('Montserrat-ExtraBold')).toEqual({ family: 'Montserrat', weight: 800, style: 'normal' });
    expect(parsePostScriptName('ArialMT').family).toBe('Arial');
    expect(parsePostScriptName('Anton-Regular')).toEqual({ family: 'Anton', weight: 400, style: 'normal' });
  });

  it('converts bezier paths to SVG', () => {
    const k = (x: number, y: number) => ({ linked: true, points: [x, y, x, y, x, y] });
    const conv = bezierPathsToSvg([{ open: false, fillRule: 'non-zero', knots: [k(10, 10), k(20, 10), k(20, 20)] }], 10, 10);
    expect(conv.d).toBe('M0 0L10 0L10 10L0 0Z');
    expect(conv.fillRule).toBe('nonzero');
  });

  it('converts color models', () => {
    expect(convertColor({ r: 10, g: 20, b: 30 })).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(convertColor({ h: 0, s: 1, b: 1 })).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(convertColor({ k: 128 })).toMatchObject({ r: 128, g: 128, b: 128 });
  });
});

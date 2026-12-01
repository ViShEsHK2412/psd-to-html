import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { encode } from 'fast-png';
import { importPsd } from '@psdc/import-psd';
import { emitDocument } from '@psdc/emit-web';
import { absolutePosition, validateDocument } from '@psdc/model';
import { buildPoster, writeFixture } from '../../../tools/fixtures/build.ts';
import { applyEffectRenders, layerKeys, layersNeedingRaster, photocraftAvailable, renderLayers, toWslPath } from '../src/index.ts';

const poster = importPsd(writeFixture(buildPoster()), { fileName: 'poster.psd' });
const idOf = (name: string) => Object.values(poster.nodes).find((n) => n.name === name)!.id;

describe('raster backend plumbing', () => {
  it('maps Windows paths into WSL', () => {
    expect(toWslPath('C:\\Users\\me\\a b\\x.psd')).toBe('/mnt/c/Users/me/a b/x.psd');
  });

  it('keys layers like Export Layers to Files: per level, top to bottom, groups counted apart', () => {
    const keys = layerKeys(poster);
    // Top level, top to bottom: Hidden Layer, Vivid Texture, Grain, [Type], [Content], Background.
    expect(keys.get(idOf('Hidden Layer'))).toBe('0');
    expect(keys.get(idOf('Grain'))).toBe('2');
    expect(keys.get(idOf('Background'))).toBe('3');
    // Groups: Type is group 0, Content group 1; inside Type (top to bottom): Rotated, Tagline, Title.
    expect(keys.get(idOf('Title'))).toBe('0/2');
    expect(keys.get(idOf('Sun'))).toBe('1/0');
    expect(keys.has(idOf('Content'))).toBe(false);
  });

  it('picks the layers whose effects CSS cannot draw (the bevelled title)', () => {
    expect(layersNeedingRaster(poster)).toContain(idOf('Title'));
    expect(layersNeedingRaster(poster)).not.toContain(idOf('Sun'));
  });

  it('swaps such a layer for its render, cropped, keeping blend mode and position', () => {
    // A fake render: a 4×3 opaque block at (10, 20) on the full canvas.
    const W = poster.width;
    const H = poster.height;
    const data = new Uint8Array(W * H * 4);
    for (let y = 20; y < 23; y++) for (let x = 10; x < 14; x++) data.set([200, 100, 50, 255], (y * W + x) * 4);
    const png = encode({ width: W, height: H, data, channels: 4 });
    const title = idOf('Title');
    const { doc, rasterized } = applyEffectRenders(poster, [{ key: '0/2', png }], [title]);
    expect(rasterized).toEqual([title]);
    const fx = doc.nodes[title]!.meta!.effectsRender as { assetId: string; dx: number; dy: number };
    const at = absolutePosition(poster, title);
    expect(fx).toMatchObject({ dx: 10 - at.x, dy: 20 - at.y });
    expect(doc.assets[fx.assetId]).toMatchObject({ width: 4, height: 3 });
    expect(validateDocument(doc)).toEqual([]);
    const out = emitDocument(doc);
    expect(out.html).toMatch(new RegExp(`<img class="[^"]+" data-node="${title}" src="[^"]*" width="4" height="3" alt="SUMMER`));
    expect(out.report.entries.find((e) => e.id === title)!.category).toBe('raster');
    // the render sits where Photoshop drew it, and follows the layer and its group when they move
    const where = (d: typeof doc) => {
      const o = emitDocument(d);
      const head = `.${o.classes[title]} {`;
      const at = o.css.indexOf(head);
      const rule = o.css.slice(at, o.css.indexOf('}', at));
      const parent = d.nodes[title]!.parent!;
      const p = absolutePosition(d, parent);
      return [parseFloat(/left: (-?[\d.]+)px/.exec(rule)![1]!) + p.x, parseFloat(/top: (-?[\d.]+)px/.exec(rule)![1]!) + p.y];
    };
    expect(where(doc)).toEqual([10, 20]);
    const parent = doc.nodes[title]!.parent!;
    const moved = { ...doc, nodes: { ...doc.nodes, [parent]: { ...doc.nodes[parent]!, x: doc.nodes[parent]!.x + 30 }, [title]: { ...doc.nodes[title]!, y: doc.nodes[title]!.y + 5 } } };
    expect(where(moved)).toEqual([40, 25]);
  });
});

const BEVEL = 'fixtures/corpus/photoshop/effects/bevel-inner-smooth.psd';
describe.skipIf(!existsSync(BEVEL) || !photocraftAvailable())('PhotoCraft (installed)', () => {
  it('renders every layer of a PSD with its effects', async () => {
    const renders = await renderLayers(BEVEL);
    expect(renders.map((r) => r.key).sort()).toEqual(['0', '1']);
    const doc = importPsd(readFileSync(BEVEL));
    const { rasterized } = applyEffectRenders(doc, renders);
    expect(rasterized.length).toBe(1);
  }, 120_000);
});

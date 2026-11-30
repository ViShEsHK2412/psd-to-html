import { describe, expect, it } from 'vitest';
import {
  absolutePosition,
  appendChild,
  colorToCss,
  createDocument,
  nodeDefaults,
  rgba,
  serializeDocument,
  SlugRegistry,
  slugify,
  validateDocument,
  walk,
  type GroupNode,
  type ShapeNode,
} from '../src/index.ts';

function sampleDoc() {
  const doc = createDocument({ name: 'Poster', width: 1080, height: 1350 });
  const group: GroupNode = { ...nodeDefaults(), id: 'g1', name: 'Content', type: 'group', parent: null, x: 100, y: 200, children: [] };
  const rect: ShapeNode = {
    ...nodeDefaults(), id: 's1', name: 'Button', type: 'shape', parent: null,
    x: 10, y: 20, width: 300, height: 72, primitive: 'rect', fill: { type: 'solid', color: rgba(255, 122, 0) },
  };
  appendChild(doc, doc.root, group);
  appendChild(doc, 'g1', rect);
  return doc;
}

describe('document', () => {
  it('builds a valid tree', () => {
    const doc = sampleDoc();
    expect(validateDocument(doc)).toEqual([]);
    const order: string[] = [];
    walk(doc, (n, d) => void order.push(`${d}:${n.id}`));
    expect(order).toEqual(['0:stage', '1:g1', '2:s1']);
  });

  it('computes absolute positions through groups', () => {
    expect(absolutePosition(sampleDoc(), 's1')).toEqual({ x: 110, y: 220 });
  });

  it('detects broken references', () => {
    const doc = sampleDoc();
    (doc.nodes.g1 as GroupNode).children.push('ghost');
    expect(validateDocument(doc).some((p) => p.includes('ghost'))).toBe(true);
  });

  it('serializes without binary payloads', () => {
    const doc = sampleDoc();
    doc.assets.a = { kind: 'image', path: 'a.png', mime: 'image/png', width: 1, height: 1, data: new Uint8Array([1, 2, 3]) };
    const json = JSON.parse(serializeDocument(doc));
    expect(json.assets.a.data).toBeUndefined();
    expect(json.assets.a.path).toBe('a.png');
  });
});

describe('util', () => {
  it('formats colors', () => {
    expect(colorToCss(rgba(255, 255, 255))).toBe('#fff');
    expect(colorToCss(rgba(255, 94, 58))).toBe('#ff5e3a');
    expect(colorToCss(rgba(0, 0, 0, 0.45))).toBe('rgb(0 0 0 / 0.45)');
    expect(colorToCss(rgba(0, 0, 0), 0.5)).toBe('rgb(0 0 0 / 0.5)');
  });

  it('slugifies layer names', () => {
    expect(slugify('Hero Photo copy 2')).toBe('hero-photo-copy-2');
    expect(slugify('  ')).toBe('layer');
    expect(slugify('1st place')).toBe('l-1st-place');
    expect(slugify('Café Été')).toBe('cafe-ete');
    const reg = new SlugRegistry();
    expect([reg.take('Layer 1'), reg.take('Layer 1'), reg.take('layer-1')]).toEqual(['layer-1', 'layer-1-2', 'layer-1-3']);
  });
});

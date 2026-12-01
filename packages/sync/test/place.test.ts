import { describe, expect, it } from 'vitest';
import type { Psd } from 'ag-psd';
import { importPsd } from '@psdc/import-psd';
import { emitDocument } from '@psdc/emit-web';
import { createEditor } from '@psdc/editor-core';
import { createDocument, validateDocument, type CompositionDocument, type GroupNode, type ImageAsset, type Node, type TextNode } from '@psdc/model';
import { buildPoster, fill, findLayer, pixelLayer, withLayerIds, writeFixture } from '../../../tools/fixtures/build.ts';
import { placeDocument, placeImage, placedGroupOf, placedGroups, prefixDocument, subtree, updatePlaced } from '../src/index.ts';

const v1 = () => withLayerIds(buildPoster());
const load = (psd: Psd) => importPsd(writeFixture(psd), { fileName: 'poster.psd' });
const v2 = (change: (psd: Psd) => void) => {
  const psd = v1();
  change(psd);
  return load(psd);
};
const POSTER = load(v1());
const host = () => createDocument({ name: 'Board', width: 2000, height: 1500 });
const byName = (doc: CompositionDocument, name: string, under?: string): Node =>
  Object.values(doc.nodes).find((n) => n.name === name && (!under || subtree(doc, under).includes(n.id)))!;

function valid(doc: CompositionDocument) {
  expect(validateDocument(doc)).toEqual([]);
  const ids = Object.keys(doc.nodes);
  expect(new Set(ids).size).toBe(ids.length);
  expect(() => emitDocument(doc)).not.toThrow();
  return doc;
}

describe('prefixDocument', () => {
  it('prefixes every id and reference, shares pixels, keeps names and text', () => {
    const p = prefixDocument(POSTER, 'p1-');
    valid(p);
    expect(Object.keys(p.nodes).every((id) => id.startsWith('p1-'))).toBe(true);
    expect(Object.keys(p.assets).every((id) => id.startsWith('p1-'))).toBe(true);
    for (const n of Object.values(p.nodes)) {
      if (n.type === 'image') expect(p.assets[n.assetId]).toBeTruthy();
      if (n.source?.kind === 'psd') expect(p.sources[n.source.sourceId]).toBeTruthy();
    }
    const title = byName(p, 'Title');
    expect(title.type).toBe('text');
    const img = Object.entries(p.assets).find(([, a]) => a.kind !== 'font' && (a as ImageAsset).rgba)!;
    const orig = POSTER.assets[img[0].slice(3)] as ImageAsset;
    expect((img[1] as ImageAsset).rgba).toBe(orig.rgba);
    expect((img[1] as ImageAsset).path).not.toBe(orig.path);
  });
});

describe('placeDocument', () => {
  it('places a PSD as a centred group, twice without collisions', () => {
    const a = placeDocument(host(), POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const b = placeDocument(a.doc, POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const doc = valid(b.doc);
    expect(a.groupId).not.toBe(b.groupId);
    const g = doc.nodes[a.groupId] as GroupNode;
    expect(g).toMatchObject({ type: 'group', name: 'poster', x: Math.round((2000 - 540) / 2), y: Math.round((1500 - 675) / 2), width: 540, height: 675 });
    expect(g.placement).toEqual({ fileName: 'poster.psd', prefix: 'p1-' });
    expect(doc.nodes[doc.root]!.type).toBe('stage');
    expect((doc.nodes[doc.root] as GroupNode).children).toEqual([a.groupId, b.groupId]); // second on top
    expect(Object.keys(doc.assets).some((k) => k.endsWith('composite'))).toBe(false);
    expect(placedGroups(doc).map((x) => x.id)).toEqual([a.groupId, b.groupId]);
    expect(placedGroupOf(doc, byName(doc, 'Sun', b.groupId).id)?.id).toBe(b.groupId);
    // exported file names never collide
    const paths = Object.values(doc.assets).flatMap((x) => (x.kind === 'font' ? [] : [x.path]));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('places above a given layer inside a group', () => {
    const a = placeDocument(host(), POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const content = byName(a.doc, 'Content', a.groupId);
    const kids = (content as GroupNode).children;
    const img = placeImage(a.doc, { name: 'badge.png', width: 4, height: 4, rgba: new Uint8ClampedArray(64) }, { parent: content.id, index: 1 });
    expect((img.doc.nodes[content.id] as GroupNode).children).toEqual([kids[0], img.nodeId, ...kids.slice(1)]);
    expect(img.doc.nodes[img.nodeId]!.parent).toBe(content.id);
    valid(img.doc);
  });
});

describe('updatePlaced', () => {
  it('brings Photoshop changes into the group and keeps edits inside and outside it', () => {
    const placed = placeDocument(host(), POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const editor = createEditor(placed.doc);
    const sun = byName(editor.document, 'Sun', placed.groupId).id;
    const tagline = byName(editor.document, 'Tagline', placed.groupId).id;
    editor.update(sun, { x: editor.document.nodes[sun]!.x + 30 }); // your edit inside the group
    editor.update(placed.groupId, { x: 100, opacity: 0.5 }); // and to the group itself
    const theirs = v2((p) => {
      findLayer(p, 'Grain').opacity = 0.5;
      findLayer(p, 'Tagline').text!.text = '4 days · 50 artists';
    });
    const { doc, result } = updatePlaced(editor.document, placed.groupId, theirs);
    valid(doc);
    expect(result.report.conflicts).toEqual([]);
    expect(doc.nodes[sun]!.x).toBe(editor.document.nodes[sun]!.x);
    expect(byName(doc, 'Grain', placed.groupId).opacity).toBeCloseTo(0.5, 1);
    expect((doc.nodes[tagline] as TextNode).text.content).toBe('4 days · 50 artists');
    expect(doc.nodes[placed.groupId]).toMatchObject({ x: 100, opacity: 0.5, placement: { prefix: 'p1-' } });
    expect(doc.placedBaselines![placed.groupId]).toBe(result.base);
  });

  it('changes nothing for an unchanged save, and reports conflicts per group', () => {
    const placed = placeDocument(host(), POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const same = updatePlaced(placed.doc, placed.groupId, load(v1()));
    for (const id of subtree(placed.doc, placed.groupId)) expect(same.doc.nodes[id]).toBe(placed.doc.nodes[id]);

    const editor = createEditor(placed.doc);
    const sun = byName(editor.document, 'Sun', placed.groupId).id;
    editor.update(sun, { opacity: 0.3 });
    const r = updatePlaced(editor.document, placed.groupId, v2((p) => void (findLayer(p, 'Sun').opacity = 0.6)));
    expect(r.result.report.conflicts).toHaveLength(1);
    expect(r.doc.nodes[sun]!.opacity).toBe(0.3); // yours by default
    const theirs = updatePlaced(editor.document, placed.groupId, v2((p) => void (findLayer(p, 'Sun').opacity = 0.6)), { [r.result.report.conflicts[0]!.key]: 'theirs' });
    expect(theirs.doc.nodes[sun]!.opacity).toBeCloseTo(0.6, 2);
  });

  it('adds and removes layers inside the group only, and drops replaced assets', () => {
    const outside = placeImage(host(), { name: 'photo.png', width: 2, height: 2, rgba: new Uint8ClampedArray(16) });
    const placed = placeDocument(outside.doc, POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const theirs = v2((p) => {
      p.children = p.children!.filter((l) => l.name !== 'Grain');
      p.children!.push({ ...pixelLayer('Badge', 20, 20, fill(40, 40, () => [255, 255, 0, 255])), id: 500 });
    });
    const { doc } = updatePlaced(placed.doc, placed.groupId, theirs);
    valid(doc);
    expect(byName(doc, 'Badge', placed.groupId)).toBeTruthy();
    expect(byName(doc, 'Grain', placed.groupId)).toBeUndefined();
    expect(doc.nodes[outside.nodeId]).toBe(placed.doc.nodes[outside.nodeId]);
    const used = new Set(Object.values(doc.nodes).flatMap((n) => (n.type === 'image' ? [n.assetId] : [])));
    const grainAsset = Object.keys(placed.doc.assets).find((k) => k.includes('grain'));
    expect(grainAsset && doc.assets[grainAsset]).toBeFalsy();
    for (const id of used) expect(doc.assets[id]).toBeTruthy();
  });
});

describe('placeImage', () => {
  it('fits large images to the canvas, centred, at full resolution', () => {
    const { doc, nodeId } = placeImage(host(), { name: 'Big Photo.jpg', width: 4000, height: 3000, rgba: new Uint8ClampedArray(4000 * 3000 * 4) });
    expect(doc.nodes[nodeId]).toMatchObject({ name: 'Big Photo', x: 0, y: 0, width: 2000, height: 1500 });
    const n = doc.nodes[nodeId]!;
    expect(n.type === 'image' && (doc.assets[n.assetId] as ImageAsset).width).toBe(4000);
    const small = placeImage(doc, { name: 'Big Photo.jpg', width: 100, height: 50, rgba: new Uint8ClampedArray(100 * 50 * 4) });
    expect(small.nodeId).not.toBe(nodeId);
    expect(small.doc.nodes[small.nodeId]).toMatchObject({ x: 950, y: 725, width: 100, height: 50 });
    valid(small.doc);
  });
});

describe('emitting placed documents', () => {
  it('crops a placed PSD to its canvas', async () => {
    const { doc, groupId } = placeDocument(host(), POSTER, { fileName: 'poster.psd', baseline: POSTER });
    const out = emitDocument(doc);
    const cls = out.classes[groupId]!;
    expect(new RegExp(`\.${cls} \{[^}]*overflow: hidden`).test(out.css)).toBe(true);
  });
});

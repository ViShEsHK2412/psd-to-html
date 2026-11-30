import { describe, expect, it } from 'vitest';
import type { Psd } from 'ag-psd';
import { importPsd } from '@psdc/import-psd';
import { emitDocument } from '@psdc/emit-web';
import { createEditor } from '@psdc/editor-core';
import { syncCss } from '@psdc/css-sync';
import { serializeDocument, validateDocument, type CodeNode, type FontAsset, type CompositionDocument, type Node, type ShapeNode, type TextNode } from '@psdc/model';
import { buildPoster, buildPosterRevision, fill, findLayer, pixelLayer, withLayerIds, writeFixture } from '../../../tools/fixtures/build.ts';
import { equal, matchLayers, reimport, withBaseline, type ReimportResult } from '../src/index.ts';

// ---- fixtures ------------------------------------------------------------------------------------

const find = findLayer;
const v1 = () => withLayerIds(buildPoster());
const load = (psd: Psd) => importPsd(writeFixture(psd), { fileName: 'poster.psd' });
/** A changed version of the poster, as if edited and saved in Photoshop. */
const v2 = (change: (psd: Psd) => void) => {
  const psd = v1();
  change(psd);
  return load(psd);
};

const BASE = load(v1());
const idOf = (doc: CompositionDocument, name: string) => Object.values(doc.nodes).find((n) => n.name === name)!.id;
const nodeOf = <T extends Node = Node>(doc: CompositionDocument, name: string) => Object.values(doc.nodes).find((n) => n.name === name) as T;

function ok(r: ReimportResult) {
  expect(validateDocument(r.doc)).toEqual([]);
  expect(() => emitDocument(r.doc)).not.toThrow();
  const ids = Object.keys(r.doc.nodes);
  expect(new Set(ids).size).toBe(ids.length);
  return r;
}

// ---- tests ---------------------------------------------------------------------------------------

describe('matching', () => {
  it('matches by Photoshop layer id, surviving renames and moves', () => {
    const theirs = v2((p) => {
      find(p, 'Sun').name = 'Sun (warm)';
    });
    const m = matchLayers(BASE, theirs);
    expect(m.map.get(idOf(theirs, 'Sun (warm)'))).toBe(idOf(BASE, 'Sun'));
    expect(m.by.get(idOf(theirs, 'Sun (warm)'))).toBe('layerId');
  });

  it('falls back to the layer path when the file has no layer ids', () => {
    const base = load(buildPoster());
    const theirs = load(buildPoster());
    const m = matchLayers(base, theirs);
    expect(m.map.size).toBe(Object.keys(theirs.nodes).length);
    expect([...m.by.values()].filter((b) => b === 'path').length).toBe(Object.keys(theirs.nodes).length - 1);
  });
});

describe('re-import', () => {
  it('an unchanged PSD changes nothing (same node objects, every image reused)', () => {
    const r = ok(reimport({ base: BASE, ours: BASE, theirs: load(v1()) }));
    for (const [id, n] of Object.entries(BASE.nodes)) expect(r.doc.nodes[id], id).toBe(n);
    expect(r.report.conflicts).toEqual([]);
    expect(r.report.updated).toEqual([]);
    expect(r.report.added).toEqual([]);
    expect(r.report.removed).toEqual([]);
    expect(r.report.assets.added).toEqual([]);
    expect(r.report.assets.reused.length).toBeGreaterThan(0);
    expect(Object.keys(r.doc.assets).sort()).toEqual(Object.keys(BASE.assets).sort());
  });

  it('applies Photoshop changes to layers you did not touch, keeping node ids', () => {
    const theirs = v2((p) => {
      find(p, 'Sun').blendMode = 'normal';
      find(p, 'Grain').opacity = 0.5;
      find(p, 'Button').vectorFill = { type: 'color', color: { r: 0, g: 160, b: 255 } };
    });
    const r = ok(reimport({ base: BASE, ours: BASE, theirs }));
    expect(r.doc.nodes[idOf(BASE, 'Sun')]!.blendMode).toBe('normal');
    expect(r.doc.nodes[idOf(BASE, 'Grain')]!.opacity).toBeCloseTo(0.5, 2); // 8-bit in the PSD
    expect(r.doc.nodes[idOf(BASE, 'Button')]).toEqual({ ...nodeOf(theirs, 'Button'), id: idOf(BASE, 'Button'), parent: idOf(BASE, 'Content') });
    expect(r.report.updated.sort()).toEqual([idOf(BASE, 'Sun'), idOf(BASE, 'Grain'), idOf(BASE, 'Button')].sort());
    // Untouched layers are the same objects.
    expect(r.doc.nodes[idOf(BASE, 'Title')]).toBe(BASE.nodes[idOf(BASE, 'Title')]);
  });

  it('keeps manual CSS edits (mapped properties and custom declarations) through a Photoshop change', () => {
    const editor = createEditor(BASE);
    const out = emitDocument(BASE);
    const sun = idOf(BASE, 'Sun');
    const cls = out.classes[sun]!;
    const i = out.css.indexOf(`.${cls} {`);
    const rule = out.css.slice(i, out.css.indexOf('}', i) + 1);
    const edited = out.css.replace(rule, rule.replace('}', '  filter: blur(2px);\n  border-radius: 12px;\n}').replace(/opacity: [^;]+;/, 'opacity: 0.5;'));
    const sync = syncCss(BASE, out.classes, out.css, edited);
    editor.transaction('Apply CSS', () => {
      for (const e of sync.edits) editor.update(e.nodeId, e.patch);
    });
    const ours = editor.document;
    expect(ours.nodes[sun]!.opacity).toBe(0.5);

    const theirs = v2((p) => {
      find(p, 'Sun').blendMode = 'multiply'; // Photoshop changes a different property of the same layer
      find(p, 'Sun').left = 380;
      find(p, 'Sun').right = 480;
    });
    const r = ok(reimport({ base: BASE, ours, theirs }));
    const merged = r.doc.nodes[sun]!;
    expect(merged.opacity).toBe(0.5); // yours
    expect(merged.customCss).toEqual(ours.nodes[sun]!.customCss); // yours
    expect(merged.blendMode).toBe('multiply'); // Photoshop's
    expect(merged.x).toBe(nodeOf(theirs, 'Sun').x); // Photoshop's
    expect(r.report.conflicts).toEqual([]);
    const css = emitDocument(r.doc).css;
    expect(css).toContain('filter: blur(2px)');
    expect(css).toContain('mix-blend-mode: multiply');
  });

  it('merges inside text: your font size survives a text change made in Photoshop', () => {
    const editor = createEditor(BASE);
    const title = idOf(BASE, 'Title');
    editor.update(title, { 'text.runs.0.fontSize': 90 });
    const theirs = v2((p) => {
      find(p, 'Title').text!.text = 'WINTER\rFEST';
    });
    const r = ok(reimport({ base: BASE, ours: editor.document, theirs }));
    const t = r.doc.nodes[title] as TextNode;
    expect(t.text.content).toBe('WINTER\nFEST');
    expect(t.text.runs[0]!.fontSize).toBe(90);
    expect(r.report.conflicts).toEqual([]);
  });

  it('reports a conflict when both sides change the same property; yours wins unless resolved', () => {
    const editor = createEditor(BASE);
    const sun = idOf(BASE, 'Sun');
    editor.update(sun, { opacity: 0.3 });
    const theirs = v2((p) => {
      find(p, 'Sun').opacity = 0.6;
    });
    const r = ok(reimport({ base: BASE, ours: editor.document, theirs }));
    expect(r.report.conflicts).toHaveLength(1);
    const c = r.report.conflicts[0]!;
    expect(c).toMatchObject({ key: `${sun}:opacity`, nodeId: sun, path: 'opacity', ours: 0.3, resolution: 'ours', kind: 'property' });
    expect(c.theirs).toBeCloseTo(0.6, 2);
    expect(r.doc.nodes[sun]!.opacity).toBe(0.3);
    const r2 = ok(reimport({ base: BASE, ours: editor.document, theirs, resolutions: { [c.key]: 'theirs' } }));
    expect(r2.doc.nodes[sun]!.opacity).toBeCloseTo(0.6, 2);
    expect(r2.report.conflicts[0]!.resolution).toBe('theirs');
  });

  it('adds new Photoshop layers in place, removes deleted ones, keeps deleted ones you edited', () => {
    const editor = createEditor(BASE);
    editor.update(idOf(BASE, 'Vivid Texture'), { opacity: 0.4 });
    const theirs = v2((p) => {
      p.children = p.children!.filter((l) => l.name !== 'Hidden Layer' && l.name !== 'Vivid Texture');
      const content = find(p, 'Content');
      const at = content.children!.findIndex((l) => l.name === 'Button');
      content.children!.splice(at + 1, 0, { ...pixelLayer('Badge', 20, 20, fill(40, 40, () => [255, 255, 0, 255])), id: 500 });
    });
    const r = ok(reimport({ base: BASE, ours: editor.document, theirs }));
    const badge = Object.values(r.doc.nodes).find((n) => n.name === 'Badge')!;
    expect(r.report.added).toEqual([badge.id]);
    const content = r.doc.nodes[idOf(BASE, 'Content')] as { children: string[] };
    expect(content.children.indexOf(badge.id)).toBe(content.children.indexOf(idOf(BASE, 'Button')) + 1);
    expect(r.report.removed).toEqual([idOf(BASE, 'Hidden Layer')]);
    expect(r.doc.nodes[idOf(BASE, 'Hidden Layer')]).toBeUndefined();
    expect(r.report.orphaned).toEqual([idOf(BASE, 'Vivid Texture')]);
    expect(r.doc.nodes[idOf(BASE, 'Vivid Texture')]!.meta?.orphaned).toBe(true);
    expect(r.report.assets.added).toHaveLength(1);
    expect(r.report.assets.removed).toEqual([`${idOf(BASE, 'Hidden Layer')}-img`]);
  });

  it('keeps your structure: added layers, duplicates, moves and deletions', () => {
    const editor = createEditor(BASE);
    const [dup] = editor.duplicate([idOf(BASE, 'Button')]);
    const code: CodeNode = {
      ...structuredClone(BASE.nodes[idOf(BASE, 'Sun')]!),
      id: 'sketch',
      name: 'Sketch',
      type: 'code',
      runtime: 'p5',
      entry: 'module',
      code: 'function draw() {}',
      props: {},
      source: { kind: 'user' },
    } as unknown as CodeNode;
    editor.add(code, idOf(BASE, 'Type'));
    editor.moveNodes([idOf(BASE, 'Grain')], idOf(BASE, 'Content'), 0);
    editor.remove([idOf(BASE, 'Tagline')]);
    const ours = editor.document;

    const theirs = v2((p) => {
      find(p, 'Tagline').text!.text = '4 days · 50 artists';
      find(p, 'Title').opacity = 0.8;
    });
    const r = ok(reimport({ base: BASE, ours, theirs }));
    expect(r.doc.nodes[dup!]?.parent).toBe(ours.nodes[dup!]!.parent);
    expect(r.doc.nodes.sketch?.parent).toBe(idOf(BASE, 'Type'));
    expect(r.doc.nodes[idOf(BASE, 'Grain')]!.parent).toBe(idOf(BASE, 'Content'));
    expect((r.doc.nodes[idOf(BASE, 'Content')] as { children: string[] }).children[0]).toBe(idOf(BASE, 'Grain'));
    // You deleted Tagline; Photoshop changed it: a conflict that keeps it deleted by default.
    expect(r.doc.nodes[idOf(BASE, 'Tagline')]).toBeUndefined();
    expect(r.report.conflicts.map((c) => c.kind)).toEqual(['deleted-by-you']);
    expect(r.doc.nodes[idOf(BASE, 'Title')]!.opacity).toBeCloseTo(0.8, 2);

    const restored = ok(reimport({ base: BASE, ours, theirs, resolutions: { [`${idOf(BASE, 'Tagline')}:`]: 'theirs' } }));
    expect((restored.doc.nodes[idOf(BASE, 'Tagline')] as TextNode).text.content).toBe('4 days · 50 artists');
    expect(restored.doc.nodes[idOf(BASE, 'Tagline')]!.parent).toBe(idOf(BASE, 'Type'));
  });

  it('only changed pixels produce new assets; unchanged images keep their ids', () => {
    const theirs = v2((p) => {
      const hero = find(p, 'Hero Photo');
      hero.imageData = fill(300, 300, (x, y) => [200, x % 255, y % 255, 255]);
    });
    const r = ok(reimport({ base: BASE, ours: BASE, theirs }));
    const hero = r.doc.nodes[idOf(BASE, 'Hero Photo')] as Node & { assetId: string };
    expect(hero.assetId).not.toBe(`${idOf(BASE, 'Hero Photo')}-img`);
    expect(r.report.assets.added).toEqual([hero.assetId]);
    expect(r.report.assets.removed).toEqual([`${idOf(BASE, 'Hero Photo')}-img`]);
    for (const id of [`${idOf(BASE, 'Grain')}-img`, `${idOf(BASE, 'Hero Photo')}-mask`]) {
      expect(r.report.assets.reused).toContain(id);
      expect(r.doc.assets[id]).toBe(BASE.assets[id]); // same object: nothing re-encoded
    }
  });

  it('keeps your font resolution and document-level changes', () => {
    const ours = structuredClone(BASE);
    const fontId = Object.keys(ours.assets).find((k) => k.startsWith('font-'))!;
    ours.assets[fontId] = { ...(ours.assets[fontId] as FontAsset), provider: 'google', url: 'https://fonts.example/anton.woff2' };
    const r = ok(reimport({ base: BASE, ours, theirs: load(v1()) }));
    expect(r.doc.assets[fontId]).toEqual(ours.assets[fontId]);
  });

  it('is one undo step in the editor; undo restores your document exactly', () => {
    const editor = createEditor(BASE);
    editor.update(idOf(BASE, 'Sun'), { opacity: 0.3 });
    const ours = editor.document;
    const theirs = v2((p) => {
      find(p, 'Grain').opacity = 0.5;
      p.children = p.children!.filter((l) => l.name !== 'Hidden Layer');
      find(p, 'Hero Photo').imageData = fill(300, 300, () => [1, 2, 3, 255]);
    });
    const r = ok(reimport({ base: BASE, ours, theirs }));
    editor.replaceDocument(r.doc, 'Re-import from Photoshop');
    expect(editor.getState().undoLabel).toBe('Re-import from Photoshop');
    expect(equal(editor.document, r.doc)).toBe(true);
    editor.undo();
    expect(editor.document.assets).toBe(ours.assets);
    for (const [id, n] of Object.entries(ours.nodes)) expect(editor.document.nodes[id]).toBe(n);
    expect(Object.keys(editor.document.nodes).length).toBe(Object.keys(ours.nodes).length);
    editor.redo();
    expect(equal(editor.document, r.doc)).toBe(true);
  });

  it('is idempotent: re-importing the same file again changes nothing', () => {
    const editor = createEditor(BASE);
    editor.update(idOf(BASE, 'Sun'), { opacity: 0.3 });
    const theirs = v2((p) => {
      find(p, 'Grain').opacity = 0.5;
      find(p, 'Content').children!.push({ ...pixelLayer('Badge', 20, 20, fill(40, 40, () => [255, 255, 0, 255])), id: 500 });
    });
    const first = ok(reimport({ base: BASE, ours: editor.document, theirs }));
    const again = ok(reimport({ base: first.base, ours: first.doc, theirs: v2((p) => {
      find(p, 'Grain').opacity = 0.5;
      find(p, 'Content').children!.push({ ...pixelLayer('Badge', 20, 20, fill(40, 40, () => [255, 255, 0, 255])), id: 500 });
    }) }));
    for (const [id, n] of Object.entries(first.doc.nodes)) expect(again.doc.nodes[id], id).toBe(n);
    expect(again.report.added).toEqual([]);
    expect(again.report.updated).toEqual([]);
    expect(again.report.conflicts).toEqual([]);
    expect(again.report.assets.added).toEqual([]);
  });
});

describe('revision fixture (fixtures/generated/sync)', () => {
  it('applies a full round of Photoshop changes; with user edits only real overlaps conflict', () => {
    const theirs = load(buildPosterRevision());
    const clean = ok(reimport({ base: BASE, ours: BASE, theirs }));
    expect(clean.report.conflicts).toEqual([]);
    expect(clean.report.added.map((id) => clean.doc.nodes[id]!.name)).toEqual(['Badge']);
    expect(clean.report.removed).toEqual([idOf(BASE, 'Hidden Layer')]);
    expect((clean.doc.nodes[idOf(BASE, 'Title')] as TextNode).text.content).toBe('SUMMER\nFEST 26');

    const editor = createEditor(BASE);
    editor.update(idOf(BASE, 'Sun'), { x: 10 }); // Photoshop moved it too → conflict
    editor.update(idOf(BASE, 'Title'), { opacity: 0.7 }); // Photoshop changed only the text → merges
    const r = ok(reimport({ base: BASE, ours: editor.document, theirs }));
    expect(r.report.conflicts.map((c) => c.key)).toEqual([`${idOf(BASE, 'Sun')}:x`]);
    expect(r.doc.nodes[idOf(BASE, 'Title')]!.opacity).toBe(0.7);
    expect((r.doc.nodes[idOf(BASE, 'Title')] as TextNode).text.content).toBe('SUMMER\nFEST 26');
  });
});

describe('re-import fuzz', () => {
  it('120 random Photoshop changes and user edits keep the document valid; every user edit survives or is a conflict', () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const names = ['Background', 'Hero Photo', 'Button', 'Sun', 'Title', 'Tagline', 'Rotated', 'Grain', 'Vivid Texture'];
    for (let step = 0; step < 120; step++) {
      const editor = createEditor(BASE);
      const edits: { id: string; path: string; value: unknown }[] = [];
      for (let k = rnd(4); k > 0; k--) {
        const id = idOf(BASE, names[rnd(names.length)]!);
        const op = rnd(5);
        if (op === 0) {
          editor.update(id, { opacity: 0.1 + rnd(8) / 10 });
          edits.push({ id, path: 'opacity', value: editor.document.nodes[id]!.opacity });
        } else if (op === 1) {
          editor.update(id, { x: rnd(500), y: rnd(600) });
          edits.push({ id, path: 'x', value: editor.document.nodes[id]!.x });
        } else if (op === 2) editor.remove([id]);
        else if (op === 3) editor.duplicate([id]);
        else editor.update(id, { visible: !editor.document.nodes[id]!.visible });
      }
      const theirs = v2((p) => {
        for (let k = rnd(4); k > 0; k--) {
          const l = find(p, names[rnd(names.length)]!);
          const op = rnd(4);
          if (op === 0) l.opacity = rnd(10) / 10;
          else if (op === 1) {
            const dx = rnd(40) - 20;
            l.left = (l.left ?? 0) + dx;
            l.right = (l.right ?? 0) + dx;
          } else if (op === 2) l.hidden = !l.hidden;
          else {
            const parent = [p, find(p, 'Content'), find(p, 'Type')].find((g) => g.children?.includes(l));
            if (parent && parent.children!.length > 1) parent.children = parent.children!.filter((c) => c !== l);
          }
        }
      });
      const r = ok(reimport({ base: BASE, ours: editor.document, theirs }));
      for (const e of edits) {
        const n = r.doc.nodes[e.id];
        if (!n || !editor.document.nodes[e.id]) continue; // later deleted by you, or by Photoshop
        const kept = equal((n as unknown as Record<string, unknown>)[e.path], editor.document.nodes[e.id]![e.path as 'x']);
        const conflicted = r.report.conflicts.some((c) => c.nodeId === e.id);
        expect(kept || conflicted, `step ${step}: ${e.id}.${e.path}`).toBe(true);
      }
    }
  }, 120_000);
});

describe('baseline', () => {
  it('lives on the document: re-import reads it, sets the new one, and undo restores the old one', () => {
    const start = withBaseline(BASE);
    expect(start.baseline?.nodes).toBe(BASE.nodes);
    expect(start.baseline?.baseline).toBeUndefined();
    const editor = createEditor(start);
    editor.update(idOf(BASE, 'Sun'), { opacity: 0.3 });
    const theirs = v2((p) => {
      find(p, 'Grain').opacity = 0.5;
    });
    const r = ok(reimport({ ours: editor.document, theirs }));
    expect(r.doc.baseline).toBe(r.base);
    expect(r.doc.nodes[idOf(BASE, 'Sun')]!.opacity).toBe(0.3);
    editor.replaceDocument(r.doc, 'Update from Photoshop');
    expect(editor.document.baseline).toBe(r.base);
    editor.undo();
    expect(editor.document.baseline).toBe(start.baseline);
    // Serialized composition.json never carries the baseline.
    expect(serializeDocument(r.doc)).not.toContain('"baseline"');
    expect(() => reimport({ ours: BASE, theirs })).toThrow(/no base/);
  });
});

describe('editor', () => {
  it('replaceDocument records only changed nodes and document fields', () => {
    const editor = createEditor(BASE);
    const sun = idOf(BASE, 'Sun');
    const next = { ...BASE, width: 600, nodes: { ...BASE.nodes, [sun]: { ...(BASE.nodes[sun] as ShapeNode), opacity: 0.1 } } };
    editor.replaceDocument(next, 'Replace');
    expect(editor.document.width).toBe(600);
    expect(editor.document.nodes[sun]!.opacity).toBe(0.1);
    editor.undo();
    expect(editor.document.width).toBe(BASE.width);
    expect(editor.document.nodes[sun]).toBe(BASE.nodes[sun]);
  });
});

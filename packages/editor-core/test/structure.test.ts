import { describe, expect, it } from 'vitest';
import {
  absolutePosition,
  appendChild,
  createDocument,
  nodeDefaults,
  rgba,
  validateDocument,
  type CompositionDocument,
  type GroupNode,
  type ShapeNode,
  type TextNode,
} from '@psdc/model';
import { emitDocument } from '@psdc/emit-web';
import { createEditor, type Editor } from '../src/index.ts';

const shape = (id: string, x = 0, y = 0, extra: Partial<ShapeNode> = {}): ShapeNode => ({
  ...nodeDefaults(), id, name: id.toUpperCase(), type: 'shape', parent: null, x, y, width: 20, height: 10,
  primitive: 'rect', fill: { type: 'solid', color: rgba(255, 0, 0) }, ...extra,
});
const grp = (id: string, x = 0, y = 0, extra: Partial<GroupNode> = {}): GroupNode => ({
  ...nodeDefaults(), id, name: id.toUpperCase(), type: 'group', parent: null, x, y, width: 100, height: 100, children: [], blendMode: 'pass-through', ...extra,
});
const text = (id: string, x: number, y: number): TextNode => ({
  ...nodeDefaults(), id, name: id, type: 'text', parent: null, x, y, width: 50, height: 20,
  text: { content: 'Hi', mode: 'point', orientation: 'horizontal', paragraph: { align: 'left' }, baseline: { x, y: y + 16 },
    runs: [{ start: 0, end: 2, fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal', fontSize: 16, letterSpacing: 0, color: rgba(0, 0, 0) }] },
});

/** stage: [a, g(10,20){ b, c(clipped), t }, d] */
function fixture(): CompositionDocument {
  const doc = createDocument({ name: 'S', width: 400, height: 300 });
  appendChild(doc, doc.root, shape('a', 5, 5));
  appendChild(doc, doc.root, grp('g', 10, 20, { opacity: 0.5 }));
  appendChild(doc, 'g', shape('b', 1, 2));
  appendChild(doc, 'g', shape('c', 3, 4, { clipped: true }));
  appendChild(doc, 'g', text('t', 30, 40));
  appendChild(doc, doc.root, shape('d', 50, 60));
  return doc;
}

const kids = (ed: Editor, id: string) => (ed.document.nodes[id] as GroupNode).children;
const valid = (ed: Editor) => expect(validateDocument(ed.document)).toEqual([]);
const absAll = (doc: CompositionDocument) =>
  Object.fromEntries(Object.keys(doc.nodes).map((id) => [id, absolutePosition(doc, id)]));

describe('structural operations', () => {
  it('moves a layer into a group, keeping its canvas position, and undoes exactly', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    ed.moveNodes(['d'], 'g', 1);
    valid(ed);
    expect(kids(ed, 'g')).toEqual(['b', 'd', 'c', 't']);
    expect(kids(ed, 'stage')).toEqual(['a', 'g']);
    expect(absolutePosition(ed.document, 'd')).toEqual({ x: 50, y: 60 });
    expect(ed.document.nodes.d).toMatchObject({ parent: 'g', x: 40, y: 40 });
    ed.undo();
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
    ed.redo();
    valid(ed);
    expect(kids(ed, 'g')).toEqual(['b', 'd', 'c', 't']);
  });

  it('moves text with its baseline', () => {
    const ed = createEditor(fixture());
    ed.moveNodes(['t'], 'stage', 3);
    const t = ed.document.nodes.t as TextNode;
    expect(t).toMatchObject({ x: 40, y: 60 });
    expect(t.text.baseline).toEqual({ x: 40, y: 76 });
  });

  it('refuses to move a group into itself or its descendants, and never moves the root', () => {
    const ed = createEditor(fixture());
    expect(ed.moveNodes(['g'], 'g', 0)).toEqual([]);
    const inner = ed.group(['b'])!; // a group nested inside g
    expect(ed.moveNodes(['g'], inner, 0)).toEqual([]);
    expect(ed.moveNodes(['stage'], 'g', 0)).toEqual([]);
    expect(() => ed.moveNodes(['a'], 'b', 0)).toThrow(/cannot contain/);
    valid(ed);
  });

  it('moving a parent and its child together moves only the parent', () => {
    const ed = createEditor(fixture());
    expect(ed.moveNodes(['g', 'b'], 'stage', 0)).toEqual(['g']);
    expect(kids(ed, 'stage')).toEqual(['g', 'a', 'd']);
    expect(kids(ed, 'g')).toEqual(['b', 'c', 't']);
    valid(ed);
  });

  it('releases a clipped layer that ends up with nothing below it', () => {
    const ed = createEditor(fixture());
    ed.remove(['b']);
    expect(ed.document.nodes.c!.clipped).toBe(false);
    ed.undo();
    expect(ed.document.nodes.c!.clipped).toBe(true);
    ed.reorder(['c'], 'back');
    expect(ed.document.nodes.c!.clipped).toBe(false);
  });

  it('reorders like Photoshop Arrange, with selected neighbours blocking each other', () => {
    const ed = createEditor(fixture());
    ed.reorder(['a'], 'forward');
    expect(kids(ed, 'stage')).toEqual(['g', 'a', 'd']);
    ed.reorder(['a', 'd'], 'forward'); // d is already top, so a is blocked by it
    expect(kids(ed, 'stage')).toEqual(['g', 'a', 'd']);
    ed.reorder(['a', 'd'], 'back');
    expect(kids(ed, 'stage')).toEqual(['a', 'd', 'g']);
    ed.reorder(['g'], 'backward');
    expect(kids(ed, 'stage')).toEqual(['a', 'g', 'd']);
    ed.reorder(['a'], 'backward'); // already bottom
    expect(kids(ed, 'stage')).toEqual(['a', 'g', 'd']);
    // Different parents move within their own group.
    ed.reorder(['b', 'a'], 'front');
    expect(kids(ed, 'stage')).toEqual(['g', 'd', 'a']);
    expect(kids(ed, 'g')).toEqual(['c', 't', 'b']);
    valid(ed);
  });

  it('duplicates layers and groups deeply with unique ids and Photoshop-style names', () => {
    const ed = createEditor(fixture());
    const [copy] = ed.duplicate(['g']);
    valid(ed);
    expect(copy).toBe('g-copy');
    expect(kids(ed, 'stage')).toEqual(['a', 'g', 'g-copy', 'd']);
    expect(ed.document.nodes['g-copy']!.name).toBe('G copy');
    expect(kids(ed, 'g-copy')).toEqual(['b-copy', 'c-copy', 't-copy']);
    expect(ed.document.nodes['b-copy']!.parent).toBe('g-copy');
    expect(ed.document.nodes['b-copy']!.source).toEqual({ kind: 'user' });
    const [again] = ed.duplicate(['g-copy']);
    expect(again).toBe('g-copy-2');
    expect(ed.document.nodes[again!]!.name).toBe('G copy 2');
    // The copies are independent objects.
    ed.update('b-copy', { x: 99 });
    expect(ed.document.nodes.b!.x).toBe(1);
    ed.undo();
    ed.undo();
    ed.undo();
    expect(Object.keys(ed.document.nodes).sort()).toEqual(Object.keys(fixture().nodes).sort());
    valid(ed);
  });

  it('deletes subtrees and restores them on undo', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    ed.remove(['g', 'a']);
    valid(ed);
    expect(Object.keys(ed.document.nodes).sort()).toEqual(['d', 'stage']);
    expect(ed.getState().undoLabel).toBe('Delete layers');
    ed.undo();
    valid(ed);
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
    // Deleting everything leaves a valid empty stage.
    ed.remove(['a', 'g', 'd']);
    expect(kids(ed, 'stage')).toEqual([]);
    valid(ed);
    expect(ed.remove(['stage', 'missing'])).toEqual([]);
  });

  it('groups layers from different parents where the top-most one was', () => {
    const doc = fixture();
    const before = absAll(doc);
    const ed = createEditor(doc);
    const gid = ed.group(['a', 'b'])!;
    valid(ed);
    expect(ed.document.nodes[gid]).toMatchObject({ type: 'group', name: 'Group 1', parent: 'g', x: -5, y: -15, width: 26, height: 27, blendMode: 'pass-through' });
    expect(kids(ed, gid)).toEqual(['a', 'b']);
    expect(kids(ed, 'g')).toEqual([gid, 'c', 't']);
    // Nothing moved on the canvas.
    for (const id of ['a', 'b', 'c', 't', 'd']) expect(absolutePosition(ed.document, id)).toEqual(before[id]);
    expect(ed.group([])).toBeUndefined();
  });

  it('ungroups in place, keeping the look (group opacity multiplied in)', () => {
    const doc = fixture();
    const before = absAll(doc);
    const ed = createEditor(doc);
    const released = ed.ungroup('g');
    valid(ed);
    expect(released).toEqual(['b', 'c', 't']);
    expect(kids(ed, 'stage')).toEqual(['a', 'b', 'c', 't', 'd']);
    expect(ed.document.nodes.g).toBeUndefined();
    expect(ed.document.nodes.b!.opacity).toBe(0.5);
    expect(ed.document.nodes.c!.clipped).toBe(true); // b is still below it
    for (const id of ['b', 'c', 't']) expect(absolutePosition(ed.document, id)).toEqual(before[id]);
    expect((ed.document.nodes.t as TextNode).text.baseline).toEqual({ x: 40, y: 76 });
    ed.undo();
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
    expect(ed.ungroup('a')).toEqual([]);
    expect(ed.ungroup('stage')).toEqual([]);
  });

  it('group then ungroup is a round trip', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    const gid = ed.group(['a', 'd'])!;
    ed.ungroup(gid);
    valid(ed);
    expect(kids(ed, 'stage')).toEqual(['g', 'a', 'd']);
    expect(absolutePosition(ed.document, 'a')).toEqual({ x: 5, y: 5 });
  });

  it('runs inside transactions as one undo step', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    ed.transaction('Tidy', () => {
      const copies = ed.duplicate(['a', 'd']);
      const gid = ed.group(copies)!;
      ed.update(gid, { name: 'Copies' });
      ed.remove(['b']);
    });
    valid(ed);
    expect(ed.getState().undoLabel).toBe('Tidy');
    ed.undo();
    expect(ed.getState().canUndo).toBe(false);
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
  });
});

describe('structural operations: complexity', () => {
  it('handles 5,000 layers and 500-deep nesting quickly', () => {
    const doc = createDocument({ name: 'Big', width: 1000, height: 1000 });
    for (let i = 0; i < 5000; i++) appendChild(doc, doc.root, shape(`s${i}`, i % 900, (i * 7) % 900));
    let parent = doc.root;
    for (let i = 0; i < 500; i++) {
      appendChild(doc, parent, grp(`n${i}`, 1, 1));
      parent = `n${i}`;
    }
    const ed = createEditor(doc);
    const t0 = performance.now();
    const all = Array.from({ length: 5000 }, (_, i) => `s${i}`);
    const gid = ed.group(all.filter((_, i) => i % 2 === 0))!;
    ed.moveNodes([gid], 'n499', 0); // into the deepest group
    const copies = ed.duplicate(['n0']); // 500-deep subtree, 1,000+ nodes
    ed.remove(copies);
    ed.ungroup(gid);
    const ms = performance.now() - t0;
    valid(ed);
    expect(absolutePosition(ed.document, 's0')).toEqual({ x: 0, y: 0 });
    expect(ms).toBeLessThan(5000);
    for (let i = 0; i < 5; i++) ed.undo();
    valid(ed);
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
  });

  it('survives 400 random operations with undo/redo, always valid and emittable', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
    for (let step = 0; step < 400; step++) {
      const ids = Object.keys(ed.document.nodes).filter((id) => id !== 'stage');
      const containers = Object.values(ed.document.nodes).filter((n) => n.type === 'group' || n.type === 'stage').map((n) => n.id);
      const sel = ids.length ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(ids)) : [];
      const op = Math.floor(rnd() * 8);
      if (op === 0 && ids.length < 60) ed.duplicate(sel);
      else if (op === 1 && ids.length > 4) ed.remove(sel);
      else if (op === 2) ed.group(sel);
      else if (op === 3) { const g = ids.find((id) => ed.document.nodes[id]!.type === 'group'); if (g) ed.ungroup(g); }
      else if (op === 4) { const t = pick(containers); ed.moveNodes(sel, t, Math.floor(rnd() * 6)); }
      else if (op === 5) ed.reorder(sel, pick(['forward', 'backward', 'front', 'back'] as const));
      else if (op === 6) ed.undo();
      else ed.redo();
      const problems = validateDocument(ed.document);
      if (problems.length) throw new Error(`step ${step} op ${op}: ${problems.join('; ')}`);
      // No clipped layer without a base below it.
      for (const n of Object.values(ed.document.nodes)) {
        if (n.type !== 'group' && n.type !== 'stage') continue;
        const first = n.children.map((c) => ed.document.nodes[c]!).find((c) => !c.clipped);
        const firstClippedIdx = n.children.findIndex((c) => ed.document.nodes[c]!.clipped);
        if (firstClippedIdx >= 0) expect(first && n.children.indexOf(first.id) < firstClippedIdx).toBe(true);
      }
    }
    expect(() => emitDocument(ed.document)).not.toThrow();
    while (ed.getState().canUndo) ed.undo();
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
  });
});

/** Undo restores values but keeps `meta.edited` marks; compare against the original with those marks. */
function withEdited(orig: CompositionDocument, now: CompositionDocument): CompositionDocument {
  const nodes = Object.fromEntries(
    Object.entries(orig.nodes).map(([id, n]) => [id, now.nodes[id]?.meta?.edited ? { ...n, meta: { ...n.meta, edited: now.nodes[id]!.meta!.edited } } : n]),
  );
  return { ...orig, nodes };
}

describe('adding layers', () => {
  it('adds a layer on top (or at an index), uniquifies ids, and undoes', () => {
    const ed = createEditor(fixture());
    const id = ed.add(shape('a'));
    expect(id).toBe('a-2');
    expect(kids(ed, 'stage')).toEqual(['a', 'g', 'd', 'a-2']);
    const inner = ed.add(shape('z', 0, 0, { clipped: true }), 'g', 0);
    expect(kids(ed, 'g')[0]).toBe(inner);
    expect(ed.document.nodes[inner]!.clipped).toBe(false); // nothing below to clip to
    expect(() => ed.add(shape('q'), 'a')).toThrow(/cannot contain/);
    valid(ed);
    ed.undo();
    ed.undo();
    expect(Object.keys(ed.document.nodes).sort()).toEqual(Object.keys(fixture().nodes).sort());
  });
});

describe('arrange', () => {
  it('sets an exact child order and pulls layers in from other groups', () => {
    const doc = fixture();
    const ed = createEditor(doc);
    ed.arrange('stage', ['d', 'a', 'g']);
    expect(kids(ed, 'stage')).toEqual(['d', 'a', 'g']);
    ed.arrange('g', ['t', 'a', 'b', 'c']);
    expect(kids(ed, 'g')).toEqual(['t', 'a', 'b', 'c']);
    expect(kids(ed, 'stage')).toEqual(['d', 'g']);
    expect(absolutePosition(ed.document, 'a')).toEqual({ x: 5, y: 5 });
    valid(ed);
    expect(() => ed.arrange('g', ['g'])).not.toThrow(); // a group can't contain itself: ignored
    valid(ed);
    ed.undo();
    ed.undo();
    expect(ed.document.nodes).toEqual(withEdited(doc, ed.document).nodes);
  });
});

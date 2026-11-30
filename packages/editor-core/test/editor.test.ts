import { describe, expect, it, vi } from 'vitest';
import { appendChild, createDocument, nodeDefaults, rgba, type ShapeNode, type TextNode } from '@psdc/model';
import { createEditor, getPath, setPath } from '../src/index.ts';

function doc() {
  const d = createDocument({ name: 'Edit', width: 400, height: 300 });
  const box: ShapeNode = { ...nodeDefaults(), id: 'box', name: 'Box', type: 'shape', parent: null, x: 10, y: 20, width: 100, height: 50, primitive: 'rect', fill: { type: 'solid', color: rgba(255, 0, 0) } };
  const text: TextNode = {
    ...nodeDefaults(), id: 'txt', name: 'Title', type: 'text', parent: null, x: 40, y: 80, width: 200, height: 40,
    text: { content: 'Hello', mode: 'point', orientation: 'horizontal', paragraph: { align: 'left' }, baseline: { x: 40, y: 110 },
      runs: [{ start: 0, end: 5, fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal', fontSize: 30, letterSpacing: 0, color: rgba(0, 0, 0) }] },
  };
  appendChild(d, d.root, box);
  appendChild(d, d.root, text);
  return d;
}

describe('path helpers', () => {
  it('gets and sets nested paths immutably', () => {
    const o = { a: { b: [1, { c: 2 }] }, d: 1 };
    const n = setPath(o, 'a.b.1.c', 3);
    expect(getPath(n, 'a.b.1.c')).toBe(3);
    expect(getPath(o, 'a.b.1.c')).toBe(2); // original untouched
    expect(n.d).toBe(1);
    expect(n.a).not.toBe(o.a);
  });
});

describe('Editor', () => {
  it('updates immutably and shares untouched nodes and assets', () => {
    const d = doc();
    const ed = createEditor(d);
    ed.update('box', { x: 50 });
    const next = ed.getState().doc;
    expect(next).not.toBe(d);
    expect(next.nodes.box!.x).toBe(50);
    expect(d.nodes.box!.x).toBe(10);
    expect(next.nodes.txt).toBe(d.nodes.txt);
    expect(next.assets).toBe(d.assets);
  });

  it('undoes and redoes exactly', () => {
    const ed = createEditor(doc());
    ed.update('box', { opacity: 0.5, blendMode: 'multiply' });
    ed.update('box', { visible: false });
    expect(ed.getState()).toMatchObject({ canUndo: true, canRedo: false, undoLabel: 'Toggle visibility' });
    ed.undo();
    expect(ed.document.nodes.box).toMatchObject({ visible: true, opacity: 0.5, blendMode: 'multiply' });
    ed.undo();
    expect(ed.document.nodes.box).toMatchObject({ opacity: 1, blendMode: 'normal' });
    expect(ed.getState().canUndo).toBe(false);
    ed.redo();
    ed.redo();
    expect(ed.document.nodes.box).toMatchObject({ visible: false, opacity: 0.5 });
  });

  it('coalesces rapid edits with the same key into one undo step', () => {
    const ed = createEditor(doc());
    for (let i = 1; i <= 10; i++) ed.update('box', { opacity: 1 - i / 20 }, { coalesce: 'opacity' });
    expect(ed.document.nodes.box!.opacity).toBe(0.5);
    ed.undo();
    expect(ed.document.nodes.box!.opacity).toBe(1);
    expect(ed.getState().canUndo).toBe(false);
  });

  it('starts a new undo step after seal() or a time gap', () => {
    vi.useFakeTimers();
    const ed = createEditor(doc(), { coalesceMs: 100 });
    ed.update('box', { x: 11 }, { coalesce: 'move' });
    ed.seal();
    ed.update('box', { x: 12 }, { coalesce: 'move' });
    vi.advanceTimersByTime(500);
    ed.update('box', { x: 13 }, { coalesce: 'move' });
    ed.undo();
    expect(ed.document.nodes.box!.x).toBe(12);
    ed.undo();
    expect(ed.document.nodes.box!.x).toBe(11);
    vi.useRealTimers();
  });

  it('moves text baselines together with the text box', () => {
    const ed = createEditor(doc());
    ed.update('txt', { x: 60, y: 100 });
    const t = ed.document.nodes.txt as TextNode;
    expect(t.text.baseline).toEqual({ x: 60, y: 130 });
    ed.undo();
    expect((ed.document.nodes.txt as TextNode).text.baseline).toEqual({ x: 40, y: 110 });
  });

  it('groups updates in a transaction into one undo step with one notification', () => {
    const ed = createEditor(doc());
    const listener = vi.fn();
    ed.subscribe(listener);
    ed.transaction('Apply CSS', () => {
      ed.update('box', { x: 1 });
      ed.update('txt', { opacity: 0.5 });
      ed.update('box', { x: 2 });
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(ed.getState().undoLabel).toBe('Apply CSS');
    expect(ed.document.nodes.box!.x).toBe(2);
    ed.undo();
    expect(ed.document.nodes.box!.x).toBe(10);
    expect(ed.document.nodes.txt!.opacity).toBe(1);
    ed.redo();
    expect(ed.document.nodes.box!.x).toBe(2);
  });

  it('rolls back a failed transaction', () => {
    const ed = createEditor(doc());
    expect(() =>
      ed.transaction('Broken', () => {
        ed.update('box', { x: 99 });
        ed.update('missing', { x: 1 });
      }),
    ).toThrow(/Node not found/);
    expect(ed.document.nodes.box!.x).toBe(10);
    expect(ed.getState().canUndo).toBe(false);
  });

  it('scales a linked raster mask with its layer', () => {
    const d = doc();
    d.nodes.box!.mask = { type: 'raster', assetId: 'm', x: 10, y: 5, width: 80, height: 40, defaultColor: 0 };
    const ed = createEditor(d);
    ed.update('box', { width: 200, height: 25 });
    expect(ed.document.nodes.box!.mask).toMatchObject({ x: 20, width: 160, y: 2.5, height: 20 });
    ed.undo();
    expect(ed.document.nodes.box!.mask).toMatchObject({ x: 10, width: 80, y: 5, height: 40 });
  });

  it('edits nested text properties and records edited paths', () => {
    const ed = createEditor(doc());
    ed.update('txt', { 'text.content': 'Hello world', 'text.runs.0.end': 11, 'text.runs.0.fontSize': 42 });
    const t = ed.document.nodes.txt as TextNode;
    expect(t.text.content).toBe('Hello world');
    expect(t.text.runs[0]).toMatchObject({ end: 11, fontSize: 42, fontFamily: 'Inter' });
    expect(t.meta?.edited).toEqual(['text.content', 'text.runs.0.end', 'text.runs.0.fontSize']);
  });

  it('ignores no-op updates and clears redo on new edits', () => {
    const ed = createEditor(doc());
    const listener = vi.fn();
    ed.subscribe(listener);
    ed.update('box', { x: 10 });
    expect(listener).not.toHaveBeenCalled();
    ed.update('box', { x: 20 });
    ed.undo();
    expect(ed.getState().canRedo).toBe(true);
    ed.update('box', { y: 5 });
    expect(ed.getState().canRedo).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('coalesced transactions', () => {
  it('merges consecutive transactions with the same key into one undo step', () => {
    const ed = createEditor(doc());
    for (let i = 1; i <= 5; i++) {
      ed.transaction('Move layers', () => {
        ed.update('box', { x: 10 + i });
        ed.update('txt', { x: 40 + i });
      }, { coalesce: 'drag-1' });
    }
    expect(ed.document.nodes.box!.x).toBe(15);
    ed.undo();
    expect(ed.document.nodes.box!.x).toBe(10);
    expect(ed.document.nodes.txt!.x).toBe(40);
    expect(ed.getState().canUndo).toBe(false);
    ed.redo();
    expect(ed.document.nodes.txt!.x).toBe(45);
  });
});

import { describe, expect, it } from 'vitest';
import { appendChild, createDocument, nodeDefaults, type GroupNode, type ShapeNode } from '@psdc/model';
import { marqueeHits, resolveClick, resolveDoubleClick, selectChildren, selectParents, selectSibling } from '../src/index.ts';

const shape = (id: string): ShapeNode => ({ ...nodeDefaults(), id, name: id, type: 'shape', parent: null, primitive: 'rect', width: 10, height: 10 });
const grp = (id: string): GroupNode => ({ ...nodeDefaults(), id, name: id, type: 'group', parent: null, children: [] });

/** stage: [a, g{ b, h{ c, d } }, e] */
function doc() {
  const d = createDocument({ name: 'S', width: 100, height: 100 });
  appendChild(d, d.root, shape('a'));
  appendChild(d, d.root, grp('g'));
  appendChild(d, 'g', shape('b'));
  appendChild(d, 'g', grp('h'));
  appendChild(d, 'h', shape('c'));
  appendChild(d, 'h', shape('d'));
  appendChild(d, d.root, shape('e'));
  return d;
}

describe('Figma-style selection rules', () => {
  it('click selects the top-level layer when nothing inside is selected', () => {
    expect(resolveClick(doc(), 'c', [])).toBe('g');
    expect(resolveClick(doc(), 'a', [])).toBe('a');
    expect(resolveClick(doc(), 'c', ['e'])).toBe('g');
  });

  it('click stays in the context of the current selection', () => {
    expect(resolveClick(doc(), 'c', ['b'])).toBe('h'); // b's parent g is the context
    expect(resolveClick(doc(), 'd', ['c'])).toBe('d'); // inside h
    expect(resolveClick(doc(), 'b', ['c'])).toBe('b'); // h doesn't contain b, g does
    expect(resolveClick(doc(), 'a', ['c'])).toBe('a'); // falls back to the stage
  });

  it('deep select returns the deepest layer', () => {
    expect(resolveClick(doc(), 'c', [], true)).toBe('c');
  });

  it('double-click enters the selected group one level', () => {
    expect(resolveDoubleClick(doc(), 'c', 'g')).toBe('h');
    expect(resolveDoubleClick(doc(), 'c', 'h')).toBe('c');
    expect(resolveDoubleClick(doc(), 'c', 'a')).toBeUndefined();
    expect(resolveDoubleClick(doc(), 'a', 'g')).toBeUndefined();
  });

  it('Enter selects children, Shift+Enter parents, Tab cycles siblings top-first', () => {
    const d = doc();
    expect(selectChildren(d, ['g'])).toEqual(['h', 'b']);
    expect(selectChildren(d, ['a', 'h'])).toEqual(['a', 'd', 'c']);
    expect(selectParents(d, ['c', 'd'])).toEqual(['h']);
    expect(selectParents(d, ['a'])).toEqual([]);
    expect(selectSibling(d, 'e', 1)).toBe('g');
    expect(selectSibling(d, 'a', 1)).toBe('e'); // wraps
    expect(selectSibling(d, 'e', -1)).toBe('a');
    expect(selectSibling(d, undefined, 1)).toBe('e');
  });

  it('marquee selects boxes that touch the rectangle', () => {
    const boxes = [
      { id: 'a', x: 0, y: 0, width: 10, height: 10 },
      { id: 'b', x: 20, y: 20, width: 10, height: 10 },
      { id: 'c', x: 50, y: 50, width: 10, height: 10 },
    ];
    expect(marqueeHits(boxes, { x: 5, y: 5, width: 15, height: 15 })).toEqual(['a', 'b']);
    expect(marqueeHits(boxes, { x: 31, y: 31, width: 5, height: 5 })).toEqual([]);
  });
});

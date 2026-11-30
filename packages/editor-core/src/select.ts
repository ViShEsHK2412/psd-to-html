/**
 * Figma-style selection rules for picking layers on the canvas (pure functions, DOM-free).
 *
 * - click: selects the layer under the pointer *within the current context*. The context is the
 *   group the current selection lives in (or one of its ancestors); outside it, clicks select
 *   the top-level layer (a direct child of the stage).
 * - double-click / Enter: goes one level into the selected group.
 * - Ctrl/⌘+click ("deep select"): the deepest layer under the pointer.
 * - Shift+Enter / Escape: the parent group.
 * - Tab / Shift+Tab: next / previous sibling (in layer-panel order, top-most first).
 */
import { isContainer, type CompositionDocument } from '@psdc/model';

const ancestors = (doc: CompositionDocument, id: string): string[] => {
  const out: string[] = [];
  for (let p = doc.nodes[id]?.parent ?? null; p; p = doc.nodes[p]?.parent ?? null) out.push(p);
  return out; // nearest first, ends with the root
};

/** The child of `container` on the path from `container` down to `id` (or undefined). */
export function childOnPath(doc: CompositionDocument, container: string, id: string): string | undefined {
  let cur: string | null | undefined = id;
  while (cur) {
    const parent: string | null | undefined = doc.nodes[cur]?.parent;
    if (parent === container) return cur;
    cur = parent;
  }
  return undefined;
}

/**
 * Resolves which layer a click selects. `deepest` is the top-most leaf layer under the pointer;
 * `selection` the current selection (primary last).
 */
export function resolveClick(doc: CompositionDocument, deepest: string, selection: readonly string[], deep = false): string {
  if (deep) return deepest;
  const primary = selection[selection.length - 1];
  // Contexts to try, innermost first: the primary's parent and its ancestors, then the root.
  const contexts = primary && doc.nodes[primary] ? ancestors(doc, primary) : [doc.root];
  if (!contexts.includes(doc.root)) contexts.push(doc.root);
  const deepAncestors = new Set([deepest, ...ancestors(doc, deepest)]);
  for (const ctx of contexts) {
    if (!deepAncestors.has(ctx)) continue;
    return childOnPath(doc, ctx, deepest) ?? deepest;
  }
  return childOnPath(doc, doc.root, deepest) ?? deepest;
}

/** Double-click: if `selected` is a group containing `deepest`, select its child on the path. */
export function resolveDoubleClick(doc: CompositionDocument, deepest: string, selected: string | undefined): string | undefined {
  if (!selected) return undefined;
  const node = doc.nodes[selected];
  if (!node || !isContainer(node)) return undefined;
  return childOnPath(doc, selected, deepest);
}

/** Enter: the children of the selected groups (top-most first); layers that aren't groups stay. */
export function selectChildren(doc: CompositionDocument, selection: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of selection) {
    const n = doc.nodes[id];
    if (n && isContainer(n) && n.children.length) out.push(...[...n.children].reverse());
    else if (n) out.push(id);
  }
  return out;
}

/** Shift+Enter / Escape: the parents of the selection (deduplicated); the root clears it. */
export function selectParents(doc: CompositionDocument, selection: readonly string[]): string[] {
  const out = new Set<string>();
  for (const id of selection) {
    const p = doc.nodes[id]?.parent;
    if (p && p !== doc.root) out.add(p);
  }
  return [...out];
}

/** Tab / Shift+Tab: the next / previous sibling of the primary, in layer-panel order (top first). */
export function selectSibling(doc: CompositionDocument, primary: string | undefined, dir: 1 | -1): string | undefined {
  if (!primary) {
    const root = doc.nodes[doc.root];
    return root && isContainer(root) ? root.children[root.children.length - 1] : undefined;
  }
  const parent = doc.nodes[doc.nodes[primary]?.parent ?? ''];
  if (!parent || !isContainer(parent)) return undefined;
  const panel = [...parent.children].reverse();
  const i = panel.indexOf(primary);
  return panel[(i + dir + panel.length) % panel.length];
}

/** Marquee: layers in `context` whose boxes intersect the rectangle (touching counts, like Figma). */
export function marqueeHits(
  boxes: { id: string; x: number; y: number; width: number; height: number }[],
  rect: { x: number; y: number; width: number; height: number },
): string[] {
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  return boxes.filter((b) => b.x <= x2 && b.x + b.width >= rect.x && b.y <= y2 && b.y + b.height >= rect.y).map((b) => b.id);
}

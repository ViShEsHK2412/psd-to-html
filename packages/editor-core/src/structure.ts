/**
 * Structural layer operations: reorder, move between groups, duplicate, delete, group, ungroup.
 *
 * Every operation runs against a Draft that records exact before/after values, so the editor can
 * commit the whole operation as one undoable command. A change with path "" adds or removes a
 * whole node (before/after = the node or undefined).
 *
 * Invariants kept by every operation (verified by validateDocument in the tests):
 * - each node is listed in exactly one parent's `children`, and `parent` points back to it;
 * - a node's on-canvas position never changes when it moves to another parent (x/y are
 *   converted, and a text layer's baseline moves with it);
 * - a clipped layer always has a non-clipped sibling below it; otherwise it is released
 *   (Photoshop cannot clip the bottom layer of a group either).
 */
import { isContainer, nodeDefaults, type CompositionDocument, type GroupNode, type Node } from '@psdc/model';
import { getPath, setPath, type PropPath } from './paths.ts';

export interface Change {
  nodeId: string;
  path: PropPath;
  before: unknown;
  after: unknown;
}

export class Draft {
  readonly nodes: Record<string, Node>;
  readonly changes: Change[] = [];
  readonly root: string;

  constructor(doc: CompositionDocument) {
    this.nodes = { ...doc.nodes };
    this.root = doc.root;
  }

  has(id: string): boolean {
    return !!this.nodes[id];
  }

  node(id: string): Node {
    const n = this.nodes[id];
    if (!n) throw new Error(`Node not found: ${id}`);
    return n;
  }

  children(id: string): string[] {
    const n = this.node(id);
    return isContainer(n) ? n.children : [];
  }

  set(id: string, path: PropPath, after: unknown): void {
    const node = this.node(id);
    const before = getPath(node, path);
    if (Object.is(before, after)) return;
    this.changes.push({ nodeId: id, path, before, after });
    this.nodes[id] = setPath(node, path, after);
  }

  put(node: Node): void {
    this.changes.push({ nodeId: node.id, path: '', before: this.nodes[node.id], after: node });
    this.nodes[node.id] = node;
  }

  drop(id: string): void {
    this.changes.push({ nodeId: id, path: '', before: this.node(id), after: undefined });
    delete this.nodes[id];
  }

  /** Document-space top-left of a node (ignores rotation, like absolutePosition). */
  abs(id: string): { x: number; y: number } {
    let x = 0;
    let y = 0;
    let cur: Node | undefined = this.node(id);
    while (cur) {
      x += cur.x;
      y += cur.y;
      cur = cur.parent ? this.nodes[cur.parent] : undefined;
    }
    return { x, y };
  }

  /** true if `ancestor` is `id` or one of its ancestors */
  contains(ancestor: string, id: string): boolean {
    let cur: string | null | undefined = id;
    while (cur) {
      if (cur === ancestor) return true;
      cur = this.nodes[cur]?.parent;
    }
    return false;
  }

  /** Paint order (bottom-most first) of every node, as an index map. */
  paintOrder(): Map<string, number> {
    const order = new Map<string, number>();
    const stack = [this.root];
    // Iterative pre-order walk (deep trees must not overflow the stack).
    const visit: string[] = [];
    while (stack.length) {
      const id = stack.pop()!;
      visit.push(id);
      const kids = this.children(id);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
    visit.forEach((id, i) => order.set(id, i));
    return order;
  }

  /** Every id in the subtree rooted at `id` (including it). */
  subtree(id: string): string[] {
    const out: string[] = [];
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      out.push(cur);
      stack.push(...this.children(cur));
    }
    return out;
  }

  uniqueId(base: string): string {
    const stem = base.replace(/-copy(-\d+)?$/, '');
    for (let i = 1; ; i++) {
      const id = i === 1 ? `${stem}-copy` : `${stem}-copy-${i}`;
      if (!this.nodes[id]) return id;
    }
  }
}

/**
 * Normalizes a selection for a structural operation: drops unknown ids, the root, duplicates and
 * any node whose ancestor is also selected; returns the rest in paint order (bottom-most first).
 */
export function topLevel(d: Draft, ids: readonly string[]): string[] {
  const set = new Set(ids.filter((id) => d.has(id) && id !== d.root));
  const out = [...set].filter((id) => {
    for (let p = d.nodes[id]!.parent; p; p = d.nodes[p]?.parent ?? null) if (set.has(p)) return false;
    return true;
  });
  const order = d.paintOrder();
  return out.sort((a, b) => order.get(a)! - order.get(b)!);
}

/** Releases clipped layers that have no non-clipped sibling below them. */
function normalizeClips(d: Draft, parentId: string): void {
  if (!d.has(parentId)) return;
  let hasBase = false;
  for (const id of d.children(parentId)) {
    const c = d.node(id);
    if (!c.clipped) hasBase = true;
    else if (!hasBase) d.set(id, 'clipped', false);
  }
}

/** Sets a node's parent-relative position, keeping a text layer's baseline in step. */
function placeAt(d: Draft, id: string, x: number, y: number): void {
  const n = d.node(id);
  const dx = x - n.x;
  const dy = y - n.y;
  if (n.type === 'text' && n.text.baseline && (dx || dy)) {
    d.set(id, 'text.baseline', { x: n.text.baseline.x + dx, y: n.text.baseline.y + dy });
  }
  d.set(id, 'x', x);
  d.set(id, 'y', y);
}

const tidy = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Moves nodes into `target` at `index` (an index into target's current children, bottom = 0; the
 * moved nodes keep their relative order). Nodes that would move into themselves are skipped.
 * Returns the ids actually moved.
 */
export function moveNodes(d: Draft, ids: readonly string[], target: string, index: number): string[] {
  const t = d.node(target);
  if (!isContainer(t)) throw new Error(`Layer ${t.name} cannot contain other layers`);
  const moving = topLevel(d, ids).filter((id) => !d.contains(id, target));
  if (!moving.length) return [];
  const movingSet = new Set(moving);
  // Convert the index to "after the moving nodes are removed".
  let at = Math.max(0, Math.min(index, t.children.length));
  for (let i = 0; i < Math.min(index, t.children.length); i++) if (movingSet.has(t.children[i]!)) at--;

  const absBefore = new Map(moving.map((id) => [id, d.abs(id)]));
  const targetAbs = d.abs(target);
  const oldParents = new Set<string>();
  for (const id of moving) {
    const p = d.node(id).parent!;
    oldParents.add(p);
    d.set(p, 'children', d.children(p).filter((c) => c !== id));
  }
  const kids = [...d.children(target)];
  kids.splice(at, 0, ...moving);
  d.set(target, 'children', kids);
  for (const id of moving) {
    d.set(id, 'parent', target);
    const a = absBefore.get(id)!;
    placeAt(d, id, tidy(a.x - targetAbs.x), tidy(a.y - targetAbs.y));
  }
  for (const p of oldParents) normalizeClips(d, p);
  normalizeClips(d, target);
  return moving;
}

export type ReorderDirection = 'forward' | 'backward' | 'front' | 'back';

/**
 * Photoshop's Arrange commands (Ctrl+] / Ctrl+[ / Shift+Ctrl+] / Shift+Ctrl+[): moves each
 * selected layer one step (or all the way) up or down within its own group.
 */
export function reorder(d: Draft, ids: readonly string[], dir: ReorderDirection): string[] {
  const sel = topLevel(d, ids);
  const byParent = new Map<string, string[]>();
  for (const id of sel) {
    const p = d.node(id).parent!;
    byParent.set(p, [...(byParent.get(p) ?? []), id]);
  }
  for (const [p, group] of byParent) {
    const set = new Set(group);
    const kids = [...d.children(p)];
    if (dir === 'front' || dir === 'back') {
      const rest = kids.filter((k) => !set.has(k));
      const moved = kids.filter((k) => set.has(k));
      d.set(p, 'children', dir === 'front' ? [...rest, ...moved] : [...moved, ...rest]);
    } else {
      const up = dir === 'forward';
      // Walk from the edge we move toward, so a selected neighbour blocks (layers keep order).
      const order = up ? [...kids.keys()].reverse() : [...kids.keys()];
      for (const i of order) {
        const j = up ? i + 1 : i - 1;
        if (!set.has(kids[i]!) || j < 0 || j >= kids.length || set.has(kids[j]!)) continue;
        [kids[i], kids[j]] = [kids[j]!, kids[i]!];
      }
      d.set(p, 'children', kids);
    }
    normalizeClips(d, p);
  }
  return sel;
}

function copyName(d: Draft, parent: string, name: string): string {
  const taken = new Set(d.children(parent).map((c) => d.node(c).name));
  const base = name.replace(/ copy( \d+)?$/, '');
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${base} copy` : `${base} copy ${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function cloneSubtree(d: Draft, id: string, parent: string, rename: boolean): string {
  const src = d.node(id);
  const newId = d.uniqueId(id);
  const copy = structuredClone(src) as Node;
  copy.id = newId;
  copy.parent = parent;
  if (rename) copy.name = copyName(d, parent, src.name);
  copy.source = { kind: 'user' };
  copy.meta = { ...copy.meta, duplicatedFrom: id };
  d.put(copy);
  if (isContainer(copy)) {
    const kids = (src as GroupNode).children.map((c) => cloneSubtree(d, c, newId, false));
    d.set(newId, 'children', kids);
  }
  return newId;
}

/** Duplicates each selected layer (with its contents) directly above the original. Returns the copies. */
export function duplicate(d: Draft, ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of topLevel(d, ids)) {
    const p = d.node(id).parent!;
    const copy = cloneSubtree(d, id, p, true);
    const kids = [...d.children(p)];
    kids.splice(kids.indexOf(id) + 1, 0, copy);
    d.set(p, 'children', kids);
    out.push(copy);
  }
  return out;
}

/** Deletes the selected layers and everything inside them. Returns the deleted top-level ids. */
export function remove(d: Draft, ids: readonly string[]): string[] {
  const sel = topLevel(d, ids);
  const parents = new Set<string>();
  for (const id of sel) {
    const p = d.node(id).parent!;
    parents.add(p);
    d.set(p, 'children', d.children(p).filter((c) => c !== id));
    // Children first, so undo (which runs in reverse) restores parents before children.
    for (const sub of d.subtree(id).reverse()) d.drop(sub);
  }
  for (const p of parents) normalizeClips(d, p);
  return sel;
}

function nextGroupName(d: Draft): string {
  const taken = new Set(Object.values(d.nodes).map((n) => n.name));
  for (let i = 1; ; i++) if (!taken.has(`Group ${i}`)) return `Group ${i}`;
}

/**
 * Puts the selected layers into a new group, placed where the top-most selected layer was
 * (Photoshop's Ctrl+G). The group's box is the union of the layers' boxes. Returns the group id.
 */
export function group(d: Draft, ids: readonly string[], name?: string): string | undefined {
  const sel = topLevel(d, ids);
  if (!sel.length) return undefined;
  const top = sel[sel.length - 1]!;
  const parent = d.node(top).parent!;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of sel) {
    const n = d.node(id);
    const a = d.abs(id);
    minX = Math.min(minX, a.x);
    minY = Math.min(minY, a.y);
    maxX = Math.max(maxX, a.x + n.width);
    maxY = Math.max(maxY, a.y + n.height);
  }
  const pa = d.abs(parent);
  let id = 'group';
  for (let i = 2; d.has(id); i++) id = `group-${i}`;
  const g: GroupNode = {
    ...nodeDefaults(),
    id,
    name: name ?? nextGroupName(d),
    type: 'group',
    parent,
    x: tidy(minX - pa.x),
    y: tidy(minY - pa.y),
    width: tidy(maxX - minX),
    height: tidy(maxY - minY),
    blendMode: 'pass-through',
    children: [],
    source: { kind: 'user' },
  };
  d.put(g);
  const kids = [...d.children(parent)];
  kids.splice(kids.indexOf(top) + 1, 0, id);
  d.set(parent, 'children', kids);
  moveNodes(d, sel, id, 0);
  return id;
}

/**
 * Releases a group's layers into its parent, where the group was (Photoshop's Shift+Ctrl+G).
 * To keep the look, the group's opacity is multiplied into its layers and a hidden group hides
 * them; the group's own mask, effects and blend mode are dropped. Returns the released ids.
 */
export function ungroup(d: Draft, groupId: string): string[] {
  const g = d.node(groupId);
  if (g.type !== 'group') return [];
  const parent = g.parent!;
  const kids = [...g.children];
  const at = d.children(parent).indexOf(groupId);
  moveNodes(d, kids, parent, at + 1);
  for (const k of kids) {
    if (g.opacity !== 1) d.set(k, 'opacity', tidy(d.node(k).opacity * g.opacity));
    if (!g.visible) d.set(k, 'visible', false);
  }
  d.set(parent, 'children', d.children(parent).filter((c) => c !== groupId));
  d.drop(groupId);
  normalizeClips(d, parent);
  return kids;
}

/**
 * Inserts a new layer into `parent` at `index` (default: top-most). A taken id gets a numeric
 * suffix; a container's `children` must be empty. Returns the id actually used.
 */
export function add(d: Draft, node: Node, parent: string = d.root, index?: number): string {
  const p = d.node(parent);
  if (!isContainer(p)) throw new Error(`Layer ${p.name} cannot contain other layers`);
  let id = node.id;
  for (let i = 2; d.has(id); i++) id = `${node.id}-${i}`;
  const fresh = { ...node, id, parent } as Node;
  if (isContainer(fresh)) (fresh as GroupNode).children = [];
  d.put(fresh);
  const kids = [...p.children];
  kids.splice(index === undefined ? kids.length : Math.max(0, Math.min(index, kids.length)), 0, id);
  d.set(parent, 'children', kids);
  normalizeClips(d, parent);
  return id;
}

/**
 * Sets `parent`'s children to exactly `ordered` (paint order, bottom first): layers listed that
 * live elsewhere are moved in (keeping their canvas position); unlisted children keep their
 * relative order on top. Used by HTML editing, where the markup order is the paint order.
 */
export function arrange(d: Draft, parent: string, ordered: readonly string[]): void {
  const p = d.node(parent);
  if (!isContainer(p)) throw new Error(`Layer ${p.name} cannot contain other layers`);
  const ids = ordered.filter((id, i) => d.has(id) && id !== d.root && ordered.indexOf(id) === i && !d.contains(id, parent));
  const foreign = ids.filter((id) => d.node(id).parent !== parent);
  if (foreign.length) moveNodes(d, foreign, parent, d.children(parent).length);
  const listed = new Set(ids);
  const current = d.children(parent);
  const rest = current.filter((c) => !listed.has(c));
  const next = [...ids, ...rest];
  if (next.some((id, i) => id !== current[i])) d.set(parent, 'children', next);
  normalizeClips(d, parent);
}

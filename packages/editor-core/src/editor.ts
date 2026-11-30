/**
 * Editor core: the single source of truth while a composition is being edited.
 *
 * - The document is treated as immutable: every change produces a new document object that
 *   shares untouched nodes and all asset payloads with the previous one (cheap, React-friendly).
 * - Every change is a command with exact before/after values per property path, so undo/redo
 *   are precise and never re-run logic.
 * - Rapid edits with the same `coalesce` key (slider drags, scrubbing) merge into one undo step.
 * - Every edited path is recorded on the node (`meta.edited`) so a future Photoshop re-import
 *   can keep the user's changes (three-way merge, PLAN.md §11).
 */
import { absolutePosition, type CompositionDocument, type Node } from '@psdc/model';
import { getPath, setPath, type PropPath } from './paths.ts';
import * as ops from './structure.ts';
import type { Change, ReorderDirection } from './structure.ts';

export { getPath, setPath, type PropPath, type Change };

export interface Command {
  label: string;
  changes: Change[];
  coalesce?: string;
  time: number;
}

export interface UpdateOptions {
  /** human-readable label for history UI, e.g. "Move layer" */
  label?: string;
  /** consecutive updates with the same key within `coalesceMs` merge into one undo step */
  coalesce?: string;
}

export interface EditorState {
  doc: CompositionDocument;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  /** increments on every change; handy as a React key or cache key */
  version: number;
}

type Listener = (state: EditorState) => void;

/**
 * Pseudo node id for document-level changes (assets, sources, size, warnings): `path` is the
 * document key. Lets a whole-document replacement (Photoshop re-import) be one exact undo step.
 */
export const DOCUMENT_CHANGE = '#document';

/** Paths whose change on a text node must also move its baseline (the emitter positions text by baseline). */
const POSITION_PATHS = new Set(['x', 'y']);

export class Editor {
  private doc: CompositionDocument;
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private listeners = new Set<Listener>();
  private version = 0;
  private state: EditorState;
  readonly coalesceMs: number;

  constructor(doc: CompositionDocument, opts: { coalesceMs?: number } = {}) {
    this.doc = doc;
    this.coalesceMs = opts.coalesceMs ?? 800;
    this.state = this.snapshot();
  }

  getState = (): EditorState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get document(): CompositionDocument {
    return this.doc;
  }

  /** Sets one or more properties on a node. Values equal to the current ones are ignored. */
  update(nodeId: string, patch: Record<PropPath, unknown>, opts: UpdateOptions = {}): void {
    const node = this.doc.nodes[nodeId];
    if (!node) throw new Error(`Node not found: ${nodeId}`);
    const changes: Change[] = [];
    for (const [path, after] of Object.entries(patch)) {
      const before = getPath(node, path);
      if (Object.is(before, after)) continue;
      changes.push({ nodeId, path, before, after });
      // A raster mask is linked to its layer (as in Photoshop): scale it with the layer box.
      if ((path === 'width' || path === 'height') && node.mask?.type === 'raster' && typeof after === 'number' && typeof before === 'number' && before > 0) {
        const k = after / before;
        const [pos, size] = path === 'width' ? ['x', 'width'] : ['y', 'height'];
        const m = node.mask as unknown as Record<string, number>;
        changes.push({ nodeId, path: `mask.${pos}`, before: m[pos], after: m[pos]! * k });
        changes.push({ nodeId, path: `mask.${size}`, before: m[size], after: m[size]! * k });
      }
      // Text is positioned by its baseline; keep it in sync when the box moves.
      if (node.type === 'text' && POSITION_PATHS.has(path) && node.text.baseline && typeof after === 'number' && typeof before === 'number') {
        const axis = path as 'x' | 'y';
        const b = node.text.baseline;
        changes.push({ nodeId, path: `text.baseline.${axis}`, before: b[axis], after: b[axis] + (after - before) });
      }
    }
    if (!changes.length) return;
    this.commit({ label: opts.label ?? describe(changes), changes, coalesce: opts.coalesce, time: Date.now() });
  }

  /** Moves a node by a delta in its parent's coordinate space. */
  moveBy(nodeId: string, dx: number, dy: number, opts: UpdateOptions = {}): void {
    const node = this.doc.nodes[nodeId];
    if (!node) return;
    this.update(nodeId, { x: round(node.x + dx), y: round(node.y + dy) }, { label: 'Move layer', ...opts });
  }

  undo(): void {
    const cmd = this.undoStack.pop();
    if (!cmd) return;
    this.doc = applyChanges(this.doc, cmd.changes, 'before');
    this.redoStack.push(cmd);
    this.emit();
  }

  redo(): void {
    const cmd = this.redoStack.pop();
    if (!cmd) return;
    this.doc = applyChanges(this.doc, cmd.changes, 'after');
    this.undoStack.push(cmd);
    this.emit();
  }

  /** Ends any open coalescing group, so the next edit starts a new undo step. */
  seal(): void {
    const last = this.undoStack[this.undoStack.length - 1];
    if (last) last.coalesce = undefined;
  }

  /** Absolute (document-space) position of a node — convenience for canvas tools. */
  absolute(nodeId: string): { x: number; y: number } {
    return absolutePosition(this.doc, nodeId);
  }

  // ---------------------------------------------------------------------------
  // Structural operations (each is one undo step; see structure.ts for the invariants)

  /** Moves layers into `parentId` at `index` (children order, 0 = bottom). Keeps their canvas position. */
  moveNodes(ids: readonly string[], parentId: string, index: number): string[] {
    return this.structural('Move layer', (d) => ops.moveNodes(d, ids, parentId, index));
  }

  /** Photoshop's Arrange: one step up/down, or to the top/bottom of the layer's group. */
  reorder(ids: readonly string[], dir: ReorderDirection): string[] {
    const labels = { forward: 'Bring forward', backward: 'Send backward', front: 'Bring to front', back: 'Send to back' };
    return this.structural(labels[dir], (d) => ops.reorder(d, ids, dir));
  }

  /** Duplicates layers directly above the originals; returns the copies' ids. */
  duplicate(ids: readonly string[]): string[] {
    return this.structural(ids.length > 1 ? 'Duplicate layers' : 'Duplicate layer', (d) => ops.duplicate(d, ids));
  }

  /** Deletes layers and their contents; returns the deleted ids. */
  remove(ids: readonly string[]): string[] {
    return this.structural(ids.length > 1 ? 'Delete layers' : 'Delete layer', (d) => ops.remove(d, ids));
  }

  /** Groups layers (Ctrl+G); returns the new group's id. */
  group(ids: readonly string[], name?: string): string | undefined {
    return this.structural('Group layers', (d) => ops.group(d, ids, name));
  }

  /** Sets a group's exact child order (bottom first), moving listed layers in from elsewhere. */
  arrange(parentId: string, ordered: readonly string[]): void {
    this.structural('Reorder layers', (d) => ops.arrange(d, parentId, ordered));
  }

  /** Adds a new layer (top-most by default); returns its id. */
  add(node: Node, parentId?: string, index?: number, label = 'Add layer'): string {
    return this.structural(label, (d) => ops.add(d, node, parentId, index));
  }

  /** Ungroups a group (Shift+Ctrl+G); returns the released layers' ids. */
  /**
   * Replaces the document with `next` as one undo step (e.g. a merged Photoshop re-import).
   * Only nodes whose object changed are recorded, so keep unchanged nodes identical (===).
   */
  replaceDocument(next: CompositionDocument, label = 'Replace document'): void {
    const prev = this.doc;
    const changes: Change[] = [];
    for (const id of new Set([...Object.keys(prev.nodes), ...Object.keys(next.nodes)])) {
      const before = prev.nodes[id];
      const after = next.nodes[id];
      if (before !== after) changes.push({ nodeId: id, path: '', before, after });
    }
    const p = prev as unknown as Record<string, unknown>;
    const n = next as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(p), ...Object.keys(n)])) {
      if (key !== 'nodes' && p[key] !== n[key]) changes.push({ nodeId: DOCUMENT_CHANGE, path: key, before: p[key], after: n[key] });
    }
    if (changes.length) this.commit({ label, changes, time: Date.now() });
  }

  ungroup(groupId: string): string[] {
    return this.structural('Ungroup layers', (d) => ops.ungroup(d, groupId));
  }

  private structural<T>(label: string, fn: (d: ops.Draft) => T): T {
    const draft = new ops.Draft(this.doc);
    const result = fn(draft);
    if (draft.changes.length) this.commit({ label, changes: draft.changes, time: Date.now() });
    return result;
  }

  // ---------------------------------------------------------------------------

  /**
   * Groups every update made inside `fn` into one undo step (e.g. a CSS edit touching many layers).
   * Listeners are notified once at the end. If `fn` throws, the changes made so far are rolled back.
   */
  transaction(label: string, fn: () => void, opts: { coalesce?: string } = {}): void {
    if (this.pending) {
      fn();
      return;
    }
    const startDoc = this.doc;
    this.pending = { label, changes: [], time: Date.now() };
    try {
      fn();
    } catch (err) {
      this.doc = startDoc;
      this.pending = undefined;
      throw err;
    }
    const cmd = this.pending;
    this.pending = undefined;
    if (!cmd.changes.length) return;
    // Consecutive transactions with the same coalesce key (e.g. throttled commits of one drag
    // gesture across several layers) merge into one undo step.
    const last = this.undoStack[this.undoStack.length - 1];
    if (opts.coalesce && last && last.coalesce === opts.coalesce && cmd.time - last.time <= this.coalesceMs) {
      for (const c of cmd.changes) {
        const existing = last.changes.find((e) => e.nodeId === c.nodeId && e.path === c.path);
        if (existing) existing.after = c.after;
        else last.changes.push(c);
      }
      last.time = cmd.time;
    } else {
      cmd.coalesce = opts.coalesce;
      this.undoStack.push(cmd);
    }
    this.redoStack = [];
    this.emit();
  }

  private pending: Command | undefined;

  private commit(cmd: Command): void {
    if (this.pending) {
      this.doc = applyChanges(this.doc, cmd.changes, 'after');
      for (const c of cmd.changes) {
        const existing = this.pending.changes.find((e) => e.nodeId === c.nodeId && e.path === c.path);
        if (existing) existing.after = c.after;
        else this.pending.changes.push(c);
      }
      return;
    }
    const last = this.undoStack[this.undoStack.length - 1];
    const merge = last && cmd.coalesce && last.coalesce === cmd.coalesce && cmd.time - last.time <= this.coalesceMs;
    this.doc = applyChanges(this.doc, cmd.changes, 'after');
    if (merge) {
      // Keep the oldest "before" per path, take the newest "after".
      for (const c of cmd.changes) {
        const existing = last.changes.find((e) => e.nodeId === c.nodeId && e.path === c.path);
        if (existing) existing.after = c.after;
        else last.changes.push(c);
      }
      last.time = cmd.time;
    } else {
      this.undoStack.push(cmd);
    }
    this.redoStack = [];
    this.emit();
  }

  private snapshot(): EditorState {
    const undo = this.undoStack[this.undoStack.length - 1];
    const redo = this.redoStack[this.redoStack.length - 1];
    return {
      doc: this.doc,
      canUndo: !!undo,
      canRedo: !!redo,
      ...(undo ? { undoLabel: undo.label } : {}),
      ...(redo ? { redoLabel: redo.label } : {}),
      version: this.version,
    };
  }

  private emit(): void {
    this.version++;
    this.state = this.snapshot();
    for (const l of this.listeners) l(this.state);
  }
}

export function createEditor(doc: CompositionDocument, opts?: { coalesceMs?: number }): Editor {
  return new Editor(doc, opts);
}

function applyChanges(doc: CompositionDocument, changes: Change[], side: 'before' | 'after'): CompositionDocument {
  const nodes = { ...doc.nodes };
  const ordered = side === 'before' ? [...changes].reverse() : changes;
  let fields: Record<string, unknown> | undefined;
  for (const c of ordered) {
    if (c.nodeId === DOCUMENT_CHANGE) {
      const v = side === 'before' ? c.before : c.after;
      fields ??= {};
      fields[c.path] = v;
      continue;
    }
    if (c.path === '') {
      // Whole-node add/remove (structural operations).
      const v = side === 'before' ? c.before : c.after;
      if (v === undefined) delete nodes[c.nodeId];
      else nodes[c.nodeId] = v as Node;
      continue;
    }
    let node = nodes[c.nodeId];
    if (!node) continue;
    node = setPath(node, c.path, side === 'before' ? c.before : c.after) as Node;
    // Record every path the user has touched (kept after undo: re-import treats it as user-owned).
    const edited = new Set<string>((node.meta?.edited as string[] | undefined) ?? []);
    edited.add(c.path);
    node = { ...node, meta: { ...node.meta, edited: [...edited] } } as Node;
    nodes[c.nodeId] = node;
  }
  if (fields) {
    const out = { ...doc, nodes } as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out as unknown as CompositionDocument;
  }
  return { ...doc, nodes };
}

const LABELS: Record<string, string> = {
  x: 'Move layer',
  y: 'Move layer',
  width: 'Resize layer',
  height: 'Resize layer',
  rotation: 'Rotate layer',
  opacity: 'Change opacity',
  fillOpacity: 'Change fill opacity',
  visible: 'Toggle visibility',
  blendMode: 'Change blend mode',
  name: 'Rename layer',
  'text.content': 'Edit text',
};

function describe(changes: Change[]): string {
  const first = changes[0]!.path;
  if (LABELS[first]) return LABELS[first]!;
  if (first.startsWith('text.runs')) return 'Change text style';
  return 'Edit layer';
}

const round = (v: number) => Math.round(v * 100) / 100;

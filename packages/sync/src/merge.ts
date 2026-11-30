/**
 * Photoshop re-import as a three-way merge (PLAN.md §11):
 *
 * - **base**: the document as last imported from Photoshop (never edited),
 * - **ours**: the document being edited (base + the user's changes),
 * - **theirs**: a fresh import of the changed PSD.
 *
 * Per property: changed only in Photoshop → applied; changed only by the user → kept; changed by
 * both to different values → a conflict, resolved in favour of the user's edit unless a resolution
 * says otherwise. Properties merge recursively (objects key by key, equal-length arrays item by
 * item), so a user's font size survives a text change made in Photoshop.
 *
 * Structure: Photoshop owns the tree, except that layers the user added, moved or reordered stay
 * where the user put them (when Photoshop didn't move them too). Layers deleted in Photoshop are
 * removed, unless the user edited them (kept, marked orphaned). Layers the user deleted stay
 * deleted. Unchanged images keep their asset ids (content hash), so only changed pixels are
 * re-encoded and exported.
 */
import type { Asset, CompositionDocument, Node } from '@psdc/model';
import { matchLayers, treeOrder, type MatchMethod } from './match.ts';

export type Side = 'ours' | 'theirs';

export interface Conflict {
  /** stable key: `${nodeId}:${path}` (path '' = the whole layer) */
  key: string;
  nodeId: string;
  name: string;
  /** property path inside the layer, '' for the whole layer */
  path: string;
  base: unknown;
  ours: unknown;
  theirs: unknown;
  /** which side the merged document uses */
  resolution: Side;
  kind: 'property' | 'deleted-by-you' | 'type-changed';
}

export interface ReimportReport {
  /** layers matched to the previous import, by method */
  matched: Record<MatchMethod, number>;
  /** layers Photoshop changed (changes applied, at least in part) */
  updated: string[];
  /** new layers from Photoshop */
  added: string[];
  /** layers deleted in Photoshop and removed */
  removed: string[];
  /** layers deleted in Photoshop but kept because you edited them */
  orphaned: string[];
  /** layers you deleted that stay deleted */
  keptDeleted: string[];
  conflicts: Conflict[];
  assets: { reused: string[]; added: string[]; removed: string[] };
}

export interface ReimportInput {
  /** the last import; defaults to `ours.baseline` */
  base?: CompositionDocument;
  ours: CompositionDocument;
  theirs: CompositionDocument;
  /** conflict key → side; unlisted conflicts keep the user's version */
  resolutions?: Record<string, Side>;
}

export interface ReimportResult {
  /** the merged document (unchanged nodes are the same objects as in `ours`); its `baseline` is `base` */
  doc: CompositionDocument;
  /** the new base for the next re-import: `theirs` with ids aligned to `doc` */
  base: CompositionDocument;
  report: ReimportReport;
}

const STRUCTURAL = new Set(['id', 'parent', 'children']);
const TAKE_THEIRS = new Set(['source']);

/** Marks a freshly imported document as its own baseline (call once, right after importing). */
export function withBaseline(doc: CompositionDocument): CompositionDocument {
  const { baseline, ...plain } = doc;
  return { ...plain, baseline: plain };
}

export function reimport({ base: givenBase, ours, theirs: rawTheirs, resolutions = {} }: ReimportInput): ReimportResult {
  const base = givenBase ?? ours.baseline;
  if (!base) throw new Error('reimport: no base document (pass `base` or import with withBaseline)');
  const { baseline: _ignored, ...theirs } = rawTheirs;
  const report: ReimportReport = {
    matched: { root: 0, layerId: 0, path: 0, name: 0 },
    updated: [],
    added: [],
    removed: [],
    orphaned: [],
    keptDeleted: [],
    conflicts: [],
    assets: { reused: [], added: [], removed: [] },
  };

  // ---- 1. align theirs with base: node ids and asset ids ----------------------------------------
  const match = matchLayers(base, theirs);
  for (const how of match.by.values()) report.matched[how]++;
  const taken = new Set([...Object.keys(ours.nodes), ...Object.keys(base.nodes)]);
  const idMap = new Map<string, string>();
  for (const id of treeOrder(theirs)) {
    const b = match.map.get(id);
    if (b) idMap.set(id, b);
    else {
      const fresh = unique(id, taken);
      taken.add(fresh);
      idMap.set(id, fresh);
    }
  }
  const assetMap = alignAssets(theirs, ours, base, report);
  const aligned = remapDocument(theirs, idMap, assetMap, base);

  // ---- 2. merge every node ----------------------------------------------------------------------
  const nodes: Record<string, Node> = {};
  const origin = new Map<string, 'merged' | 'theirs' | 'ours'>();
  const conflict = (c: Omit<Conflict, 'key' | 'resolution'>, fallback: Side = 'ours'): Side => {
    const key = `${c.nodeId}:${c.path}`;
    const resolution = resolutions[key] ?? fallback;
    report.conflicts.push({ ...c, key, resolution });
    return resolution;
  };

  for (const id of treeOrder(aligned)) {
    const t = aligned.nodes[id]!;
    const b = base.nodes[id];
    const o = ours.nodes[id];
    if (!b) {
      // New in Photoshop.
      nodes[id] = t;
      origin.set(id, 'theirs');
      if (id !== aligned.root) report.added.push(id);
      continue;
    }
    const upstreamChanged = !equalContent(b, t);
    if (upstreamChanged && id !== aligned.root) report.updated.push(id);
    if (!o) {
      // You deleted it. Photoshop changes to it are a conflict; the default keeps it deleted.
      if (upstreamChanged) {
        const side = conflict({ nodeId: id, name: t.name, path: '', base: b, ours: undefined, theirs: t, kind: 'deleted-by-you' });
        if (side === 'theirs') {
          nodes[id] = t;
          origin.set(id, 'theirs');
          continue;
        }
      }
      report.keptDeleted.push(id);
      continue;
    }
    if (b.type !== t.type || o.type !== b.type) {
      // Photoshop changed the layer kind (e.g. text rasterized): whole-layer choice.
      const oursChanged = !equalContent(b, o);
      if (!oursChanged) nodes[id] = withStructure(t, o);
      else if (!upstreamChanged) nodes[id] = o;
      else {
        const side = conflict({ nodeId: id, name: o.name, path: '', base: b, ours: o, theirs: t, kind: 'type-changed' });
        nodes[id] = side === 'theirs' ? withStructure(t, o) : o;
      }
      origin.set(id, 'merged');
      continue;
    }
    const merged = mergeNode(b, o, t, (path, bv, ov, tv) =>
      conflict({ nodeId: id, name: o.name, path, base: bv, ours: ov, theirs: tv, kind: 'property' }),
    );
    nodes[id] = merged;
    origin.set(id, 'merged');
  }

  // Your additions (duplicates, code layers, new groups) are kept.
  for (const id of treeOrder(ours)) {
    if (base.nodes[id] || nodes[id]) continue;
    nodes[id] = ours.nodes[id]!;
    origin.set(id, 'ours');
  }

  // Deleted in Photoshop: removed, unless you edited the layer.
  for (const id of treeOrder(base)) {
    if (aligned.nodes[id] || id === base.root) continue;
    const o = ours.nodes[id];
    if (!o) continue;
    if (!equalContent(base.nodes[id]!, o)) {
      nodes[id] = { ...o, meta: { ...o.meta, orphaned: true } } as Node;
      origin.set(id, 'ours');
      report.orphaned.push(id);
    } else report.removed.push(id);
  }

  // ---- 3. structure -----------------------------------------------------------------------------
  const parentOf = new Map<string, string | null>();
  const present = (id: string | null | undefined): id is string => !!id && !!nodes[id] && 'children' in nodes[id]!;
  const nearest = (doc: CompositionDocument, id: string | null): string => {
    let p = id;
    while (p && !present(p)) p = doc.nodes[p]?.parent ?? null;
    return p ?? aligned.root;
  };
  for (const id of Object.keys(nodes)) {
    if (id === aligned.root) {
      parentOf.set(id, null);
      continue;
    }
    const how = origin.get(id);
    const t = aligned.nodes[id];
    const o = ours.nodes[id];
    const b = base.nodes[id];
    if (how === 'ours' || !t) parentOf.set(id, nearest(ours, o?.parent ?? null));
    else if (how === 'merged' && o && b && o.parent !== b.parent && t.parent === b.parent && present(o.parent)) parentOf.set(id, o.parent);
    else parentOf.set(id, nearest(aligned, t.parent));
  }
  const members = new Map<string, string[]>();
  for (const [id, p] of parentOf) if (p) members.set(p, [...(members.get(p) ?? []), id]);

  for (const [pid, ids] of members) {
    const set = new Set(ids);
    const seq = (doc: CompositionDocument) => {
      const n = doc.nodes[pid];
      return n && 'children' in n ? n.children.filter((c) => set.has(c)) : [];
    };
    const theirsSeq = seq(aligned);
    const oursSeq = seq(ours);
    const baseSeq = seq(base);
    // Did Photoshop reorder the layers both versions share?
    const shared = new Set(theirsSeq.filter((c) => baseSeq.includes(c)));
    const reordered = !sameOrder(baseSeq.filter((c) => shared.has(c)), theirsSeq.filter((c) => shared.has(c)));
    const order = reordered ? [...theirsSeq] : [...oursSeq];
    const placeAfterPredecessor = (id: string, source: string[]) => {
      const i = source.indexOf(id);
      for (let k = i - 1; k >= 0; k--) {
        const at = order.indexOf(source[k]!);
        if (at >= 0) {
          order.splice(at + 1, 0, id);
          return;
        }
      }
      order.unshift(id);
    };
    for (const id of theirsSeq) if (!order.includes(id)) placeAfterPredecessor(id, theirsSeq);
    for (const id of oursSeq) if (!order.includes(id)) placeAfterPredecessor(id, oursSeq);
    for (const id of ids) if (!order.includes(id)) order.push(id);
    const n = nodes[pid] as Node & { children: string[] };
    if (!sameOrder(n.children, order)) nodes[pid] = { ...n, children: order } as Node;
  }
  for (const [id, p] of parentOf) {
    const n = nodes[id]!;
    if ('children' in n && !members.has(id) && n.children.length) nodes[id] = { ...n, children: [] } as Node;
    if (n.parent !== p) nodes[id] = { ...nodes[id]!, parent: p } as Node;
  }
  // A clipped layer needs a non-clipped layer below it in the same parent.
  for (const n of Object.values(nodes)) {
    if (!('children' in n)) continue;
    let hasBase = false;
    for (const c of n.children) {
      const child = nodes[c]!;
      if (!child.clipped) hasBase = true;
      else if (!hasBase) nodes[c] = { ...child, clipped: false } as Node;
    }
  }
  // Keep the user's node objects when nothing changed (minimal undo step, React-friendly).
  for (const [id, n] of Object.entries(nodes)) {
    const o = ours.nodes[id];
    if (o && o !== n && equal(o, n)) nodes[id] = o;
  }

  // ---- 4. document level --------------------------------------------------------------------------
  const assets = mergeAssets(ours, base, aligned, nodes, report);
  const doc: CompositionDocument = {
    ...ours,
    width: pick(base.width, ours.width, aligned.width),
    height: pick(base.height, ours.height, aligned.height),
    sources: aligned.sources,
    warnings: aligned.warnings,
    nodes,
    assets,
    baseline: aligned,
  };
  return { doc, base: aligned, report };
}

// ---------------------------------------------------------------------------------------------
// Property merge
// ---------------------------------------------------------------------------------------------

type OnConflict = (path: string, base: unknown, ours: unknown, theirs: unknown) => Side;

function mergeNode(b: Node, o: Node, t: Node, onConflict: OnConflict): Node {
  const out: Record<string, unknown> = {};
  const B = b as unknown as Record<string, unknown>;
  const O = o as unknown as Record<string, unknown>;
  const T = t as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(O), ...Object.keys(T)])) {
    let v: unknown;
    if (STRUCTURAL.has(k)) v = O[k];
    else if (TAKE_THEIRS.has(k)) v = T[k];
    else v = merge3(k, B[k], O[k], T[k], onConflict);
    if (v !== undefined) out[k] = v;
  }
  return out as unknown as Node;
}

export function merge3(path: string, b: unknown, o: unknown, t: unknown, onConflict: OnConflict): unknown {
  if (equal(o, b)) return t;
  if (equal(t, b) || equal(o, t)) return o;
  if (isRecord(b) && isRecord(o) && isRecord(t)) {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) {
      const v = merge3(`${path}.${k}`, b[k], o[k], t[k], onConflict);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(b) && Array.isArray(o) && Array.isArray(t) && b.length === o.length && o.length === t.length) {
    return o.map((ov, i) => merge3(`${path}.${i}`, b[i], ov, t[i], onConflict));
  }
  return onConflict(path, b, o, t) === 'theirs' ? t : o;
}

/** Layer content without the structural fields and import bookkeeping. */
function equalContent(a: Node, b: Node): boolean {
  const strip = (n: Node) => {
    const { id, parent, children, source, meta, ...rest } = n as Node & { children?: string[] };
    const { edited, orphaned, ...m } = (meta ?? {}) as Record<string, unknown>;
    return { ...rest, meta: m };
  };
  return equal(strip(a), strip(b));
}

function withStructure(t: Node, o: Node): Node {
  const n = { ...t, parent: o.parent } as Node;
  return n;
}

function pick<T>(b: T, o: T, t: T): T {
  return equal(o, b) ? t : o;
}

// ---------------------------------------------------------------------------------------------
// Ids and assets
// ---------------------------------------------------------------------------------------------

function unique(id: string, taken: Set<string>): string {
  if (!taken.has(id)) return id;
  for (let i = 2; ; i++) if (!taken.has(`${id}-${i}`)) return `${id}-${i}`;
}

/** theirs asset id → id to use: unchanged pixels keep the existing id (no re-encode, no re-export). */
function alignAssets(theirs: CompositionDocument, ours: CompositionDocument, base: CompositionDocument, report: ReimportReport): Map<string, string> {
  const map = new Map<string, string>();
  const byHash = new Map<string, string>();
  for (const doc of [base, ours])
    for (const [id, a] of Object.entries(doc.assets)) if (a.kind !== 'font' && a.hash && !byHash.has(`${a.kind}|${a.hash}`)) byHash.set(`${a.kind}|${a.hash}`, id);
  const taken = new Set([...Object.keys(ours.assets), ...Object.keys(base.assets)]);
  const referenced = referencedAssets(theirs.nodes);
  for (const [id, a] of Object.entries(theirs.assets)) {
    if (a.kind === 'font') {
      map.set(id, id); // id is the PostScript name; your font resolution (url/provider) is kept
      continue;
    }
    const same = a.hash ? byHash.get(`${a.kind}|${a.hash}`) : undefined;
    if (same) {
      map.set(id, same);
      report.assets.reused.push(same);
    } else if (!referenced.has(id)) {
      map.set(id, id); // document-level images (the composite) replace the old ones
    } else {
      const fresh = unique(id, taken);
      taken.add(fresh);
      map.set(id, fresh);
      report.assets.added.push(fresh);
    }
  }
  return map;
}

function remapDocument(theirs: CompositionDocument, ids: Map<string, string>, assets: Map<string, string>, base: CompositionDocument): CompositionDocument {
  const nodes: Record<string, Node> = {};
  for (const [id, n] of Object.entries(theirs.nodes)) {
    const nid = ids.get(id) ?? id;
    const copy = mapAssetRefs({ ...n, id: nid, parent: n.parent === null ? null : (ids.get(n.parent) ?? n.parent) } as Node, assets) as Node & { children?: string[] };
    if (copy.children) copy.children = copy.children.map((c) => ids.get(c) ?? c);
    nodes[nid] = copy;
  }
  const outAssets: Record<string, Asset> = {};
  for (const [id, a] of Object.entries(theirs.assets)) outAssets[assets.get(id) ?? id] = a;
  return { ...theirs, id: base.id, root: ids.get(theirs.root) ?? theirs.root, nodes, assets: outAssets };
}

function mergeAssets(ours: CompositionDocument, base: CompositionDocument, aligned: CompositionDocument, nodes: Record<string, Node>, report: ReimportReport): Record<string, Asset> {
  const used = referencedAssets(nodes);
  const out: Record<string, Asset> = { ...ours.assets };
  for (const [id, a] of Object.entries(aligned.assets)) {
    const mine = ours.assets[id];
    if (mine && a.kind === 'font' && mine.kind === 'font') continue; // keep your font resolution
    if (mine && mine.kind !== 'font' && a.kind !== 'font' && mine.hash === a.hash) continue; // same object, no re-encode
    out[id] = a;
  }
  // Images that came from Photoshop and nothing uses any more.
  for (const id of Object.keys(out)) {
    const a = out[id]!;
    if (a.kind === 'font' || used.has(id)) continue;
    const fromPsd = id in base.assets || id in aligned.assets;
    const docLevel = id in aligned.assets && !referencedAssets(aligned.nodes).has(id);
    if (fromPsd && !docLevel) {
      delete out[id];
      report.assets.removed.push(id);
    }
  }
  return out;
}

const ASSET_KEY = /assetid$/i;

function referencedAssets(nodes: Record<string, Node>): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isRecord(v))
      for (const [k, x] of Object.entries(v)) {
        if (ASSET_KEY.test(k) && typeof x === 'string') out.add(x);
        else walk(x);
      }
  };
  for (const n of Object.values(nodes)) walk(n);
  return out;
}

function mapAssetRefs<T>(v: T, map: Map<string, string>): T {
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const y = mapAssetRefs(x, map);
      if (y !== x) changed = true;
      return y;
    });
    return (changed ? out : v) as T;
  }
  if (!isRecord(v)) return v;
  let out: Record<string, unknown> | undefined;
  for (const [k, x] of Object.entries(v)) {
    const y = ASSET_KEY.test(k) && typeof x === 'string' ? (map.get(x) ?? x) : mapAssetRefs(x, map);
    if (y !== x) (out ??= { ...v })[k] = y;
  }
  return (out ?? v) as T;
}

// ---------------------------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Structural equality; `undefined` members count as absent. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.byteLength !== b.byteLength) return false;
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return x.every((v, i) => v === y[i]);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => equal(v, (b as unknown[])[i]));
  const A = a as Record<string, unknown>;
  const B = b as Record<string, unknown>;
  const ka = Object.keys(A).filter((k) => A[k] !== undefined);
  const kb = Object.keys(B).filter((k) => B[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => equal(A[k], B[k]));
}

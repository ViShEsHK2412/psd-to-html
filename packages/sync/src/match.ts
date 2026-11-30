/**
 * Layer matching between two imports of the same Photoshop document (PLAN.md §11).
 *
 * 1. Photoshop layer id (`lyid`): stable for a layer across saves, survives renames and moves.
 * 2. Layer path + type (files written without ids, or ids that changed).
 * 3. Name + type, when exactly one unmatched candidate is left (a renamed parent group).
 *
 * The stages run in that order and never reuse a base layer, so a duplicated layer (Photoshop gives
 * the copy a new id) is matched once and the copy is reported as new.
 */
import type { CompositionDocument, Node } from '@psdc/model';

export type MatchMethod = 'root' | 'layerId' | 'path' | 'name';

export interface LayerMatch {
  /** theirs node id → base node id */
  map: Map<string, string>;
  by: Map<string, MatchMethod>;
}

const psdRef = (n: Node) => (n.source?.kind === 'psd' ? n.source : undefined);
const pathKey = (n: Node) => {
  const s = psdRef(n);
  return s ? `${n.type}|${s.path.join('\u0000')}` : undefined;
};

/** Node ids in tree order (parents before children, bottom to top). */
export function treeOrder(doc: CompositionDocument): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    const n = doc.nodes[id];
    if (!n) return;
    out.push(id);
    if ('children' in n) for (const c of n.children) visit(c);
  };
  visit(doc.root);
  return out;
}

export function matchLayers(base: CompositionDocument, theirs: CompositionDocument): LayerMatch {
  const map = new Map<string, string>();
  const by = new Map<string, MatchMethod>();
  const used = new Set<string>();
  const link = (t: string, b: string, how: MatchMethod) => {
    map.set(t, b);
    by.set(t, how);
    used.add(b);
  };
  link(theirs.root, base.root, 'root');

  const baseOrder = treeOrder(base).filter((id) => id !== base.root);
  const theirsOrder = treeOrder(theirs).filter((id) => id !== theirs.root);

  // 1. layer id (only ids that are unique on both sides)
  const countIds = (doc: CompositionDocument, ids: string[]) => {
    const m = new Map<number, string[]>();
    for (const id of ids) {
      const lid = psdRef(doc.nodes[id]!)?.layerId;
      if (lid !== undefined) m.set(lid, [...(m.get(lid) ?? []), id]);
    }
    return m;
  };
  const baseIds = countIds(base, baseOrder);
  const theirsIds = countIds(theirs, theirsOrder);
  for (const [lid, ts] of theirsIds) {
    const bs = baseIds.get(lid);
    if (ts.length === 1 && bs?.length === 1) link(ts[0]!, bs[0]!, 'layerId');
  }

  // 2. path + type, in order of appearance
  const byPath = new Map<string, string[]>();
  for (const id of baseOrder) {
    if (used.has(id)) continue;
    const k = pathKey(base.nodes[id]!);
    if (k) byPath.set(k, [...(byPath.get(k) ?? []), id]);
  }
  for (const id of theirsOrder) {
    if (map.has(id)) continue;
    const k = pathKey(theirs.nodes[id]!);
    const list = k ? byPath.get(k) : undefined;
    const b = list?.find((x) => !used.has(x));
    if (b) link(id, b, 'path');
  }

  // 3. name + type, unique among what is left
  const left = new Map<string, string[]>();
  for (const id of baseOrder) {
    const n = base.nodes[id]!;
    if (used.has(id) || !psdRef(n)) continue;
    const k = `${n.type}|${n.name}`;
    left.set(k, [...(left.get(k) ?? []), id]);
  }
  const theirsLeft = new Map<string, string[]>();
  for (const id of theirsOrder) {
    const n = theirs.nodes[id]!;
    if (map.has(id) || !psdRef(n)) continue;
    const k = `${n.type}|${n.name}`;
    theirsLeft.set(k, [...(theirsLeft.get(k) ?? []), id]);
  }
  for (const [k, ts] of theirsLeft) {
    const bs = left.get(k);
    if (ts.length === 1 && bs?.length === 1) link(ts[0]!, bs[0]!, 'name');
  }
  return { map, by };
}

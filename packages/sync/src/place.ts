/**
 * Placing documents into documents (Phase 8.2), Photoshop's "Place Embedded" for PSDs and projects.
 *
 * A placed document becomes a group (its root, retyped) whose node, asset and source ids all carry
 * a prefix, so the same file can be placed any number of times without collisions. The group keeps
 * its own baseline (`doc.placedBaselines[groupId]`), so "Update from PSD" runs the same three-way
 * merge as for an opened PSD, on just that group: your edits inside it are kept, Photoshop's changes
 * come in, and the result is grafted back in place.
 */
import { slugify, type CompositionDocument, type GroupNode, type ImageAsset, type ImageNode, type Node, type Placement } from '@psdc/model';
import { reimport, type ReimportResult, type Side } from './merge.ts';

// Strings under these keys are names and content, never ids.
const NOT_IDS = new Set(['type', 'kind', 'strategy', 'primitive', 'blendMode', 'runtime', 'mime', 'name', 'text', 'code', 'path', 'css', 'family', 'postScriptName', 'fileName', 'url', 'entry', 'label']);

function remap(value: unknown, ids: ReadonlySet<string>, prefix: string, key = ''): unknown {
  if (typeof value === 'string') return ids.has(value) && !NOT_IDS.has(key) ? prefix + value : value;
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) return value; // pixels: shared, never copied
  if (Array.isArray(value)) return key === 'path' ? value : value.map((v) => remap(v, ids, prefix, key === 'children' ? 'children' : ''));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = remap(v, ids, prefix, k);
  return out;
}

const idsOf = (...docs: (CompositionDocument | undefined)[]) =>
  new Set(docs.flatMap((d) => (d ? [...Object.keys(d.nodes), ...Object.keys(d.assets), ...Object.keys(d.sources)] : [])));

/**
 * Prefixes every node, asset and source id of a document (and every reference to them). Pixel
 * buffers are shared; asset export paths get the prefix too, so exported files never collide.
 */
export function prefixDocument(doc: CompositionDocument, prefix: string, ids: ReadonlySet<string> = idsOf(doc)): CompositionDocument {
  const { baseline: _b, placedBaselines: _p, ...plain } = doc;
  const rekey = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [ids.has(k) ? prefix + k : k, remap(v, ids, prefix) as T]));
  const assets = rekey(plain.assets);
  for (const [k, a] of Object.entries(assets)) {
    if (a.kind !== 'font' && a.path) assets[k] = { ...a, path: a.path.replace(/([^/]+)$/, `${prefix}$1`) };
  }
  return { ...plain, root: prefix + plain.root, nodes: rekey(plain.nodes), assets, sources: rekey(plain.sources) };
}

/** Every id in the subtree under `id`, including `id`. */
export function subtree(doc: CompositionDocument, id: string): string[] {
  const out: string[] = [];
  const walk = (n: string) => {
    out.push(n);
    const node = doc.nodes[n];
    if (node && 'children' in node) node.children.forEach(walk);
  };
  walk(id);
  return out;
}

function freePrefix(host: CompositionDocument): string {
  const used = new Set(Object.values(host.nodes).flatMap((n) => (n.type === 'group' && n.placement ? [n.placement.prefix] : [])));
  const keys = [...Object.keys(host.nodes), ...Object.keys(host.assets), ...Object.keys(host.sources)];
  for (let i = 1; ; i++) {
    const p = `p${i}-`;
    if (!used.has(p) && !keys.some((k) => k.startsWith(p))) return p;
  }
}

/** Where a new layer goes: above the selected layer in its parent, else on top of the root. */
export interface PlaceTarget {
  parent?: string;
  /** index in the parent's children (children are bottom-most first); default: on top */
  index?: number;
}

function insert(host: CompositionDocument, nodes: Record<string, Node>, id: string, target: PlaceTarget): Record<string, Node> {
  const parentId = target.parent && host.nodes[target.parent] && 'children' in host.nodes[target.parent]! ? target.parent : host.root;
  const parent = host.nodes[parentId] as Node & { children: string[] };
  const children = [...parent.children];
  children.splice(Math.min(target.index ?? children.length, children.length), 0, id);
  nodes[id] = { ...nodes[id]!, parent: parentId };
  nodes[parentId] = { ...parent, children } as Node;
  return nodes;
}

/**
 * Places `placed` into `host` as a group, centred on the canvas unless `x`/`y` are given (positions
 * are relative to the target parent). `baseline` is the import the placed document came from (for a
 * fresh PSD: itself, before any PhotoCraft renders); without it the group can't be updated.
 * Returns the new document and the group's id.
 */
export function placeDocument(
  host: CompositionDocument,
  placed: CompositionDocument,
  opts: { fileName: string; name?: string; baseline?: CompositionDocument; target?: PlaceTarget; x?: number; y?: number },
): { doc: CompositionDocument; groupId: string } {
  const prefix = freePrefix(host);
  const ids = idsOf(placed, opts.baseline);
  const p = prefixDocument(placed, prefix, ids);
  const groupId = p.root;
  const root = p.nodes[groupId]!;
  const { background: _bg, ...rootProps } = root as Node & { background?: unknown };
  const placement: Placement = { fileName: opts.fileName, prefix };
  const group: GroupNode = {
    ...(rootProps as Omit<GroupNode, 'type'>),
    type: 'group',
    name: opts.name ?? opts.fileName.replace(/\.(psd|psb)$/i, ''),
    parent: host.root,
    x: opts.x ?? Math.round((host.width - p.width) / 2),
    y: opts.y ?? Math.round((host.height - p.height) / 2),
    width: p.width,
    height: p.height,
    children: (root as Node & { children: string[] }).children,
    placement,
    source: { kind: 'user' },
  };
  const nodes = insert(host, { ...host.nodes, ...p.nodes, [groupId]: group }, groupId, opts.target ?? {});
  // The placed file's flattened composite is only used to compare a whole document: drop it.
  const { [`${prefix}composite`]: _composite, ...assets } = p.assets;
  const doc: CompositionDocument = {
    ...host,
    nodes,
    assets: { ...host.assets, ...assets },
    sources: { ...host.sources, ...p.sources },
  };
  if (opts.baseline) doc.placedBaselines = { ...host.placedBaselines, [groupId]: prefixDocument(opts.baseline, prefix, ids) };
  return { doc, groupId };
}

/** The placed group a layer belongs to (the nearest one up its ancestors, itself included). */
export function placedGroupOf(doc: CompositionDocument, id: string | undefined): GroupNode | undefined {
  for (let n = id ? doc.nodes[id] : undefined; n; n = n.parent ? doc.nodes[n.parent] : undefined) {
    if (n.type === 'group' && n.placement && doc.placedBaselines?.[n.id]) return n;
  }
  return undefined;
}

/** Placed groups that can be updated (they have a baseline), top of the tree first. */
export function placedGroups(doc: CompositionDocument): GroupNode[] {
  return Object.values(doc.nodes).filter((n): n is GroupNode => n.type === 'group' && !!n.placement && !!doc.placedBaselines?.[n.id]);
}

/** The placed group as a document of its own (its subtree, the group as the root), for merging. */
function extract(host: CompositionDocument, group: GroupNode, base: CompositionDocument): CompositionDocument {
  const prefix = group.placement!.prefix;
  const nodes: Record<string, Node> = {};
  for (const id of subtree(host, group.id)) nodes[id] = host.nodes[id]!;
  const { placement: _p, ...props } = group;
  nodes[group.id] = { ...props, ...{ type: 'stage' as const }, parent: null, x: 0, y: 0, width: base.width, height: base.height, name: base.nodes[base.root]?.name ?? group.name } as Node;
  const pick = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => k.startsWith(prefix)));
  return { ...base, root: group.id, nodes, assets: pick(host.assets), sources: pick(host.sources), warnings: [], baseline: undefined };
}

export interface PlacedUpdate {
  /** the host document with the group updated */
  doc: CompositionDocument;
  /** the merge, on the group alone (its report and conflicts) */
  result: ReimportResult;
}

/**
 * Updates a placed group from a newer import of its PSD: a three-way merge (the group's baseline ·
 * the group as edited · the new import), grafted back into `host`. The group keeps its own position,
 * name, opacity and other properties; its size follows the PSD.
 */
export function updatePlaced(host: CompositionDocument, groupId: string, theirsRaw: CompositionDocument, resolutions: Record<string, Side> = {}): PlacedUpdate {
  const group = host.nodes[groupId];
  const base = host.placedBaselines?.[groupId];
  if (!group || group.type !== 'group' || !group.placement || !base) throw new Error(`${groupId} is not a placed PSD`);
  const prefix = group.placement.prefix;
  const theirs = prefixDocument(theirsRaw, prefix);
  if (theirs.root !== groupId) theirs.root = groupId; // a project placed from another root id
  const result = reimport({ base, ours: extract(host, group, base), theirs, resolutions });
  const merged = result.doc;

  const nodes: Record<string, Node> = { ...host.nodes };
  for (const id of subtree(host, groupId)) delete nodes[id];
  for (const [id, n] of Object.entries(merged.nodes)) if (id !== merged.root) nodes[id] = n.parent === merged.root && merged.root !== groupId ? { ...n, parent: groupId } : n;
  const mergedRoot = merged.nodes[merged.root] as Node & { children: string[] };
  const sameKids = mergedRoot.children.length === group.children.length && mergedRoot.children.every((c, i) => c === group.children[i]);
  nodes[groupId] = sameKids && merged.width === group.width && merged.height === group.height ? group : { ...group, children: mergedRoot.children, width: merged.width, height: merged.height };

  const drop = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith(prefix)));
  const { [`${prefix}composite`]: _c, ...mergedAssets } = merged.assets;
  const doc: CompositionDocument = {
    ...host,
    nodes,
    assets: { ...drop(host.assets), ...mergedAssets },
    sources: { ...drop(host.sources), ...merged.sources },
    placedBaselines: { ...host.placedBaselines, [groupId]: result.base },
  };
  return { doc, result };
}

/**
 * Places pixels as an image layer, centred, scaled down to fit the canvas when larger (Photoshop's
 * "Resize image during place"). The pixels are the asset at full resolution.
 */
export function placeImage(
  host: CompositionDocument,
  image: { name: string; width: number; height: number; rgba: Uint8ClampedArray },
  target: PlaceTarget = {},
): { doc: CompositionDocument; nodeId: string } {
  const base = slugify(image.name.replace(/\.[a-z0-9]+$/i, '')) || 'image';
  let n = 1;
  while (host.nodes[`placed-${base}-${n}`] || host.assets[`placed-${base}-${n}-img`]) n++;
  const nodeId = `placed-${base}-${n}`;
  const assetId = `${nodeId}-img`;
  const fit = Math.min(1, host.width / image.width, host.height / image.height);
  const width = Math.round(image.width * fit * 100) / 100;
  const height = Math.round(image.height * fit * 100) / 100;
  const asset: ImageAsset = { kind: 'image', path: `assets/images/${nodeId}.png`, mime: 'image/png', width: image.width, height: image.height, rgba: image.rgba };
  const node: ImageNode = {
    id: nodeId,
    name: image.name.replace(/\.[a-z0-9]+$/i, ''),
    parent: host.root,
    type: 'image',
    assetId,
    x: Math.round((host.width - width) / 2),
    y: Math.round((host.height - height) / 2),
    width,
    height,
    rotation: 0,
    opacity: 1,
    fillOpacity: 1,
    visible: true,
    locked: false,
    blendMode: 'normal',
    clipped: false,
    effects: [],
    render: { strategy: 'native', reasons: [] },
    source: { kind: 'user' },
  };
  const nodes = insert(host, { ...host.nodes, [nodeId]: node }, nodeId, target);
  return { doc: { ...host, nodes, assets: { ...host.assets, [assetId]: asset } }, nodeId };
}

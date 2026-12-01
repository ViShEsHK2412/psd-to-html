import {
  SCHEMA_VERSION,
  type CompositionDocument,
  type ContainerNode,
  type Node,
  type NodeBase,
  type StageNode,
} from './types.ts';

/** Default values shared by every node; callers spread their own fields over this. */
export function nodeDefaults(): Omit<NodeBase, 'id' | 'name' | 'parent'> {
  return {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    opacity: 1,
    fillOpacity: 1,
    visible: true,
    locked: false,
    blendMode: 'normal',
    clipped: false,
    effects: [],
    render: { strategy: 'native', reasons: [] },
  };
}

export function createDocument(opts: { id?: string; name: string; width: number; height: number }): CompositionDocument {
  const stage: StageNode = {
    ...nodeDefaults(),
    id: 'stage',
    name: opts.name,
    type: 'stage',
    parent: null,
    width: opts.width,
    height: opts.height,
    children: [],
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    id: opts.id ?? 'doc',
    name: opts.name,
    width: opts.width,
    height: opts.height,
    root: stage.id,
    nodes: { [stage.id]: stage },
    assets: {},
    sources: {},
    warnings: [],
  };
}

export function isContainer(node: Node): node is ContainerNode {
  return node.type === 'stage' || node.type === 'group';
}

export function getNode(doc: CompositionDocument, id: string): Node {
  const node = doc.nodes[id];
  if (!node) throw new Error(`Node not found: ${id}`);
  return node;
}

export function childrenOf(doc: CompositionDocument, id: string): Node[] {
  const node = getNode(doc, id);
  return isContainer(node) ? node.children.map((c) => getNode(doc, c)) : [];
}

/** Appends `node` as the top-most child of `parentId`. */
export function appendChild(doc: CompositionDocument, parentId: string, node: Node): void {
  const parent = getNode(doc, parentId);
  if (!isContainer(parent)) throw new Error(`Node ${parentId} cannot have children`);
  if (doc.nodes[node.id]) throw new Error(`Duplicate node id: ${node.id}`);
  node.parent = parentId;
  doc.nodes[node.id] = node;
  parent.children.push(node.id);
}

/** Depth-first walk in paint order (bottom-most first). Return false from `visit` to skip a subtree. */
export function walk(
  doc: CompositionDocument,
  visit: (node: Node, depth: number) => boolean | void,
  startId: string = doc.root,
  depth = 0,
): void {
  const node = getNode(doc, startId);
  if (visit(node, depth) === false) return;
  if (isContainer(node)) for (const c of node.children) walk(doc, visit, c, depth + 1);
}

/** Absolute (document-space) offset of a node's top-left corner, ignoring transforms. */
export function absolutePosition(doc: CompositionDocument, id: string): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: Node | undefined = getNode(doc, id);
  while (cur) {
    x += cur.x;
    y += cur.y;
    cur = cur.parent ? doc.nodes[cur.parent] : undefined;
  }
  return { x, y };
}

/** Structural validation. Returns a list of problems (empty = valid). */
export function validateDocument(doc: CompositionDocument): string[] {
  const problems: string[] = [];
  if (doc.schemaVersion !== SCHEMA_VERSION) problems.push(`Unsupported schemaVersion ${doc.schemaVersion}`);
  const root = doc.nodes[doc.root];
  if (!root) problems.push(`Root node ${doc.root} missing`);
  else if (root.type !== 'stage') problems.push('Root node must be a stage');

  const seen = new Set<string>();
  for (const [id, node] of Object.entries(doc.nodes)) {
    if (node.id !== id) problems.push(`Node key ${id} does not match node.id ${node.id}`);
    if (id !== doc.root) {
      if (!node.parent || !doc.nodes[node.parent]) problems.push(`Node ${id} has missing parent ${node.parent}`);
      else {
        const parent = doc.nodes[node.parent]!;
        if (!isContainer(parent) || !parent.children.includes(id))
          problems.push(`Node ${id} is not listed in its parent's children`);
      }
    }
    if (isContainer(node)) {
      for (const c of node.children) {
        if (!doc.nodes[c]) problems.push(`Node ${id} references missing child ${c}`);
        if (seen.has(c)) problems.push(`Node ${c} appears in more than one children list`);
        seen.add(c);
      }
    }
    if (!(node.opacity >= 0 && node.opacity <= 1)) problems.push(`Node ${id} has invalid opacity ${node.opacity}`);
    if (node.type === 'image' && !doc.assets[node.assetId]) problems.push(`Image ${id} references missing asset ${node.assetId}`);
    if (node.render.assetId && !doc.assets[node.render.assetId])
      problems.push(`Node ${id} render references missing asset ${node.render.assetId}`);
  }
  return problems;
}

/** JSON-safe copy of a document: drops binary asset payloads. */
export function serializeDocument(doc: CompositionDocument): string {
  return JSON.stringify(
    doc,
    (key, value) => (key === 'data' || key === 'rgba' || key === 'baseline' || key === 'placedBaselines' ? undefined : value),
    2,
  );
}

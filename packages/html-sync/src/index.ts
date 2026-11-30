/**
 * HTML source → composition model synchronization.
 *
 * The HTML editor shows the emitted markup, where every layer element carries `data-node`.
 * Editing it maps back onto the layers:
 * - text content of a text layer (`<br>` = line break) → text.content
 * - element name (e.g. <p> → <h2>, <div> → <section>) → node.tag (allow-listed, emit-web ALLOWED_TAGS)
 * - id, title, role, aria-*, data-*, lang, dir, alt, href, target, rel, tabindex, datetime → node.attributes
 * - order of layer elements (markup order = paint order) and moving an element into another
 *   layer's element → reorder / regroup
 * - deleting a layer element → delete the layer
 *
 * Not synced (reported): new elements without data-node, inline style, class changes, text
 * inside non-text layers. Unbalanced tags block applying (with the line number), so a half-typed
 * edit never deletes layers.
 */
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { isContainer, type CompositionDocument, type Node } from '@psdc/model';
import { ALLOWED_TAGS } from '@psdc/emit-web';

type El = DefaultTreeAdapterMap['element'];
type ChildNode = DefaultTreeAdapterMap['childNode'];

export interface HtmlIssue {
  line: number;
  message: string;
}

export interface HtmlSyncPlan {
  /** layers to delete (top-level ids; children go with them) */
  deletes: string[];
  /** exact child order per parent (paint order, bottom first), parents first */
  arrange: { parent: string; ordered: string[] }[];
  /** property patches per layer */
  edits: { nodeId: string; patch: Record<string, unknown> }[];
  issues: HtmlIssue[];
  errors: HtmlIssue[];
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'stop', 'use', 'image']);
const USER_ATTR = /^(id|title|role|lang|dir|alt|href|target|rel|tabindex|datetime|aria-[a-z-]+|data-(?!node$)[a-z0-9-]+)$/;
/** attributes the emitter writes itself (never user data) */
const GENERATED_ATTR = new Set(['class', 'data-node', 'data-stage', 'data-code', 'src', 'width', 'height', 'viewbox', 'draggable', 'overflow', 'aria-hidden', 'xmlns', 'preserveaspectratio']);

const lineAt = (html: string, offset: number) => html.slice(0, offset).split('\n').length;

/** Tag balance check (parse5 silently repairs markup; a half-typed tag must not delete layers). */
export function checkBalance(html: string): HtmlIssue[] {
  const src = html.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  const stack: { tag: string; at: number }[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
  let m: RegExpExecArray | null;
  // Any "<" followed by a letter that the regex can't consume is an unterminated tag.
  const opens = [...src.matchAll(/<\/?[a-zA-Z]/g)].map((x) => x.index!);
  const consumed = new Set<number>();
  while ((m = re.exec(src))) {
    consumed.add(m.index);
    const tag = m[2]!.toLowerCase();
    if (m[1]) {
      const top = stack.pop();
      if (!top) return [{ line: lineAt(html, m.index), message: `Closing </${tag}> has no matching opening tag.` }];
      if (top.tag !== tag) return [{ line: lineAt(html, m.index), message: `Expected </${top.tag}> (opened on line ${lineAt(html, top.at)}) before </${tag}>.` }];
    } else if (!m[4] && !VOID.has(tag)) stack.push({ tag, at: m.index });
  }
  const bad = opens.find((i) => !consumed.has(i));
  if (bad !== undefined) return [{ line: lineAt(html, bad), message: 'This tag is not closed with ">".' }];
  if (stack.length) {
    const top = stack[stack.length - 1]!;
    return [{ line: lineAt(html, top.at), message: `<${top.tag}> is never closed.` }];
  }
  return [];
}

interface Info {
  el: El;
  parent: string | undefined;
}

function attr(el: El, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

function index(html: string, doc: CompositionDocument): { byId: Map<string, Info>; order: Map<string, string[]>; strays: El[] } {
  const frag = parseFragment(html, { sourceCodeLocationInfo: true });
  const byId = new Map<string, Info>();
  const order = new Map<string, string[]>();
  const strays: El[] = [];
  /**
   * parent: nearest layer element above; contentOf: true inside a non-group layer (its spans,
   * <br>, SVG paths are content, not strays). Layer elements are still found anywhere, so a layer
   * moved into the wrong element is reported instead of being treated as deleted.
   */
  const walk = (nodes: ChildNode[], parent: string | undefined, contentOf: boolean) => {
    for (const n of nodes) {
      if (!('tagName' in n)) continue;
      const el = n as El;
      const id = attr(el, 'data-node') ?? (attr(el, 'data-stage') !== undefined ? doc.root : undefined);
      if (id && !byId.has(id)) {
        byId.set(id, { el, parent });
        if (parent !== undefined) order.set(parent, [...(order.get(parent) ?? []), id]);
        const node = doc.nodes[id];
        walk(el.childNodes as ChildNode[], id, !!node && !isContainer(node));
      } else {
        if (!contentOf) strays.push(el);
        walk(el.childNodes as ChildNode[], parent, contentOf);
      }
    }
  };
  walk(frag.childNodes as ChildNode[], undefined, false);
  return { byId, order, strays };
}

/** Plain text of a text layer element: <br> → "\n", entities decoded, tags dropped. */
export function textOf(el: El): string {
  let out = '';
  const visit = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (n.nodeName === '#text') out += (n as DefaultTreeAdapterMap['textNode']).value;
      else if ('tagName' in n) {
        if ((n as El).tagName === 'br') out += '\n';
        else visit((n as El).childNodes as ChildNode[]);
      }
    }
  };
  visit(el.childNodes as ChildNode[]);
  return out;
}

function userAttrs(el: El): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of el.attrs) {
    const name = a.name.toLowerCase();
    if (USER_ATTR.test(name) && !GENERATED_ATTR.has(name)) out[name] = a.value;
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
const line = (el: El, html: string) => (el.sourceCodeLocation ? lineAt(html, el.sourceCodeLocation.startOffset) : 0);

/**
 * Computes the model changes implied by `edited` relative to `generated` (both emitted for `doc`,
 * with data attributes).
 */
export function syncHtml(doc: CompositionDocument, generated: string, edited: string): HtmlSyncPlan {
  const plan: HtmlSyncPlan = { deletes: [], arrange: [], edits: [], issues: [], errors: [] };
  const balance = checkBalance(edited);
  if (balance.length) {
    plan.errors = balance;
    return plan;
  }
  const gen = index(generated, doc);
  const ed = index(edited, doc);

  for (const el of ed.strays) {
    plan.issues.push({ line: line(el, edited), message: `<${el.tagName}> has no data-node, so it isn't a layer and isn't synced. Add layers in the Layers panel.` });
  }

  // Deletions: generated layers missing from the edit (top-most only; children follow).
  const deleted = new Set<string>();
  for (const id of gen.byId.keys()) {
    if (id === doc.root || ed.byId.has(id) || !doc.nodes[id]) continue;
    deleted.add(id);
  }
  plan.deletes = [...deleted].filter((id) => {
    for (let p = doc.nodes[id]?.parent; p; p = doc.nodes[p]?.parent ?? null) if (deleted.has(p)) return false;
    return true;
  });

  // Order and parents: markup order is paint order.
  const containers = [doc.root, ...Object.values(doc.nodes).filter((n) => isContainer(n) && n.id !== doc.root).map((n) => n.id)];
  for (const parent of containers) {
    const node = doc.nodes[parent];
    if (!node || !isContainer(node) || deleted.has(parent)) continue;
    const want = (ed.order.get(parent) ?? []).filter((id) => doc.nodes[id] && !deleted.has(id));
    const have = node.children.filter((id) => !deleted.has(id));
    if (want.length !== have.length || want.some((id, i) => id !== have[i])) {
      if (want.length || have.length) plan.arrange.push({ parent, ordered: want });
    }
  }
  // Layers placed inside a non-container layer's element can't be children: report.
  for (const [id, info] of ed.byId) {
    const p = info.parent ? doc.nodes[info.parent] : undefined;
    if (p && !isContainer(p)) plan.issues.push({ line: line(info.el, edited), message: `"${doc.nodes[id]?.name ?? id}" can only be moved into a group's element.` });
  }

  // Per-layer properties.
  for (const [id, info] of ed.byId) {
    const node: Node | undefined = doc.nodes[id];
    const g = gen.byId.get(id);
    if (!node || !g || id === doc.root) continue;
    const patch: Record<string, unknown> = {};
    const el = info.el;
    // Tag
    if (el.tagName !== g.el.tagName) {
      if (g.el.tagName === 'img' || g.el.tagName === 'svg') plan.issues.push({ line: line(el, edited), message: `<${g.el.tagName}> layers keep their element.` });
      else if (!ALLOWED_TAGS.has(el.tagName)) plan.issues.push({ line: line(el, edited), message: `<${el.tagName}> isn't available for layers; use one of: ${[...ALLOWED_TAGS].slice(0, 12).join(', ')}…` });
      else patch.tag = el.tagName;
    }
    // Attributes
    const ua = userAttrs(el);
    if (!same(ua, userAttrs(g.el))) patch.attributes = Object.keys(ua).length ? ua : undefined;
    if (attr(el, 'style') !== attr(g.el, 'style') && attr(el, 'style') !== undefined) plan.issues.push({ line: line(el, edited), message: 'Inline styles aren’t synced; edit the CSS tab instead.' });
    if (attr(el, 'class') !== attr(g.el, 'class')) plan.issues.push({ line: line(el, edited), message: 'Class names are generated; rename the layer or use the CSS tab instead.' });
    // Text
    if (node.type === 'text') {
      const before = textOf(g.el);
      const after = textOf(el);
      if (after !== before) {
        patch['text.content'] = after;
        // Keep run boundaries that still fit; the last run absorbs the change.
        const runs = node.text.runs;
        for (let i = 0; i < runs.length; i++) {
          const r = runs[i]!;
          const end = i === runs.length - 1 ? after.length : Math.min(r.end, after.length);
          const start = Math.min(r.start, end);
          if (start !== r.start) patch[`text.runs.${i}.start`] = start;
          if (end !== r.end) patch[`text.runs.${i}.end`] = end;
        }
      }
    }
    if (Object.keys(patch).length) plan.edits.push({ nodeId: id, patch });
  }
  return plan;
}

/** Minimal editor surface needed to apply a plan (structural ops + updates in one transaction). */
export interface PlanTarget {
  transaction(label: string, fn: () => void): void;
  remove(ids: readonly string[]): unknown;
  arrange(parent: string, ordered: readonly string[]): void;
  update(nodeId: string, patch: Record<string, unknown>): void;
  readonly document: CompositionDocument;
}

/** Applies a plan as one undo step: deletions, then order/grouping, then properties. */
export function applyHtmlPlan(editor: PlanTarget, plan: HtmlSyncPlan): number {
  if (plan.errors.length) return 0;
  let changes = 0;
  editor.transaction('Edit HTML', () => {
    if (plan.deletes.length) {
      editor.remove(plan.deletes);
      changes += plan.deletes.length;
    }
    for (const a of plan.arrange) {
      if (!editor.document.nodes[a.parent]) continue;
      editor.arrange(a.parent, a.ordered);
      changes++;
    }
    for (const e of plan.edits) {
      if (!editor.document.nodes[e.nodeId]) continue;
      editor.update(e.nodeId, e.patch);
      changes++;
    }
  });
  return changes;
}

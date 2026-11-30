/**
 * CSS source → composition model synchronization (PLAN.md §10.4).
 *
 * Diffs an edited stylesheet against the stylesheet the emitter generated for the same document:
 * only declarations the user actually changed produce edits, so an untouched stylesheet always
 * maps to zero changes.
 *
 * - Declarations with a model equivalent become property edits (left/top move the layer by the
 *   delta, width/height, opacity, mix-blend-mode, display, transform: rotate(), font-size,
 *   letter-spacing, color, background-color).
 * - Everything else becomes the layer's customCss, which the emitter writes back verbatim, so
 *   nothing the user typed is lost. A generated declaration the user deleted becomes "unset".
 * - Syntax errors, unknown selectors and unsupported constructs are reported, never thrown.
 */
import * as csstree from 'css-tree';
import type { BlendMode, Color, CompositionDocument, Node } from '@psdc/model';

export interface NodeEdit {
  nodeId: string;
  /** property path → value, ready for editor.update() */
  patch: Record<string, unknown>;
}

export interface CssIssue {
  line: number;
  message: string;
}

export interface CssSyncResult {
  edits: NodeEdit[];
  /** non-fatal notes: unknown selectors, ignored at-rules, unmappable values kept as custom CSS */
  issues: CssIssue[];
  /** syntax errors: when present, nothing should be applied */
  errors: CssIssue[];
}

export type Declarations = Map<string, string>;

interface ParsedRule {
  className: string;
  decls: Declarations;
  line: number;
}

/** Parses a stylesheet into single-class rules. Other selectors and at-rules are reported. */
export function parseRules(css: string): { rules: ParsedRule[]; issues: CssIssue[]; errors: CssIssue[] } {
  const rules: ParsedRule[] = [];
  const issues: CssIssue[] = [];
  const errors: CssIssue[] = [];
  let ast: csstree.CssNode;
  try {
    ast = csstree.parse(css, {
      positions: true,
      parseValue: false,
      parseCustomProperty: false,
      onParseError: (e: { line?: number; message: string; formattedMessage?: string }) =>
        errors.push({ line: e.line ?? 0, message: e.message }),
    });
  } catch (e) {
    errors.push({ line: 0, message: e instanceof Error ? e.message : String(e) });
    return { rules, issues, errors };
  }

  csstree.walk(ast, {
    visit: 'Atrule',
    enter(node) {
      issues.push({ line: node.loc?.start.line ?? 0, message: `@${node.name} rules are not synced to the design` });
    },
  });

  csstree.walk(ast, {
    visit: 'Rule',
    enter(rule) {
      // Rules nested in at-rules are reported above and skipped here.
      if (this.atrule) return;
      const line = rule.loc?.start.line ?? 0;
      const selector = csstree.generate(rule.prelude).trim();
      const m = /^\.([A-Za-z_][\w-]*)$/.exec(selector);
      if (!m) {
        // Structural rules the emitter writes (stage children, descendant reset) are expected.
        if (!/^\.[\w-]+( \*|\s*>\s*\*(,\s*\.[\w-]+ \.psdc-group\s*>\s*\*)?| > \.psdc-filters)$/.test(selector))
          issues.push({ line, message: `Selector "${selector}" is not a single layer class; it is kept but not synced` });
        return;
      }
      const decls: Declarations = new Map();
      if (rule.block.type === 'Block') {
        rule.block.children.forEach((d) => {
          if (d.type !== 'Declaration') return;
          const value = csstree.generate(d.value).trim() + (d.important ? ' !important' : '');
          decls.set(d.property.toLowerCase(), value);
        });
      }
      const existing = rules.find((r) => r.className === m[1]);
      if (existing) {
        // Later duplicate rules win, as in the cascade.
        for (const [k, v] of decls) existing.decls.set(k, v);
        issues.push({ line, message: `Rule ".${m[1]}" appears more than once; declarations were merged` });
      } else rules.push({ className: m[1]!, decls, line });
    },
  });
  return { rules, issues, errors };
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

const PX = /^(-?(?:\d+\.?\d*|\.\d+))px$/;
const NUM = /^(-?(?:\d+\.?\d*|\.\d+))$/;

export function parsePx(v: string): number | undefined {
  const m = PX.exec(v.trim()) ?? (v.trim() === '0' ? ['0', '0'] : null);
  return m ? Number(m[1]) : undefined;
}

export function parseNumber(v: string): number | undefined {
  const t = v.trim();
  const m = NUM.exec(t);
  if (m) return Number(m[1]);
  const p = /^(-?(?:\d+\.?\d*|\.\d+))%$/.exec(t);
  return p ? Number(p[1]) / 100 : undefined;
}

export function parseColor(v: string): Color | undefined {
  const t = v.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(t);
  if (m) {
    let h = m[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return undefined;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+%?))?\s*\)$/.exec(t);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    const c = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
    return [c.r, c.g, c.b].every((x) => x >= 0 && x <= 255) && a >= 0 && a <= 1 ? c : undefined;
  }
  if (t === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (t === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (t === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  return undefined;
}

const BLEND = new Set([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light',
  'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter',
]);

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

/**
 * Maps one changed declaration to model edits. Returns false when it has no model equivalent
 * (the caller keeps it as custom CSS).
 */
function mapDeclaration(node: Node, prop: string, before: string | undefined, after: string | undefined, patch: Record<string, unknown>): boolean {
  if (after?.endsWith('!important')) return false;
  const removed = after === undefined;
  switch (prop) {
    case 'left':
    case 'top': {
      if (removed) return false;
      const a = parsePx(after);
      const b = before === undefined ? undefined : parsePx(before);
      if (a === undefined || b === undefined) return false;
      const axis = prop === 'left' ? 'x' : 'y';
      patch[axis] = round(node[axis] + (a - b));
      return true;
    }
    case 'width':
    case 'height': {
      if (removed || node.type === 'text' || node.type === 'group') return false;
      const a = parsePx(after);
      if (a === undefined || a < 0) return false;
      patch[prop] = a;
      return true;
    }
    case 'opacity': {
      const a = removed ? 1 : parseNumber(after);
      if (a === undefined || a < 0 || a > 1) return false;
      // Image layers fold fill opacity into the emitted opacity.
      const fill = node.type === 'image' ? node.fillOpacity : 1;
      patch.opacity = round(a / (fill || 1), 4);
      return true;
    }
    case 'mix-blend-mode': {
      const a = removed ? 'normal' : after.trim();
      if (!BLEND.has(a)) return false;
      patch.blendMode = a as BlendMode;
      return true;
    }
    case 'display': {
      if (removed) {
        if (before?.trim() === 'none') patch.visible = true;
        return before?.trim() === 'none';
      }
      if (after.trim() === 'none') patch.visible = false;
      else if (before?.trim() === 'none') patch.visible = true;
      else return false;
      return true;
    }
    case 'transform': {
      if (node.type === 'text') return false; // text transforms also encode alignment shifts
      if (removed) {
        patch.rotation = 0;
        return true;
      }
      const m = /^rotate\((-?[\d.]+)deg\)$/.exec(after.trim());
      if (!m) return false;
      patch.rotation = Number(m[1]);
      return true;
    }
    case 'font-size': {
      if (node.type !== 'text' || removed) return false;
      const a = parsePx(after);
      if (a === undefined || a <= 0) return false;
      patch['text.runs.0.fontSize'] = a;
      return true;
    }
    case 'letter-spacing': {
      if (node.type !== 'text') return false;
      if (removed) {
        patch['text.runs.0.letterSpacing'] = 0;
        return true;
      }
      const m = /^(-?[\d.]+)em$/.exec(after.trim());
      if (!m) return false;
      patch['text.runs.0.letterSpacing'] = Number(m[1]);
      return true;
    }
    case 'color': {
      if (node.type !== 'text' || removed) return false;
      const c = parseColor(after);
      if (!c) return false;
      patch['text.runs.0.color'] = c;
      return true;
    }
    case 'background-color': {
      if (node.type !== 'shape' || removed || node.fill?.type === 'gradient') return false;
      const c = parseColor(after);
      if (!c) return false;
      patch.fill = { type: 'solid', color: c };
      return true;
    }
    default:
      return false;
  }
}

/**
 * Computes the model edits implied by `edited` relative to `generated` (both full stylesheets
 * produced for `doc`). `classes` maps node id → class, as returned by the emitter.
 */
export function syncCss(doc: CompositionDocument, classes: Record<string, string>, generated: string, edited: string): CssSyncResult {
  const parsedEdited = parseRules(edited);
  if (parsedEdited.errors.length) return { edits: [], issues: parsedEdited.issues, errors: parsedEdited.errors };
  const parsedGenerated = parseRules(generated);
  const issues = [...parsedEdited.issues];

  const nodeByClass = new Map<string, string>();
  for (const [id, cls] of Object.entries(classes)) nodeByClass.set(cls, id);
  const genByClass = new Map(parsedGenerated.rules.map((r) => [r.className, r.decls]));
  const editedClasses = new Set(parsedEdited.rules.map((r) => r.className));

  const edits: NodeEdit[] = [];
  const handle = (className: string, after: Declarations, line: number) => {
    const nodeId = nodeByClass.get(className);
    if (!nodeId) {
      issues.push({ line, message: `".${className}" does not match any layer; it was not applied` });
      return;
    }
    const node = doc.nodes[nodeId];
    if (!node) return;
    const before = genByClass.get(className) ?? new Map<string, string>();
    const patch: Record<string, unknown> = {};
    const custom: Record<string, string> = { ...(node.customCss ?? {}) };
    let customChanged = false;

    const props = new Set([...before.keys(), ...after.keys()]);
    for (const prop of props) {
      const b = before.get(prop);
      const a = after.get(prop);
      if (a === b) continue;
      if (mapDeclaration(node, prop, b, a, patch)) {
        // The model now carries this value; drop any stale custom override for it.
        if (prop in custom) {
          delete custom[prop];
          customChanged = true;
        }
        continue;
      }
      if (a === undefined) {
        custom[prop] = 'unset';
      } else {
        custom[prop] = a;
        if (!/^(-?[\d.]+(px|em|rem|%|deg)?|[a-z-]+|#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(a)) {
          issues.push({ line, message: `".${className}" ${prop} is kept as custom CSS (not represented in the design model)` });
        }
      }
      customChanged = true;
    }
    if (customChanged) patch.customCss = Object.keys(custom).length ? custom : undefined;
    if (Object.keys(patch).length) edits.push({ nodeId, patch });
  };

  for (const rule of parsedEdited.rules) handle(rule.className, rule.decls, rule.line);
  // A layer rule deleted entirely: every generated declaration was removed.
  for (const [className, decls] of genByClass) {
    if (!editedClasses.has(className) && nodeByClass.has(className) && decls.size) {
      issues.push({ line: 0, message: `Rule ".${className}" was removed; its generated styles are unset` });
      handle(className, new Map(), 0);
    }
  }
  return { edits, issues, errors: [] };
}

const round = (v: number, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

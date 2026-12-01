import { describe, expect, it } from 'vitest';
import { importPsd } from '@psdc/import-psd';
import { emitDocument } from '@psdc/emit-web';
import { createEditor } from '@psdc/editor-core';
import type { CompositionDocument, TextNode } from '@psdc/model';
import { buildPoster, writeFixture } from '../../../tools/fixtures/build.ts';
import { SCENARIOS } from '../../../tools/stress/scenarios.ts';
import { parseColor, parsePx, parseRules, syncCss } from '../src/index.ts';

const poster = importPsd(writeFixture(buildPoster()), { fileName: 'poster.psd' });

/** Applies an edit function to the generated CSS, syncs it back, re-emits; returns everything. */
function roundTrip(doc: CompositionDocument, edit: (css: string) => string) {
  const out = emitDocument(doc);
  const edited = edit(out.css);
  const sync = syncCss(doc, out.classes, out.css, edited);
  const editor = createEditor(doc);
  editor.transaction('Apply CSS', () => {
    for (const e of sync.edits) editor.update(e.nodeId, e.patch);
  });
  const after = emitDocument(editor.document);
  return { out, sync, editor, after };
}

const ruleOf = (css: string, cls: string) => {
  const i = css.indexOf(`.${cls} {`);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i) + 1);
};
const replaceInRule = (css: string, cls: string, from: string, to: string) => {
  const rule = ruleOf(css, cls);
  if (!rule.includes(from)) throw new Error(`"${from}" not in .${cls}`);
  return css.replace(rule, rule.replace(from, to));
};

describe('value parsers', () => {
  it('parses px, colors', () => {
    expect(parsePx('12.5px')).toBe(12.5);
    expect(parsePx('-4px')).toBe(-4);
    expect(parsePx('0')).toBe(0);
    expect(parsePx('2em')).toBeUndefined();
    expect(parseColor('#f00')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('#ff000080')).toEqual({ r: 255, g: 0, b: 0, a: 0.502 });
    expect(parseColor('rgb(0 0 0 / 0.45)')).toEqual({ r: 0, g: 0, b: 0, a: 0.45 });
    expect(parseColor('rgba(10, 20, 30, 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    // CSS Color 4: out-of-range channels clamp; every notation is accepted.
    expect(parseColor('rgb(300 0 0)')).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(parseColor('hsl(0 100% 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 1, css: 'hsl(0 100% 50%)' });
    expect(parseColor('oklch(0.7 0.15 30)')?.css).toBe('oklch(0.7 0.15 30)');
    expect(parseColor('color(display-p3 0 1 0)')?.css).toMatch(/display-p3/);
    expect(parseColor('currentColor')).toBeUndefined();
    expect(parseColor('var(--x)')).toBeUndefined();
    expect(parseColor('nonsense')).toBeUndefined();
  });
});

describe('syncCss — idempotence', () => {
  it('maps the unchanged generated stylesheet to zero edits', () => {
    const out = emitDocument(poster);
    const r = syncCss(poster, out.classes, out.css, out.css);
    expect(r.errors).toEqual([]);
    expect(r.edits).toEqual([]);
  });

  // Complexity: every stress scenario's stylesheet must round-trip with zero edits.
  for (const s of SCENARIOS.filter((x) => !x.heavy)) {
    it(`round-trips the ${s.name} scenario with zero edits`, { timeout: 60_000 }, () => {
      const size = { 'many-layers': 400, 'deep-nesting': 40, 'complex-text': 120, 'effect-heavy': 40, 'blend-stack': 20, 'edge-cases': 1 }[s.name] ?? 10;
      const doc = importPsd(writeFixture(s.build(size)));
      const out = emitDocument(doc);
      const r = syncCss(doc, out.classes, out.css, out.css);
      expect(r.errors).toEqual([]);
      expect(r.edits).toEqual([]);
    });
  }
});

describe('syncCss — mapped properties', () => {
  it('moves a layer by the left/top delta', () => {
    const { sync, editor, after } = roundTrip(poster, (css) => replaceInRule(css, 'button', 'left: 75px', 'left: 100px'));
    expect(sync.edits).toHaveLength(1);
    const button = Object.values(editor.document.nodes).find((n) => n.name === 'Button')!;
    expect(button.x).toBe(100);
    expect(ruleOf(after.css, 'button')).toContain('left: 100px');
  });

  it('moves text by delta even though its CSS left is derived from the baseline', () => {
    const doc = poster;
    const out = emitDocument(doc);
    const title = Object.values(doc.nodes).find((n) => n.name === 'Title') as TextNode;
    const left = /left: ([\d.]+)px/.exec(ruleOf(out.css, 'title'))![1]!;
    const { editor, after } = roundTrip(doc, (css) => replaceInRule(css, 'title', `left: ${left}px`, `left: ${Number(left) + 30}px`));
    const t = editor.document.nodes[title.id] as TextNode;
    expect(t.x).toBe(title.x + 30);
    expect(t.text.baseline!.x).toBe(title.text.baseline!.x + 30);
    expect(ruleOf(after.css, 'title')).toContain(`left: ${Number(left) + 30}px`);
  });

  it('maps opacity, blend mode, display, rotation, size, text and fill', () => {
    const { editor, after } = roundTrip(poster, (css) => {
      let c = replaceInRule(css, 'grain', 'opacity: 0.251', 'opacity: 0.5');
      c = replaceInRule(c, 'grain', 'mix-blend-mode: overlay', 'mix-blend-mode: multiply');
      c = replaceInRule(c, 'sun', 'width: 100px', 'width: 120px');
      c = replaceInRule(c, 'sun', 'background-color: #ffd25a', 'background-color: #00ff00');
      c = replaceInRule(c, 'tagline', 'font-size: 14px', 'font-size: 18px');
      c = replaceInRule(c, 'tagline', 'color: #fff', 'color: rgb(255 0 0 / 0.5)');
      c = replaceInRule(c, 'hidden-layer', 'display: none;', '');
      c = replaceInRule(c, 'button', 'height: 40px;', 'height: 40px;\n  transform: rotate(15deg);');
      return c;
    });
    const n = (name: string) => Object.values(editor.document.nodes).find((x) => x.name === name)!;
    expect(n('Grain')).toMatchObject({ opacity: 0.5, blendMode: 'multiply' });
    expect(n('Sun')).toMatchObject({ width: 120, fill: { type: 'solid', color: { r: 0, g: 255, b: 0, a: 1 } } });
    expect((n('Tagline') as TextNode).text.runs[0]).toMatchObject({ fontSize: 18, color: { r: 255, g: 0, b: 0, a: 0.5 } });
    expect(n('Hidden Layer').visible).toBe(true);
    expect(n('Button').rotation).toBe(15);
    expect(ruleOf(after.css, 'grain')).toContain('mix-blend-mode: multiply');
    // one transaction = one undo step restores everything
    editor.undo();
    expect(n('Grain')).toMatchObject({ opacity: poster.nodes[n('Grain').id]!.opacity, blendMode: 'overlay' });
  });
});

describe('syncCss — custom CSS and removal', () => {
  it('keeps unmapped declarations verbatim and re-emits them', () => {
    const { editor, after, sync } = roundTrip(poster, (css) =>
      replaceInRule(css, 'button', 'border-radius: 24px;', 'border-radius: 24px;\n  cursor: pointer;\n  transition: scale 150ms ease-out;'),
    );
    const button = Object.values(editor.document.nodes).find((n) => n.name === 'Button')!;
    expect(button.customCss).toEqual({ cursor: 'pointer', transition: 'scale 150ms ease-out' });
    expect(ruleOf(after.css, 'button')).toContain('cursor: pointer;');
    expect(sync.errors).toEqual([]);
  });

  it('turns a deleted unmapped declaration into unset, and a value change of an unmapped prop into custom CSS', () => {
    const { editor, after } = roundTrip(poster, (css) =>
      replaceInRule(replaceInRule(css, 'button', 'border-radius: 24px;', 'border-radius: 4px;'), 'button', 'box-shadow: inset 0 0 0 2px #fff, 0px 4px 6.53px 0px rgb(0 0 0 / 0.3);', ''),
    );
    const button = Object.values(editor.document.nodes).find((n) => n.name === 'Button')!;
    expect(button.customCss).toMatchObject({ 'border-radius': '4px', 'box-shadow': 'unset' });
    expect(ruleOf(after.css, 'button')).toContain('border-radius: 4px');
    expect(ruleOf(after.css, 'button')).not.toContain('box-shadow');
  });

  it('keeps !important and non-px values as custom CSS instead of guessing', () => {
    const { editor } = roundTrip(poster, (css) => replaceInRule(replaceInRule(css, 'sun', 'width: 100px', 'width: 10rem'), 'button', 'left: 75px', 'left: 75px !important'));
    const sun = Object.values(editor.document.nodes).find((n) => n.name === 'Sun')!;
    const button = Object.values(editor.document.nodes).find((n) => n.name === 'Button')!;
    expect(sun.width).toBe(100);
    expect(sun.customCss).toEqual({ width: '10rem' });
    expect(button.x).toBe(75);
    expect(button.customCss).toEqual({ left: '75px !important' });
  });

  it('a second sync after re-emission is a no-op (custom CSS is stable)', () => {
    const first = roundTrip(poster, (css) => replaceInRule(css, 'button', 'border-radius: 24px;', 'border-radius: 24px;\n  cursor: pointer;'));
    const doc2 = first.editor.document;
    const out2 = emitDocument(doc2);
    expect(syncCss(doc2, out2.classes, out2.css, out2.css).edits).toEqual([]);
  });
});

describe('syncCss — edge cases', () => {
  const out = emitDocument(poster);
  const sync = (edited: string) => syncCss(poster, out.classes, out.css, edited);

  it('reports syntax errors with a line and applies nothing', () => {
    const r = sync(out.css.replace('.button {', '.button {{ ;; }'));
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors[0]!.line).toBeGreaterThan(0);
    expect(r.edits).toEqual([]);
  });

  it('reports unknown classes and complex selectors without applying them', () => {
    const r = sync(`${out.css}\n.no-such-layer { left: 5px; }\n.button:hover { opacity: 0.5; }\n@media (max-width: 600px) { .button { left: 0px; } }`);
    expect(r.errors).toEqual([]);
    expect(r.edits).toEqual([]);
    const messages = r.issues.map((i) => i.message).join('\n');
    expect(messages).toMatch(/no-such-layer.*does not match any layer/);
    expect(messages).toMatch(/\.button:hover.*not a single layer class/);
    expect(messages).toMatch(/@media rules are not synced/);
  });

  it('merges duplicate rules like the cascade', () => {
    const r = sync(`${out.css}\n.button { left: 80px; }`);
    expect(r.edits).toEqual([{ nodeId: Object.values(poster.nodes).find((n) => n.name === 'Button')!.id, patch: { x: 80 } }]);
    expect(r.issues.some((i) => /appears more than once/.test(i.message))).toBe(true);
  });

  it('treats a deleted layer rule as unsetting its styles (and says so)', () => {
    const r = sync(out.css.replace(ruleOf(out.css, 'sun'), ''));
    expect(r.issues.some((i) => /Rule "\.sun" was removed/.test(i.message))).toBe(true);
    const edit = r.edits.find((e) => poster.nodes[e.nodeId]!.name === 'Sun')!;
    expect(edit.patch.blendMode).toBe('normal');
    expect((edit.patch.customCss as Record<string, string>).left).toBe('unset');
  });

  it('survives hostile input', () => {
    for (const input of ['', '}}}}', '/* unterminated', '.button { left: }', '.button { left: 9e999px; }', `.button { content: "}" ; }`, '\u0000\u0001', 'a'.repeat(50_000), '.x{'.repeat(2000)]) {
      expect(() => sync(input)).not.toThrow();
    }
  });

  it('ignores structural rules the emitter writes', () => {
    const { issues } = parseRules(out.css);
    expect(issues).toEqual([]);
  });
});

describe('syncCss — fuzz', () => {
  // Deterministic random edits across all layer rules: never throws, and applying the result keeps the document valid.
  it('random declaration edits never throw and always produce a valid document', { timeout: 60_000 }, async () => {
    const { validateDocument } = await import('@psdc/model');
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const values = ['0px', '12px', '-3px', '0.5', '2', 'none', 'block', 'multiply', 'rotate(45deg)', 'red', '#123456', '1em', 'calc(1px + 2px)', '', 'inherit', '100%'];
    const props = ['left', 'top', 'width', 'height', 'opacity', 'mix-blend-mode', 'display', 'transform', 'font-size', 'letter-spacing', 'color', 'background-color', 'cursor', 'filter'];
    const base = emitDocument(poster);
    const classes = Object.values(base.classes);
    for (let i = 0; i < 300; i++) {
      const cls = classes[Math.floor(rand() * classes.length)]!;
      const rule = ruleOf(base.css, cls);
      if (!rule) continue;
      const prop = props[Math.floor(rand() * props.length)]!;
      const value = values[Math.floor(rand() * values.length)]!;
      const edited = base.css.replace(rule, rule.replace(/\}$/, `  ${prop}: ${value};\n}`));
      const r = syncCss(poster, base.classes, base.css, edited);
      const editor = createEditor(poster);
      editor.transaction('fuzz', () => r.edits.forEach((e) => editor.update(e.nodeId, e.patch)));
      expect(validateDocument(editor.document)).toEqual([]);
      expect(() => emitDocument(editor.document)).not.toThrow();
    }
  });
});

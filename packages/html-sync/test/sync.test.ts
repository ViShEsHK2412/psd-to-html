import { describe, expect, it } from 'vitest';
import { importPsd } from '@psdc/import-psd';
import { emitDocument } from '@psdc/emit-web';
import { createEditor } from '@psdc/editor-core';
import { absolutePosition, validateDocument, type CompositionDocument, type TextNode } from '@psdc/model';
import { buildPoster, writeFixture } from '../../../tools/fixtures/build.ts';
import { SCENARIOS } from '../../../tools/stress/scenarios.ts';
import { applyHtmlPlan, checkBalance, syncHtml } from '../src/index.ts';

const poster = importPsd(writeFixture(buildPoster()), { fileName: 'poster.psd' });
const idOf = (doc: CompositionDocument, name: string) => Object.values(doc.nodes).find((n) => n.name === name)!.id;

function roundTrip(doc: CompositionDocument, edit: (html: string) => string) {
  const html = emitDocument(doc).html;
  const plan = syncHtml(doc, html, edit(html));
  const editor = createEditor(doc);
  applyHtmlPlan(editor, plan);
  return { plan, editor, after: emitDocument(editor.document).html };
}
/** The element of a layer in emitted HTML (outer markup, assumes no nested same tag). */
const elementOf = (html: string, id: string) => {
  const i = html.indexOf(`data-node="${id}"`);
  const start = html.lastIndexOf('<', i);
  const tag = /^<([a-z0-9]+)/.exec(html.slice(start))![1]!;
  if (tag === 'img') return html.slice(start, html.indexOf('>', i) + 1);
  const end = html.indexOf(`</${tag}>`, i) + tag.length + 3;
  return html.slice(start, end);
};

describe('html sync: round trips', () => {
  it('unchanged HTML produces no changes (poster and every stress scenario)', () => {
    const docs: CompositionDocument[] = [poster];
    for (const s of SCENARIOS.filter((x) => !x.heavy)) {
      const size = { 'many-layers': 400, 'deep-nesting': 40, 'complex-text': 120, 'effect-heavy': 40, 'blend-stack': 20, 'edge-cases': 1 }[s.name] ?? 10;
      docs.push(importPsd(writeFixture(s.build(size)), { fileName: `${s.name}.psd` }));
    }
    for (const doc of docs) {
      const html = emitDocument(doc).html;
      const plan = syncHtml(doc, html, html);
      expect(plan.errors, doc.name).toEqual([]);
      expect(plan.deletes, doc.name).toEqual([]);
      expect(plan.arrange, doc.name).toEqual([]);
      expect(plan.edits, doc.name).toEqual([]);
    }
  }, 30_000); // emits and parses every stress scenario; slow when browser tests run in parallel
});

describe('html sync: mappings', () => {
  it('edits text content (with line breaks and entities)', () => {
    const id = idOf(poster, 'Title');
    const { editor, after } = roundTrip(poster, (h) => h.replace(elementOf(h, id), elementOf(h, id).replace(/>[^<]*</, '>Hello &amp; welcome<br>to the show<')));
    const t = editor.document.nodes[id] as TextNode;
    expect(t.text.content.startsWith('Hello & welcome\nto the show')).toBe(true);
    expect(t.text.runs.at(-1)!.end).toBe(t.text.content.length);
    expect(after).toContain('Hello &amp; welcome<br>to the show');
    expect(validateDocument(editor.document)).toEqual([]);
  });

  it('changes the element (semantic tag) and keeps it on re-emit', () => {
    const id = idOf(poster, 'Tagline');
    const { editor, after, plan } = roundTrip(poster, (h) => {
      const el = elementOf(h, id);
      const tag = /^<([a-z0-9]+)/.exec(el)![1]!;
      return h.replace(el, el.replace(`<${tag}`, '<h2').replace(new RegExp(`</${tag}>$`), '</h2>'));
    });
    expect(plan.issues).toEqual([]);
    expect(editor.document.nodes[id]!.tag).toBe('h2');
    expect(elementOf(after, id).startsWith('<h2')).toBe(true);
  });

  it('refuses unsafe tags and keeps img/svg elements', () => {
    const id = idOf(poster, 'Tagline');
    const { plan } = roundTrip(poster, (h) => {
      const el = elementOf(h, id);
      const tag = /^<([a-z0-9]+)/.exec(el)![1]!;
      return h.replace(el, el.replace(`<${tag}`, '<iframe').replace(new RegExp(`</${tag}>$`), '</iframe>'));
    });
    expect(plan.edits.find((e) => e.nodeId === id)?.patch.tag).toBeUndefined();
    expect(plan.issues.some((i) => /isn't available/.test(i.message))).toBe(true);
  });

  it('syncs allowed attributes; event handlers and javascript: URLs never reach the output', () => {
    const id = idOf(poster, 'Button');
    const { editor, after } = roundTrip(poster, (h) =>
      h.replace(`data-node="${id}"`, `data-node="${id}" id="cta" aria-label="Buy tickets" onclick="alert(1)" href="javascript:alert(1)" data-track="hero"`),
    );
    expect(editor.document.nodes[id]!.attributes).toEqual({ id: 'cta', 'aria-label': 'Buy tickets', href: 'javascript:alert(1)', 'data-track': 'hero' });
    const el = elementOf(after, id);
    expect(el).toContain('id="cta"');
    expect(el).toContain('aria-label="Buy tickets"');
    expect(el).toContain('data-track="hero"');
    expect(el).not.toContain('onclick');
    expect(el).not.toContain('javascript:');
  });

  it('reorders siblings and moves a layer into another group (canvas position kept)', () => {
    const doc = poster;
    const content = idOf(doc, 'Content');
    const sun = idOf(doc, 'Sun');
    const grain = idOf(doc, 'Grain');
    const before = absolutePosition(doc, grain);
    const { editor } = roundTrip(doc, (h) => {
      const g = elementOf(h, grain);
      const sunEl = elementOf(h, sun);
      return h.replace(g, '').replace(sunEl, `${g}\n${sunEl}`);
    });
    expect(editor.document.nodes[grain]!.parent).toBe(content);
    const kids = (editor.document.nodes[content] as { children: string[] }).children;
    expect(kids.indexOf(grain)).toBe(kids.indexOf(sun) - 1);
    expect(absolutePosition(editor.document, grain)).toEqual(before);
    expect(validateDocument(editor.document)).toEqual([]);
  });

  it('deleting an element deletes the layer and its children; undo restores', () => {
    const content = idOf(poster, 'Content');
    const { editor, after } = roundTrip(poster, (h) => h.replace(/<div class="[^"]*psdc-group" data-node="n2-content">[\s\S]*?\n  <\/div>/, ''));
    expect(editor.document.nodes[content]).toBeUndefined();
    expect(after).not.toContain(`data-node="${content}"`);
    expect(validateDocument(editor.document)).toEqual([]);
    editor.undo();
    expect(editor.document.nodes[content]).toBeDefined();
  });

  it('reports what it does not sync', () => {
    const id = idOf(poster, 'Button');
    const { plan } = roundTrip(poster, (h) => h.replace(`data-node="${id}"`, `data-node="${id}" style="color:red"`).replace(/(data-node="stage"[^>]*>)/, '$1<p>new</p>'));
    expect(plan.issues.some((i) => /Inline styles/.test(i.message))).toBe(true);
    expect(plan.issues.some((i) => /no data-node/.test(i.message))).toBe(true);
  });
});

describe('html sync: errors and hostile input', () => {
  it('blocks unbalanced markup with a line number (a half-typed edit never deletes layers)', () => {
    expect(checkBalance('<div>\n<p>hi</div>')[0]).toMatchObject({ line: 2 });
    expect(checkBalance('<div>\n<p>hi</p>')[0]).toMatchObject({ line: 1, message: '<div> is never closed.' });
    expect(checkBalance('<div><p class="x"')[0]!.message).toMatch(/not closed with/);
    expect(checkBalance('</p>')[0]!.message).toMatch(/no matching/);
    expect(checkBalance('<br><img src=x><svg><path d="M0 0"/></svg><!-- <div> -->')).toEqual([]);
    const html = emitDocument(poster).html;
    const plan = syncHtml(poster, html, html.slice(0, html.length - 10));
    expect(plan.errors.length).toBe(1);
    expect(plan.deletes).toEqual([]);
  });

  it('never throws on hostile input', () => {
    const html = emitDocument(poster).html;
    const inputs = ['', '<', '<<<>>>', '<script>alert(1)</script>', '<div data-node="stage"><div data-node="stage"></div></div>', '\u0000'.repeat(100), '<p>'.repeat(5000), html.replace(/data-node="/g, 'data-node="x'), 'a'.repeat(50_000), html + html];
    for (const input of inputs) expect(() => syncHtml(poster, html, input)).not.toThrow();
  });

  it('fuzz: 200 random structural/text edits keep the document valid and emittable', () => {
    let seed = 3;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    let doc = poster;
    for (let step = 0; step < 200; step++) {
      const html = emitDocument(doc).html;
      const ids = [...html.matchAll(/data-node="([^"]+)"/g)].map((m) => m[1]!).filter((id) => id !== doc.root && doc.nodes[id]);
      if (ids.length < 3) break;
      const a = ids[rnd(ids.length)]!;
      const b = ids[rnd(ids.length)]!;
      let edited = html;
      const op = rnd(4);
      const elA = elementOf(html, a);
      if (op === 0 && doc.nodes[a]?.type !== 'group') edited = html.replace(elA, ''); // delete a leaf
      else if (op === 1 && doc.nodes[a]?.type === 'text') edited = html.replace(elA, elA.replace(/>[^<]*</, `>edit ${step}<`));
      else if (op === 2 && a !== b && doc.nodes[a]?.type !== 'group' && doc.nodes[b]?.type !== 'group') {
        const elB = elementOf(html, b);
        edited = html.replace(elA, '\u0001').replace(elB, `${elB}\n${elA}`).replace('\u0001', '');
      } else edited = html.replace(`data-node="${a}"`, `data-node="${a}" title="t${step}"`);
      const plan = syncHtml(doc, html, edited);
      const editor = createEditor(doc);
      applyHtmlPlan(editor, plan);
      expect(validateDocument(editor.document), `step ${step}`).toEqual([]);
      expect(() => emitDocument(editor.document)).not.toThrow();
      doc = editor.document;
    }
  });
});

describe('emitter markup validity (found by html-sync)', () => {
  it('escapes quotes in style-run attributes (multi-word font families)', async () => {
    const { parseFragment } = await import('parse5');
    const s = SCENARIOS.find((x) => x.name === 'complex-text')!;
    const html = emitDocument(importPsd(writeFixture(s.build(120)))).html;
    expect(checkBalance(html)).toEqual([]);
    const frag = parseFragment(html);
    const styles: string[] = [];
    const walk = (n: { childNodes?: unknown[]; attrs?: { name: string; value: string }[]; tagName?: string }) => {
      if (n.tagName === 'span') styles.push(n.attrs!.find((a) => a.name === 'style')?.value ?? '');
      for (const c of (n.childNodes ?? []) as never[]) walk(c);
    };
    walk(frag as never);
    expect(styles.some((st) => st.includes('font-family: "Noto Sans JP", sans-serif'))).toBe(true);
  });
});

/**
 * Correctness checks applied to every stress scenario's output.
 * Returns a list of problems (empty = all good).
 */
import { validateDocument, type CompositionDocument } from '@psdc/model';
import type { ExportedProject } from '@psdc/emit-web';

export function checkOutput(doc: CompositionDocument, project: ExportedProject): string[] {
  const problems = [...validateDocument(doc)];
  const html = project.files.get('index.html') as string;
  const css = project.files.get('css/composition.css') as string;

  // Every layer is reported exactly once.
  const nodeCount = Object.keys(doc.nodes).length - 1;
  const entries = project.result.report.entries;
  if (entries.length !== nodeCount) problems.push(`report has ${entries.length} entries for ${nodeCount} layers`);
  if (new Set(entries.map((e) => e.id)).size !== entries.length) problems.push('duplicate report entries');

  // Every class is unique.
  const classes = Object.values(project.result.classes);
  if (new Set(classes).size !== classes.length) problems.push('duplicate CSS classes');

  // Every referenced file exists in the export.
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = m[1]!;
    if (/^(https?:|data:|#)/.test(ref)) continue;
    if (!project.files.has(ref)) problems.push(`index.html references missing file ${ref}`);
  }
  for (const m of css.matchAll(/url\("([^"]+)"\)/g)) {
    const ref = m[1]!;
    if (/^(https?:|data:)/.test(ref)) continue;
    if (!project.files.has(ref)) problems.push(`composition.css references missing file ${ref}`);
  }

  // No markup injection from layer names or text content.
  const scripts = [...html.matchAll(/<script[^>]*>/gi)].map((m) => m[0]);
  for (const tag of scripts) if (tag !== '<script src="js/fit.js" defer>') problems.push(`unexpected script tag in index.html: ${tag}`);
  if (/<\/style>/i.test(css)) problems.push('</style> found in composition.css');
  if (/\/\*[^]*?\*\/[^{}]*\*\//.test(css.replace(/\/\*[^]*?\*\//g, ''))) problems.push('unbalanced CSS comment');

  // Balanced markup: every opened element is closed.
  const opens = (html.match(/<(div|p|h1|span|svg)\b/g) ?? []).length;
  const closes = (html.match(/<\/(div|p|h1|span|svg)>/g) ?? []).length;
  if (opens !== closes) problems.push(`unbalanced HTML: ${opens} open vs ${closes} close tags`);

  // Balanced CSS braces.
  const stripped = css.replace(/\/\*[^]*?\*\//g, '').replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if ((stripped.match(/\{/g) ?? []).length !== (stripped.match(/\}/g) ?? []).length) problems.push('unbalanced CSS braces');

  // JSON outputs parse.
  for (const f of ['data/composition.json', 'data/report.json', 'data/layers.json']) {
    try {
      JSON.parse(project.files.get(f) as string);
    } catch {
      problems.push(`${f} is not valid JSON`);
    }
  }
  return problems;
}

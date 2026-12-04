import { encode } from 'fast-png';
import {
  isContainer,
  serializeDocument,
  slugify,
  SlugRegistry,
  type Asset,
  type CompositionDocument,
  type ImageAsset,
  type Node,
} from '@psdc/model';
import { emitDocument, type EmitOptions, type EmitResult } from './emit.ts';
import { categoryLabel, type ReportCategory, type ReportEntry } from './report.ts';
import { escapeHtml } from './values.ts';

/** Encodes an image asset's RGBA pixels as PNG (uses already-encoded bytes when present). */
export function encodeAssetPng(asset: ImageAsset): Uint8Array {
  if (asset.data) return asset.data;
  if (!asset.rgba || !asset.width || !asset.height) return new Uint8Array();
  return encode({ width: asset.width, height: asset.height, data: asset.rgba, channels: 4, depth: 8 });
}

/** Base64 for both Node and browsers. */
export function toBase64(bytes: Uint8Array): string {
  const B = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (B) return B.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** One stylesheet URL per family so a single unknown family can't break the others. */
export function googleFontLinks(fonts: Record<string, string[]>): string[] {
  const links: string[] = [];
  for (const [family, variants] of Object.entries(fonts)) {
    if (!family || /^(sans-serif|serif|monospace)$/i.test(family)) continue;
    const pairs = new Set<string>();
    for (const v of variants) {
      const [weight = '400', style = 'normal'] = v.split(' ');
      pairs.add(`${style === 'italic' ? 1 : 0},${weight}`);
    }
    const axis = [...pairs].sort().join(';');
    links.push(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:ital,wght@${axis}&display=swap`);
  }
  return links;
}

// ---------------------------------------------------------------------------
// Single-page rendering (used by the lab and the fidelity harness)
// ---------------------------------------------------------------------------

export interface HtmlPageOptions {
  title?: string;
  /** inline all CSS in a <style> tag (single self-contained page) */
  inlineCss?: boolean;
  /** add Google Fonts for the families used (default true) */
  googleFonts?: boolean;
  /** include js/fit.js to scale the composition down on small screens (default true, ignored when inlineCss) */
  fit?: boolean;
  /** link css/masks.css (set automatically by exportProject when masks exist) */
  masksCss?: boolean;
  /** extra markup appended to <head> */
  head?: string;
}

export const RESET_CSS = `/* reset.css — page reset. The composition keeps its exact design size. */
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: var(--page-background, #1a1a1a);
}
img, svg { display: block; max-width: none; }
`;

/** @deprecated use RESET_CSS */
export const BASE_CSS = RESET_CSS;

export const FIT_JS = `// fit.js — scales the composition down to fit narrow viewports (never scales up).
// Remove this file and its <script> tag to always show the design at 100%.
(() => {
  const stage = document.querySelector('[data-stage]');
  if (!stage) return;
  const width = stage.offsetWidth;
  const height = stage.offsetHeight;
  const fit = () => {
    const scale = Math.min(1, window.innerWidth / width, window.innerHeight / height);
    stage.style.transformOrigin = 'center center';
    stage.style.transform = scale < 1 ? \`scale(\${scale})\` : '';
  };
  window.addEventListener('resize', fit);
  fit();
})();
`;

/** Wraps an emit result in one complete HTML page (inline CSS or linked stylesheets). */
export function htmlPage(result: EmitResult, opts: HtmlPageOptions = {}): string {
  const fontLinks = opts.googleFonts === false ? [] : googleFontLinks(result.fonts);
  const head: string[] = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(opts.title ?? result.report.document)}</title>`,
  ];
  if (opts.inlineCss) {
    head.push(...fontLinks.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`));
    head.push(`<style>\n${RESET_CSS}\n${result.css}</style>`);
  } else {
    head.push(
      '<link rel="stylesheet" href="css/reset.css">',
      '<link rel="stylesheet" href="css/fonts.css">',
      '<link rel="stylesheet" href="css/tokens.css">',
      '<link rel="stylesheet" href="css/composition.css">',
    );
    if (opts.masksCss) head.push('<link rel="stylesheet" href="css/masks.css">');
    if (opts.fit !== false) head.push('<script src="js/fit.js" defer></script>');
  }
  if (opts.head) head.push(opts.head);
  const body = result.html.replace(/^<div class="([^"]+)"/, '<div class="$1" data-stage');
  return `<!doctype html>
<html lang="en">
<head>
  ${head.join('\n  ')}
</head>
<body>
${body}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Project export
// ---------------------------------------------------------------------------

export interface ExportedProject {
  /** relative path → file contents */
  files: Map<string, string | Uint8Array>;
  result: EmitResult;
  /** asset id → exported relative path */
  assetPaths: Record<string, string>;
}

export interface ExportOptions {
  emit?: EmitOptions;
  page?: HtmlPageOptions;
  /** include reference/photoshop-composite.png and reference/report.html (default true) */
  reference?: boolean;
  /**
   * Standalone pages for code layers (node id → HTML, see @psdc/code-runtime exportSketchPage):
   * written to code/<id>.html and embedded as iframes, so sketches run in the export.
   */
  codePages?: Record<string, string>;
  /**
   * Images already encoded in another format (asset id → bytes and extension), e.g. WebP or AVIF from
   * the browser. Missing assets are written as PNG. Masks stay PNG (they're embedded in masks.css).
   */
  encodedAssets?: Record<string, { data: Uint8Array; ext: string }>;
  /** Embedded fonts: fonts.css's @font-face rules (URLs relative to css/) and the files they load. */
  fonts?: { css: string; files: Record<string, Uint8Array> };
}

/**
 * Builds a standalone static project:
 *
 *   index.html
 *   README.md                       how the export is organised + layer map
 *   css/reset.css                   page reset
 *   css/fonts.css                   web font imports
 *   css/tokens.css                  design tokens (canvas size, font stacks)
 *   css/composition.css             one commented rule per layer, in layer order
 *   js/fit.js                       optional scale-to-fit for small screens
 *   assets/images/<groups>/<layer>.png
 *   assets/masks/<groups>/<layer>.png
 *   assets/fallbacks/<groups>/<layer>.png   Photoshop renders used where CSS can't reproduce a layer
 *   data/composition.json           editable composition model
 *   data/report.json                conversion report (machine-readable)
 *   data/layers.json                layer → selector → category → files
 *   reference/photoshop-composite.png
 *   reference/report.html           conversion report (human-readable)
 */
export function exportProject(doc: CompositionDocument, opts: ExportOptions = {}): ExportedProject {
  const assetPaths = planAssetPaths(doc, opts.encodedAssets);
  // PNG encoding dominates export time; encode each asset once (files + embedded masks share it).
  const pngCache = new Map<string, Uint8Array>();
  const png = (id: string, asset: ImageAsset) => {
    let bytes = pngCache.get(id);
    if (!bytes) pngCache.set(id, (bytes = encodeAssetPng(asset)));
    return bytes;
  };
  const result = emitDocument(doc, {
    dataAttributes: false,
    comments: true,
    ...opts.emit,
    assetUrl: (id, asset) => assetPaths[id] ?? ('path' in asset ? asset.path : ''),
    // Masks are embedded: browsers block CSS mask images loaded from file://.
    separateMaskCss: true,
    maskAssetUrl: (id, asset) => (asset.kind === 'font' ? '' : `data:image/png;base64,${toBase64(png(id, asset))}`),
    codeFrameUrl: (id) => (opts.codePages?.[id] !== undefined ? `code/${codeFileName(id)}.html` : undefined),
  });
  const title = opts.page?.title ?? doc.name;
  const files = new Map<string, string | Uint8Array>();

  const hasMasks = result.maskCss.length > 0;
  files.set('index.html', htmlPage(result, { ...opts.page, title, inlineCss: false, masksCss: hasMasks }));
  if (hasMasks) {
    files.set(
      'css/masks.css',
      `/*
 * masks.css — layer and clipping masks, embedded as data URIs.
 * Browsers refuse CSS mask images loaded from disk (file://), so the PNGs in assets/masks/
 * are inlined here to keep the page working without a server. Edit the PNGs, re-export to update.
 */

${result.maskCss}`,
    );
  }
  files.set('css/reset.css', RESET_CSS);
  if (opts.fonts) {
    files.set('css/fonts.css', `/* fonts.css — web fonts, embedded (subset to the characters used) */\n\n${opts.fonts.css}`);
    for (const [path, bytes] of Object.entries(opts.fonts.files)) files.set(path, bytes);
  } else files.set('css/fonts.css', fontsCss(result, opts.page?.googleFonts !== false));
  files.set('css/tokens.css', tokensCss(doc, result));
  files.set('css/composition.css', `/*\n * composition.css — generated from ${doc.sources.psd?.fileName ?? doc.name}\n * One rule per Photoshop layer, in stacking order (bottom → top).\n * Each comment shows: layer path · layer type · conversion category.\n */\n\n${result.css}`);
  files.set('js/fit.js', FIT_JS);
  for (const [id, html] of Object.entries(opts.codePages ?? {})) if (doc.nodes[id]?.type === 'code') files.set(`code/${codeFileName(id)}.html`, html);

  for (const id of result.usedAssets) {
    const asset = doc.assets[id];
    if (!asset || asset.kind === 'font') continue;
    files.set(assetPaths[id]!, opts.encodedAssets?.[id]?.data ?? png(id, asset));
  }

  const layers = layerTable(doc, result, assetPaths);
  files.set('data/composition.json', serializeDocument(doc));
  files.set('data/report.json', JSON.stringify(result.report, null, 2));
  files.set('data/layers.json', JSON.stringify(layers, null, 2));

  const composite = doc.assets.composite as ImageAsset | undefined;
  if (opts.reference !== false) {
    if (composite?.rgba) files.set('reference/photoshop-composite.png', png('composite', composite));
    files.set('reference/report.html', reportHtml(doc, result, layers, !!composite?.rgba));
  }
  files.set('README.md', exportReadme(doc, result, layers, files));

  return { files, result, assetPaths };
}

// ---------------------------------------------------------------------------
// Single-file export
// ---------------------------------------------------------------------------

export interface SingleFileOptions {
  title?: string;
  /** see ExportOptions.encodedAssets; with mime types for the data URIs */
  encodedAssets?: Record<string, { data: Uint8Array; ext: string }>;
  /** code layer id → standalone page (embedded with srcdoc) */
  codePages?: Record<string, string>;
  /** @font-face rules with data: URIs (embedded fonts); without them Google Fonts are linked */
  fontCss?: string;
}

const MIME: Record<string, string> = { png: 'image/png', webp: 'image/webp', avif: 'image/avif', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/**
 * The whole composition as one HTML file: CSS inline, images and masks as data URIs, sketches
 * embedded with srcdoc, fonts embedded when given. Opens from anywhere, offline (apart from linked
 * Google Fonts when fonts aren't embedded).
 */
export function singleFileHtml(doc: CompositionDocument, opts: SingleFileOptions = {}): string {
  const cache = new Map<string, string>();
  const dataUri = (id: string, asset: ImageAsset) => {
    let uri = cache.get(id);
    if (!uri) {
      const enc = opts.encodedAssets?.[id];
      const bytes = enc?.data ?? encodeAssetPng(asset);
      cache.set(id, (uri = `data:${(enc && MIME[enc.ext]) || 'image/png'};base64,${toBase64(bytes)}`));
    }
    return uri;
  };
  const result = emitDocument(doc, {
    dataAttributes: false,
    assetUrl: (id, asset) => (asset.kind === 'font' ? '' : dataUri(id, asset as ImageAsset)),
    maskAssetUrl: (id, asset) => dataUri(id, asset as ImageAsset),
    codeFrameSrcdoc: (id) => opts.codePages?.[id],
  });
  const head = [opts.fontCss ? `<style>\n${opts.fontCss}\n</style>` : '', `<script>\n${FIT_JS}</script>`].filter(Boolean).join('\n  ');
  return htmlPage(result, { title: opts.title ?? doc.name, inlineCss: true, googleFonts: !opts.fontCss, head });
}

/** Assigns readable paths that mirror the Photoshop group structure. */
function planAssetPaths(doc: CompositionDocument, encoded?: Record<string, { ext: string }>): Record<string, string> {
  const paths: Record<string, string> = {};
  const registries = new Map<string, SlugRegistry>();
  const take = (folder: string, name: string, id?: string) => {
    let reg = registries.get(folder);
    if (!reg) registries.set(folder, (reg = new SlugRegistry()));
    return `${folder}/${reg.take(name)}.${(id && encoded?.[id]?.ext) || 'png'}`;
  };

  const visit = (node: Node, groups: string[]) => {
    const dir = groups.length ? `/${groups.join('/')}` : '';
    if (node.type === 'image') paths[node.assetId] ??= take(`assets/images${dir}`, node.name, node.assetId);
    if (node.mask?.type === 'raster') paths[node.mask.assetId] ??= take(`assets/masks${dir}`, node.name);
    const render = node.meta?.renderAssetId;
    if (typeof render === 'string') paths[render] ??= take(`assets/fallbacks${dir}`, node.name, render);
    if (isContainer(node)) {
      const next = node.type === 'group' ? [...groups, slugify(node.name)] : groups;
      for (const c of node.children) visit(doc.nodes[c]!, next);
    }
  };
  visit(doc.nodes[doc.root]!, []);
  paths.composite = 'reference/photoshop-composite.png';
  for (const [id, asset] of Object.entries(doc.assets)) {
    if (!paths[id] && asset.kind !== 'font') paths[id] = take('assets/other', id, id);
  }
  return paths;
}

function fontsCss(result: EmitResult, google: boolean): string {
  const families = Object.keys(result.fonts);
  const lines = ['/* fonts.css — web fonts used by the composition */'];
  if (!families.length) return `${lines[0]}\n/* (no text layers) */\n`;
  const links = google ? googleFontLinks(result.fonts) : [];
  for (const href of links) lines.push(`@import url("${href}");`);
  lines.push('', '/*', ' * Fonts used (family: weight style):');
  for (const f of families) lines.push(` *   ${f}: ${result.fonts[f]!.join(', ')}`);
  lines.push(' * Fonts not available on Google Fonts must be added with @font-face below', ' * (only if their license allows web embedding).', ' */', '');
  return lines.join('\n');
}

function tokensCss(doc: CompositionDocument, result: EmitResult): string {
  const lines = [
    '/* tokens.css — design tokens extracted from the PSD */',
    ':root {',
    `  --canvas-width: ${doc.width}px;`,
    `  --canvas-height: ${doc.height}px;`,
    '  --page-background: #1a1a1a;',
  ];
  for (const family of Object.keys(result.fonts)) lines.push(`  --font-${slugify(family)}: "${family.replace(/"/g, '')}", sans-serif;`);
  lines.push('}', '');
  return lines.join('\n');
}

export interface LayerRow {
  id: string;
  path: string;
  type: string;
  selector: string;
  category: ReportCategory;
  visible: boolean;
  files: string[];
  reasons: string[];
}

function layerTable(doc: CompositionDocument, result: EmitResult, assetPaths: Record<string, string>): LayerRow[] {
  return result.report.entries.map((e: ReportEntry) => {
    const node = doc.nodes[e.id]!;
    const ids = [
      node.type === 'image' ? node.assetId : undefined,
      node.mask?.type === 'raster' ? node.mask.assetId : undefined,
      typeof node.meta?.renderAssetId === 'string' ? node.meta.renderAssetId : undefined,
    ].filter((x): x is string => !!x && result.usedAssets.includes(x));
    return {
      id: e.id,
      path: e.path.join(' / '),
      type: e.type,
      selector: result.classes[e.id] ? `.${result.classes[e.id]}` : '',
      category: e.category,
      visible: e.visible,
      files: ids.map((id) => assetPaths[id]!),
      reasons: e.reasons,
    };
  });
}

function exportReadme(doc: CompositionDocument, result: EmitResult, layers: LayerRow[], files: Map<string, unknown>): string {
  const r = result.report;
  const counts = (Object.keys(r.counts) as ReportCategory[]).map((c) => `| ${categoryLabel(c)} | ${r.counts[c]} |`).join('\n');
  const rows = layers
    .map((l) => `| ${l.path.replace(/\|/g, '\\|')} | ${l.type} | \`${l.selector}\` | ${categoryLabel(l.category)}${l.visible ? '' : ' (hidden)'} | ${l.files.map((f) => `\`${f}\``).join('<br>') || '—'} |`)
    .join('\n');
  const tree = buildTree([...files.keys(), 'README.md']);
  return `# ${doc.name}

Generated from \`${doc.sources.psd?.fileName ?? doc.name}\` (${doc.width} × ${doc.height} px) by psd-to-html.

Open \`index.html\` in a browser — no build step or server required.

## Structure

\`\`\`
${tree}
\`\`\`

| Path | Purpose |
|---|---|
| \`index.html\` | The composition markup. Layer groups are nested \`<div>\`s; text is real HTML. |
| \`css/reset.css\` | Minimal page reset. |
| \`css/fonts.css\` | Web font imports and the list of fonts used. |
| \`css/tokens.css\` | Canvas size and font stacks as CSS custom properties. |
| \`css/composition.css\` | One rule per layer in stacking order, each commented with its Photoshop layer path. |
| \`css/masks.css\` | Layer and clipping masks as embedded images (only when the design uses masks). |
| \`js/fit.js\` | Optional: scales the design down on small screens. Delete it to always show 100%. |
| \`assets/images/\` | Pixel layers, in folders that mirror the Photoshop groups. |
| \`assets/masks/\` | Layer masks (alpha PNGs used with CSS \`mask-image\`). |
| \`assets/fallbacks/\` | Photoshop's own render for layers CSS cannot reproduce (e.g. warped text). |
| \`data/composition.json\` | The editable composition model (re-open in the editor). |
| \`data/report.json\` | Machine-readable conversion report. |
| \`data/layers.json\` | Layer → CSS selector → conversion category → files. |
| \`reference/\` | Photoshop's composite and a human-readable report, for comparison. Safe to delete. |

## Conversion summary

| Category | Layers |
|---|---|
${counts}
${r.warnings.length ? `\n**Warnings**\n\n${r.warnings.map((w) => `- ${w}`).join('\n')}\n` : ''}
## Layers

| Photoshop layer | Type | Selector | Converted as | Files |
|---|---|---|---|---|
${rows}
`;
}

function buildTree(paths: string[]): string {
  type Dir = Map<string, Dir | null>;
  const root: Dir = new Map();
  for (const p of [...new Set(paths)].sort()) {
    const parts = p.split('/');
    let cur = root;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) cur.set(part, null);
      else {
        let next = cur.get(part);
        if (!next) cur.set(part, (next = new Map()));
        cur = next;
      }
    });
  }
  const lines: string[] = ['.'];
  const render = (dir: Dir, prefix: string) => {
    const entries = [...dir.entries()].sort(([a, av], [b, bv]) => (av === null) === (bv === null) ? a.localeCompare(b) : av === null ? 1 : -1);
    entries.forEach(([name, child], i) => {
      const last = i === entries.length - 1;
      lines.push(`${prefix}${last ? '└── ' : '├── '}${name}${child ? '/' : ''}`);
      if (child) render(child, prefix + (last ? '    ' : '│   '));
    });
  };
  render(root, '');
  return lines.join('\n');
}

const CATEGORY_COLORS: Record<ReportCategory, string> = {
  native: '#1f9d63',
  svg: '#2f7fd8',
  raster: '#8b5cc7',
  approximated: '#c77d0a',
  unsupported: '#d23b3b',
};

function reportHtml(doc: CompositionDocument, result: EmitResult, layers: LayerRow[], hasComposite: boolean): string {
  const r = result.report;
  const badge = (c: ReportCategory) => `<span class="badge" style="--c:${CATEGORY_COLORS[c]}">${categoryLabel(c)}</span>`;
  const counts = (Object.keys(r.counts) as ReportCategory[]).map((c) => `<div class="count" style="--c:${CATEGORY_COLORS[c]}"><b>${r.counts[c]}</b>${categoryLabel(c)}</div>`).join('');
  const rows = layers
    .map((l) => `<tr${l.visible ? '' : ' class="hidden"'}><td>${escapeHtml(l.path)}</td><td>${l.type}</td><td><code>${escapeHtml(l.selector)}</code></td><td>${badge(l.category)}</td><td>${l.reasons.map((x) => `<code>${escapeHtml(x)}</code>`).join(' ')}</td></tr>`)
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conversion report — ${escapeHtml(doc.name)}</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.5 system-ui, sans-serif; }
  body { margin: 0 auto; padding: 32px 16px; max-width: 1100px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .muted { opacity: .65; }
  .counts { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0; }
  .count { border: 1px solid var(--c); border-radius: 8px; padding: 8px 12px; }
  .count b { color: var(--c); font-size: 18px; margin-right: 6px; }
  .warn { background: #c77d0a22; border-left: 3px solid #c77d0a; padding: 8px 12px; margin: 6px 0; }
  .compare { display: flex; gap: 16px; flex-wrap: wrap; margin: 20px 0; }
  .compare figure { margin: 0; }
  .compare iframe, .compare img { border: 1px solid #8884; width: ${Math.min(doc.width, 480)}px; aspect-ratio: ${doc.width} / ${doc.height}; height: auto; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #8883; vertical-align: top; }
  tr.hidden td:first-child { text-decoration: line-through; opacity: .6; }
  code { font-size: 12px; background: #8882; padding: 1px 4px; border-radius: 4px; }
  .badge { color: var(--c); border: 1px solid var(--c); border-radius: 999px; padding: 0 8px; font-size: 12px; white-space: nowrap; }
</style>
</head>
<body>
<h1>${escapeHtml(doc.name)}</h1>
<div class="muted">${escapeHtml(doc.sources.psd?.fileName ?? '')} · ${doc.width} × ${doc.height} px · ${layers.length} layers</div>
<div class="counts">${counts}</div>
${r.warnings.map((w) => `<div class="warn">${escapeHtml(w)}</div>`).join('\n')}
${hasComposite ? `<div class="compare"><figure><img src="photoshop-composite.png" alt="Photoshop composite"><figcaption class="muted">Photoshop</figcaption></figure></div>` : ''}
<table>
<thead><tr><th>Layer</th><th>Type</th><th>Selector</th><th>Converted as</th><th>Reasons</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`;
}

export type { Asset };

/** Safe file name for a code layer page. */
function codeFileName(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]+/g, '-');
}

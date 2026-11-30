import { encode } from 'fast-png';
import { serializeDocument, type CompositionDocument, type ImageAsset } from '@psdc/model';
import { emitDocument, type EmitOptions, type EmitResult } from './emit.ts';
import { escapeHtml } from './values.ts';

/** Encodes an image asset's RGBA pixels as PNG (uses already-encoded bytes when present). */
export function encodeAssetPng(asset: ImageAsset): Uint8Array {
  if (asset.data) return asset.data;
  if (!asset.rgba || !asset.width || !asset.height) return new Uint8Array();
  return encode({ width: asset.width, height: asset.height, data: asset.rgba, channels: 4, depth: 8 });
}

/** One stylesheet <link> per family so a single unknown family can't break the others. */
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
    links.push(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:ital,wght@${axis}&display=block`);
  }
  return links;
}

export interface HtmlPageOptions {
  title?: string;
  /** inline the CSS in a <style> tag instead of linking styles/composition.css */
  inlineCss?: boolean;
  /** add Google Fonts links for the families used (default true) */
  googleFonts?: boolean;
  /** extra markup appended to <head> */
  head?: string;
}

/** Wraps an emit result in a complete, standalone HTML page. */
export function htmlPage(result: EmitResult, opts: HtmlPageOptions = {}): string {
  const fontLinks = opts.googleFonts === false ? [] : googleFontLinks(result.fonts);
  const css = opts.inlineCss
    ? `<style>\n${BASE_CSS}\n${result.css}</style>`
    : `<link rel="stylesheet" href="styles/base.css">\n  <link rel="stylesheet" href="styles/composition.css">`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(opts.title ?? result.report.document)}</title>
${fontLinks.map((href) => `  <link rel="stylesheet" href="${escapeHtml(href)}">`).join('\n')}
  ${css}${opts.head ? `\n  ${opts.head}` : ''}
</head>
<body>
${result.html}
</body>
</html>
`;
}

export const BASE_CSS = `/* base.css — page reset; the composition keeps its exact design size */
html, body { margin: 0; padding: 0; }
body { background: #1a1a1a; min-height: 100vh; display: grid; place-items: center; }
img { display: block; max-width: none; }
`;

export interface ExportedProject {
  /** relative path → file contents */
  files: Map<string, string | Uint8Array>;
  result: EmitResult;
}

/** Builds a standalone static project: index.html, CSS, PNG assets, report and model JSON. */
export function exportProject(doc: CompositionDocument, opts: { emit?: EmitOptions; page?: HtmlPageOptions } = {}): ExportedProject {
  const result = emitDocument(doc, { dataAttributes: false, ...opts.emit });
  const files = new Map<string, string | Uint8Array>();
  files.set('index.html', htmlPage(result, opts.page));
  files.set('styles/base.css', BASE_CSS);
  files.set('styles/composition.css', `/* composition.css — generated from ${doc.name} */\n\n${result.css}`);
  for (const id of result.usedAssets) {
    const asset = doc.assets[id];
    if (!asset || asset.kind === 'font') continue;
    files.set(asset.path, encodeAssetPng(asset));
  }
  files.set('report.json', JSON.stringify(result.report, null, 2));
  files.set('composition.json', serializeDocument(doc));
  return { files, result };
}

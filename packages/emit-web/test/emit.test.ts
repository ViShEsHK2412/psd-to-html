import { describe, expect, it } from 'vitest';
import { appendChild, createDocument, nodeDefaults, rgba, type ShapeNode, type TextNode } from '@psdc/model';
import { importPsd } from '@psdc/import-psd';
import { buildPoster, writeFixture } from '../../../tools/fixtures/build.ts';
import {
  cssBlendMode,
  cssGradient,
  emitDocument,
  exportProject,
  formatReport,
  googleFontLinks,
  shadowGeometry,
} from '../src/index.ts';

describe('value conversions', () => {
  it('computes shadow offsets from Photoshop light angle', () => {
    // light from the top-left (120°) → shadow falls right and down
    expect(shadowGeometry({ angle: 120, distance: 24, size: 30, spread: 0 })).toEqual({ x: 12, y: 20.78, blur: 24.49, spread: 0 }); // tent → Gaussian: 2·30/√6
    // light from straight above (90°) → shadow straight down
    expect(shadowGeometry({ angle: 90, distance: 10, size: 10, spread: 50 })).toEqual({ x: 0, y: 10, blur: 4.08, spread: 5 });
  });

  it('maps blend modes and flags Photoshop-only ones', () => {
    expect(cssBlendMode('overlay')).toEqual({ value: 'overlay', exact: true });
    expect(cssBlendMode('vivid-light')).toEqual({ value: 'overlay', exact: false });
    expect(cssBlendMode('linear-burn')).toEqual({ value: 'multiply', exact: false });
  });

  it('builds linear gradients with color hints for midpoints', () => {
    const g = cssGradient({
      type: 'gradient', kind: 'linear', angle: 160, scale: 1, reverse: false,
      stops: [
        { offset: 0, color: rgba(255, 0, 0), midpoint: 0.25 },
        { offset: 1, color: rgba(0, 0, 255) },
      ],
    });
    expect(g).toEqual({ value: 'linear-gradient(160deg, #f00 0%, 25%, #00f 100%)', exact: true });
  });

  it('builds Google Fonts links per family', () => {
    expect(googleFontLinks({ 'Open Sans': ['400 normal', '700 italic'] })).toEqual([
      'https://fonts.googleapis.com/css2?family=Open+Sans:ital,wght@0,400;1,700&display=swap',
    ]);
  });
});

describe('emitDocument', () => {
  it('emits a rounded rect with shadow as a native box', () => {
    const doc = createDocument({ name: 'Test', width: 200, height: 100 });
    const rect: ShapeNode = {
      ...nodeDefaults(), id: 'btn', name: 'Button', type: 'shape', parent: null,
      x: 10, y: 20, width: 150, height: 40, primitive: 'rect', radii: [8, 8, 8, 8],
      fill: { type: 'solid', color: rgba(255, 122, 0) },
      effects: [{ type: 'dropShadow', enabled: true, blendMode: 'multiply', opacity: 0.5, color: rgba(0, 0, 0), angle: 90, distance: 4, size: 8, spread: 0 }],
    };
    appendChild(doc, doc.root, rect);
    const out = emitDocument(doc);
    expect(out.html).toContain('<div class="button" data-node="btn"></div>');
    expect(out.css).toContain('background-color: #ff7a00;');
    expect(out.css).toContain('border-radius: 8px;');
    expect(out.css).toContain('box-shadow: 0px 4px 6.53px 0px rgb(0 0 0 / 0.5);');
    expect(out.report.entries[0]).toMatchObject({ category: 'native', reasons: [] });
  });

  it('applies user-authored custom CSS over generated declarations', () => {
    const doc = createDocument({ name: 'C', width: 100, height: 100 });
    const rect: ShapeNode = {
      ...nodeDefaults(), id: 'r', name: 'Card', type: 'shape', parent: null, x: 0, y: 0, width: 50, height: 50,
      primitive: 'rect', radii: [4, 4, 4, 4], fill: { type: 'solid', color: rgba(0, 0, 0) },
      customCss: { 'border-radius': '12px', cursor: 'pointer', 'background-color': 'unset' },
    };
    appendChild(doc, doc.root, rect);
    const css = emitDocument(doc).css;
    const rule = css.slice(css.indexOf('.card {'));
    expect(rule).toContain('border-radius: 12px;');
    expect(rule).toContain('cursor: pointer;');
    expect(rule).not.toContain('background-color');
    expect(rule).not.toContain('border-radius: 4px');
  });

  it('positions point text by its baseline', () => {
    const doc = createDocument({ name: 'T', width: 400, height: 200 });
    const text: TextNode = {
      ...nodeDefaults(), id: 't', name: 'Title', type: 'text', parent: null,
      text: {
        content: 'Hello', mode: 'point', orientation: 'horizontal', paragraph: { align: 'left' }, baseline: { x: 50, y: 100 },
        runs: [{ start: 0, end: 5, fontFamily: 'Anton', fontWeight: 400, fontStyle: 'normal', fontSize: 100, letterSpacing: 0, color: rgba(0, 0, 0) }],
      },
    };
    appendChild(doc, doc.root, text);
    const metrics = { ascent: 0.9, descent: 0.3 };
    const out = emitDocument(doc, { fontMetrics: () => metrics });
    // line-height 120px; content 120px → half-leading 0; baseline at 90px from top → top = 100 - 90
    expect(out.css).toContain('left: 50px;');
    expect(out.css).toContain('top: 10px;');
    expect(out.html).toContain('<h1 class="title" data-node="t">Hello</h1>');
    expect(out.fonts).toEqual({ Anton: ['400 normal'] });
  });
});

describe('poster fixture end to end', () => {
  const doc = importPsd(writeFixture(buildPoster()), { fileName: 'poster.psd' });
  const out = emitDocument(doc);
  const entry = (name: string) => out.report.entries.find((e) => e.name === name)!;

  it('converts every layer and reports a category for each', () => {
    expect(out.report.entries).toHaveLength(Object.keys(doc.nodes).length - 1);
    expect(entry('Background').category).toBe('native');
    expect(entry('Button').category).toBe('native');
    expect(entry('Sun').category).toBe('native');
    expect(entry('Hero Photo').category).toBe('raster');
    expect(entry('Grain').category).toBe('raster');
  });

  it('reports approximations with reasons', () => {
    expect(entry('Vivid Texture').reasons).toContain('blend:vivid-light→overlay');
    expect(entry('Title').category).toBe('approximated');
    expect(entry('Title').reasons).toContain('effect:bevel');
  });

  it('generates CSS for gradients, masks, blend modes and text', () => {
    expect(out.css).toMatch(/linear-gradient\(160deg, #ff5e3a 0%, #d6249f 55%, #28145a 100%\)/);
    expect(out.css).toContain('mix-blend-mode: overlay;');
    expect(out.css).toContain('mask-image: url("assets/masks/');
    expect(out.css).toContain('filter: drop-shadow(');
    expect(out.html).toContain('SUMMER<br>FEST');
    expect(out.html).toMatch(/<div class="content psdc-group"/);
  });

  it('keeps hidden layers but hides them', () => {
    expect(out.css).toMatch(/\.hidden-layer \{[^}]*display: none;/);
  });

  it('exports a standalone project with an organised folder structure', () => {
    const { files, assetPaths } = exportProject(doc);
    const keys = [...files.keys()];
    expect(keys).toEqual(
      expect.arrayContaining([
        'index.html',
        'README.md',
        'css/reset.css',
        'css/fonts.css',
        'css/tokens.css',
        'css/composition.css',
        'js/fit.js',
        'data/composition.json',
        'data/report.json',
        'data/layers.json',
        'reference/report.html',
      ]),
    );
    // assets mirror the Photoshop group structure and are named after layers
    expect(keys).toContain('assets/images/content/hero-photo.png');
    expect(keys).toContain('assets/masks/content/hero-photo.png');
    expect(keys).toContain('assets/images/grain.png');
    expect(Object.values(assetPaths)).toContain('assets/images/content/hero-photo.png');

    const pngs = [...files.entries()].filter(([k]) => k.endsWith('.png'));
    expect(pngs.length).toBeGreaterThan(2);
    for (const [, bytes] of pngs) expect([...(bytes as Uint8Array).slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"

    const html = files.get('index.html') as string;
    expect(html).toContain('<link rel="stylesheet" href="css/composition.css">');
    expect(html).toContain('src="assets/images/content/hero-photo.png"');
    expect(html).not.toContain('data-node=');
    expect(files.get('css/fonts.css')).toContain('fonts.googleapis.com/css2?family=Anton');
    expect(files.get('css/composition.css')).toContain('/* Content / Hero Photo · image · raster */');
    // masks are embedded (file:// blocks CSS mask files) and kept out of composition.css
    expect(files.get('css/composition.css')).not.toContain('mask-image');
    expect(files.get('css/masks.css')).toMatch(/\.hero-photo \{\n {2}-webkit-mask-image: url\("data:image\/png;base64,/);
    expect(html).toContain('<link rel="stylesheet" href="css/masks.css">');

    const layers = JSON.parse(files.get('data/layers.json') as string);
    expect(layers.find((l: { path: string }) => l.path === 'Content / Hero Photo')).toMatchObject({
      selector: '.hero-photo',
      category: 'raster',
      files: ['assets/images/content/hero-photo.png', 'assets/masks/content/hero-photo.png'],
    });
    const readme = files.get('README.md') as string;
    expect(readme).toContain('├── assets/');
    expect(readme).toContain('| Content / Hero Photo | image | `.hero-photo` |');
  });

  it('formats a readable text report', () => {
    const text = formatReport(out.report);
    expect(text).toContain('poster (540×675)');
    expect(text).toContain('Vivid Texture');
  });
});

describe('multiple fills', () => {
  it('stacks extra fills above the base fill (CSS background layers, SVG paths)', async () => {
    const { appendChild, createDocument, nodeDefaults } = await import('@psdc/model');
    const doc = createDocument({ name: 'Fills', width: 100, height: 100 });
    const base = { ...nodeDefaults(), parent: null, width: 50, height: 50, type: 'shape' as const, fill: { type: 'solid' as const, color: { r: 255, g: 0, b: 0, a: 1 } } };
    const grad = { type: 'gradient' as const, kind: 'linear' as const, angle: 90, scale: 1, reverse: false, stops: [{ offset: 0, color: { r: 0, g: 0, b: 0, a: 0 } }, { offset: 1, color: { r: 0, g: 0, b: 255, a: 1 } }] };
    appendChild(doc, doc.root, { ...base, id: 'box', name: 'Box', primitive: 'rect', fills: [{ type: 'solid', color: { r: 0, g: 255, b: 0, a: 0.5 } }, grad] });
    appendChild(doc, doc.root, { ...base, id: 'path', name: 'Path', primitive: 'path', path: 'M0 0L50 0L25 50Z', fills: [grad] });
    const out = emitDocument(doc);
    // top fill first: the gradient, then the green solid as a flat gradient layer; the red base is the background colour
    const rule = /\.box \{([^}]*)\}/.exec(out.css)![1]!;
    expect(rule).toContain('background-color: #f00');
    const layers = /background-image: (.*);/.exec(rule)![1]!;
    expect(layers.indexOf('linear-gradient(90deg')).toBe(0); // the top fill comes first
    expect(layers).toContain('linear-gradient(rgb(0 255 0 / 0.5), rgb(0 255 0 / 0.5))');
    expect(out.html.match(/<path d="M0 0L50 0L25 50Z"/g)!.length).toBe(2);
    expect(out.html).toContain('fill="url(#path-fill-2)"');
  });
});

describe('export options (Phase 7)', () => {
  it('writes pre-encoded images under their own extension, and embedded fonts', async () => {
    const { appendChild, createDocument, nodeDefaults } = await import('@psdc/model');
    const { exportProject, singleFileHtml } = await import('../src/index.ts');
    const doc = createDocument({ name: 'Export', width: 20, height: 10 });
    doc.assets.pic = { kind: 'image', path: 'assets/images/pic.png', mime: 'image/png', width: 1, height: 1, rgba: new Uint8ClampedArray([255, 0, 0, 255]) };
    appendChild(doc, doc.root, { ...nodeDefaults(), id: 'pic', name: 'Photo', parent: null, type: 'image', assetId: 'pic', width: 1, height: 1 });
    const webp = new Uint8Array([82, 73, 70, 70]);
    const out = exportProject(doc, { encodedAssets: { pic: { data: webp, ext: 'webp' } }, fonts: { css: '@font-face { font-family: "X"; src: url("../assets/fonts/x.woff2"); }', files: { 'assets/fonts/x.woff2': new Uint8Array([1]) } } });
    expect(out.files.get('assets/images/photo.webp')).toBe(webp);
    expect(out.files.get('index.html') as string).toContain('assets/images/photo.webp');
    expect(out.files.get('css/fonts.css') as string).toContain('url("../assets/fonts/x.woff2")');
    expect(out.files.get('assets/fonts/x.woff2')).toBeTruthy();

    // single file: everything inline, sketches through srcdoc
    appendChild(doc, doc.root, { ...nodeDefaults(), id: 'sk', name: 'Sketch', parent: null, type: 'code', runtime: 'canvas', entry: 'sk.js', code: '', props: {}, width: 5, height: 5 } as never);
    const html = singleFileHtml(doc, { encodedAssets: { pic: { data: webp, ext: 'webp' } }, codePages: { sk: '<p class="x">"hi"</p>' }, fontCss: '@font-face{}' });
    expect(html).toContain('src="data:image/webp;base64,UklGRg=="');
    expect(html).toContain('srcdoc="&lt;p class=&quot;x&quot;&gt;&quot;hi&quot;&lt;/p&gt;"');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).toContain('@font-face{}');
  });
});

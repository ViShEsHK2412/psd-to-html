import {
  absolutePosition,
  isContainer,
  round,
  SlugRegistry,
  type Asset,
  type CompositionDocument,
  type Effect,
  type ImageAsset,
  type Paint,
  type Node,
  type ShapeNode,
  type TextNode,
  type TextRun,
} from '@psdc/model';
import { lowerAdjustment } from './adjustments.ts';
import type { ConversionReport, ReportCategory, ReportEntry } from './report.ts';
import {
  boxShadow,
  cssBlendMode,
  cssColor,
  cssFontFamily,
  cssPaint,
  cssPx as px,
  dropShadowFilter,
  escapeHtml,
  shadowGeometry, softGeometry,
  textShadow,
} from './values.ts';

export interface FontMetrics {
  /** ascender as a fraction of the font size (e.g. 0.93) */
  ascent: number;
  /** descender as a positive fraction of the font size (e.g. 0.24) */
  descent: number;
}

export interface EmitOptions {
  /** URL used for an asset in the generated markup/CSS. Default: the asset's `path`. */
  assetUrl?: (assetId: string, asset: Asset) => string;
  /**
   * URL used for an asset inside CSS mask-image. Default: assetUrl. Exports use data URIs here,
   * because browsers refuse mask images loaded from file:// (masks are CORS fetches).
   */
  maskAssetUrl?: (assetId: string, asset: Asset) => string;
  /** put mask-image declarations in a separate stylesheet (EmitResult.maskCss). Default false. */
  separateMaskCss?: boolean;
  /** add data-node="<id>" attributes (needed by the editor). Default true. */
  dataAttributes?: boolean;
  /** emit hidden layers with display:none (true) or drop them (false). Default true. */
  includeHidden?: boolean;
  /** font metrics per CSS family; unknown families use DEFAULT_METRICS */
  fontMetrics?: (family: string) => FontMetrics | undefined;
  /** generic fallback appended to every font-family. Default "sans-serif". */
  fallbackFont?: string;
  /** precede each layer rule with a comment naming its Photoshop layer path. Default false. */
  comments?: boolean;
  /**
   * Page URL for a code layer (exports): the layer becomes a sandboxed iframe running its sketch.
   * Without it (or when it returns undefined) a code layer is an empty placeholder element.
   */
  codeFrameUrl?: (nodeId: string) => string | undefined;
  /** A code layer's page as markup, embedded with srcdoc (single-file exports); wins over codeFrameUrl. */
  codeFrameSrcdoc?: (nodeId: string) => string | undefined;
}

/** Typical ascender/descender for Latin text faces; replaced by real metrics once fonts are resolved. */
export const DEFAULT_METRICS: FontMetrics = { ascent: 0.93, descent: 0.24 };

export interface EmitResult {
  /** the stage element markup */
  html: string;
  css: string;
  report: ConversionReport;
  /** asset ids referenced by the output */
  usedAssets: string[];
  /** fonts used: family → set of "weight style" */
  fonts: Record<string, string[]>;
  /** stage class name */
  stageClass: string;
  /** node id → CSS class used for it */
  classes: Record<string, string>;
  /** mask-image rules, when separateMaskCss is set (otherwise empty) */
  maskCss: string;
}

type Decls = [string, string][];

interface Lowering {
  category: ReportCategory;
  reasons: string[];
  notes: string[];
}

const SHAPE_PRIMITIVES_AS_BOX = new Set(['rect', 'ellipse']);

export function emitDocument(doc: CompositionDocument, options: EmitOptions = {}): EmitResult {
  return new Emitter(doc, options).run();
}

class Emitter {
  private slugs = new SlugRegistry();
  private rules: string[] = [];
  private entries: ReportEntry[] = [];
  private classes: Record<string, string> = {};
  private svgFilters: string[] = [];
  private maskRules: string[] = [];
  private used = new Set<string>();
  private fonts = new Map<string, Set<string>>();
  private readonly opts: Required<Omit<EmitOptions, 'fontMetrics' | 'maskAssetUrl' | 'codeFrameUrl' | 'codeFrameSrcdoc'>> & Pick<EmitOptions, 'fontMetrics' | 'maskAssetUrl' | 'codeFrameUrl' | 'codeFrameSrcdoc'>;

  private readonly doc: CompositionDocument;

  constructor(doc: CompositionDocument, options: EmitOptions) {
    this.doc = doc;
    this.opts = {
      assetUrl: options.assetUrl ?? ((_id, a) => ('path' in a ? a.path : '')),
      dataAttributes: options.dataAttributes ?? true,
      includeHidden: options.includeHidden ?? true,
      fallbackFont: options.fallbackFont ?? 'sans-serif',
      comments: options.comments ?? false,
      separateMaskCss: options.separateMaskCss ?? false,
      maskAssetUrl: options.maskAssetUrl,
      fontMetrics: options.fontMetrics,
      codeFrameUrl: options.codeFrameUrl,
      codeFrameSrcdoc: options.codeFrameSrcdoc,
    };
  }

  run(): EmitResult {
    const stage = this.doc.nodes[this.doc.root]!;
    const stageClass = this.slugs.take(stage.name || 'stage');
    const stageDecls: Decls = [
      ['position', 'relative'],
      ['width', px(this.doc.width)],
      ['height', px(this.doc.height)],
      ['overflow', 'hidden'],
      ['isolation', 'isolate'],
    ];
    if (stage.type === 'stage' && stage.background) {
      const p = cssPaint(stage.background);
      if (p?.color) stageDecls.push(['background-color', p.color]);
      if (p?.image) stageDecls.push(['background-image', p.image]);
    }
    this.rule(`.${stageClass}`, stageDecls);
    this.rule(`.${stageClass} *`, [['box-sizing', 'border-box'], ['margin', '0']]);
    this.rule(`.${stageClass} > *, .${stageClass} .psdc-group > *`, [['position', 'absolute']]);

    const children = isContainer(stage) ? stage.children.map((c) => this.node(c, 1)).filter(Boolean) : [];
    if (this.svgFilters.length) {
      // Adjustment layers must not recolor the page behind the composition.
      stageDecls.push(['filter', 'opacity(1)']);
      this.rules[0] = this.rules[0]!.replace(/\n\}$/, `\n  filter: opacity(1);\n}`);
      this.rule(`.${stageClass} > .psdc-filters`, [['position', 'absolute'], ['width', '0'], ['height', '0'], ['overflow', 'hidden']]);
      children.unshift(`  <svg class="psdc-filters" width="0" height="0" aria-hidden="true" focusable="false"><defs>\n    ${this.svgFilters.join('\n    ')}\n  </defs></svg>`);
    }
    const attrs = this.attrs(stage);
    const html = `<div class="${stageClass}"${attrs}>\n${children.join('\n')}\n</div>`;

    const fonts: Record<string, string[]> = {};
    for (const [family, set] of this.fonts) fonts[family] = [...set].sort();

    return {
      html,
      css: this.rules.join('\n\n') + '\n',
      report: buildReport(this.doc, this.entries),
      usedAssets: [...this.used],
      fonts,
      stageClass,
      classes: this.classes,
      maskCss: this.maskRules.length ? `${this.maskRules.join('\n\n')}\n` : '',
    };
  }

  // ---------------------------------------------------------------------------

  private attrs(node: Node): string {
    const base = this.opts.dataAttributes ? ` data-node="${escapeHtml(node.id)}"` : '';
    return base + userAttributes(node);
  }

  /** The element to emit: the user's semantic tag when allowed for this kind of element. */
  private tag(node: Node, fallback: string): string {
    const t = node.tag?.toLowerCase();
    return t && ALLOWED_TAGS.has(t) ? t : fallback;
  }

  private rule(selector: string, decls: Decls, comment?: string): void {
    if (!decls.length) return;
    // Layer names are untrusted: neutralize comment terminators and anything that could close a <style> tag.
    const safe = comment?.replaceAll('*/', '* /').replace(/</g, '‹').replace(/>/g, '›');
    const head = safe && this.opts.comments ? `/* ${safe} */\n` : '';
    this.rules.push(`${head}${selector} {\n${decls.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`);
  }

  private maskUrl(assetId: string): string {
    const asset = this.doc.assets[assetId];
    if (!asset) return '';
    this.used.add(assetId);
    return (this.opts.maskAssetUrl ?? this.opts.assetUrl)(assetId, asset);
  }

  private url(assetId: string): string {
    const asset = this.doc.assets[assetId];
    if (!asset) return '';
    this.used.add(assetId);
    return this.opts.assetUrl(assetId, asset);
  }

  private report(node: Node, low: Lowering): void {
    this.entries.push({
      id: node.id,
      name: node.name,
      type: node.type,
      path: node.source?.kind === 'psd' ? node.source.path : [node.name],
      category: low.category,
      reasons: low.reasons,
      notes: low.notes,
      visible: node.visible,
    });
  }

  private node(id: string, depth: number): string {
    const node = this.doc.nodes[id]!;
    if (!node.visible && !this.opts.includeHidden) return '';
    const indent = '  '.repeat(depth);
    const cls = this.slugs.take(node.name);
    this.classes[node.id] = cls;
    const low: Lowering = { category: 'native', reasons: [], notes: [] };
    const decls: Decls = [];
    let markup: string;

    // A layer rendered by a raster backend (its effects have no CSS form): an image of the layer as
    // Photoshop draws it. Opacity, fill, mask and transform are in the pixels; blend mode,
    // visibility and clipping still apply here.
    const fx = node.meta?.effectsRender as { assetId: string; dx?: number; dy?: number; left?: number; top?: number } | undefined;
    if (fx && node.type !== 'group' && node.type !== 'adjustment' && this.doc.assets[fx.assetId]) {
      const asset = this.doc.assets[fx.assetId] as ImageAsset;
      // dx/dy: offset from the layer (moves with it); left/top: older renders, in document coordinates
      let left: number;
      let top: number;
      if (fx.dx !== undefined && fx.dy !== undefined) {
        left = node.x + fx.dx;
        top = node.y + fx.dy;
      } else {
        const parentAbs = node.parent ? absolutePosition(this.doc, node.parent) : { x: 0, y: 0 };
        left = (fx.left ?? 0) - parentAbs.x;
        top = (fx.top ?? 0) - parentAbs.y;
      }
      decls.push(['left', px(left)], ['top', px(top)], ['width', px(asset.width)], ['height', px(asset.height)]);
      low.category = 'raster';
      low.notes.push('fallback:effects-rendered-by-photocraft');
      const tag = node.type === 'text' ? ` alt="${escapeHtml(node.text.content.replace(/\n/g, ' '))}"` : ' alt=""';
      markup = `${indent}<img class="${cls}"${this.attrs(node)} src="${escapeHtml(this.url(fx.assetId))}" width="${asset.width}" height="${asset.height}"${tag} draggable="false">`;
      this.common({ ...node, opacity: 1, fillOpacity: 1, mask: undefined, transform: undefined, rotation: 0, effects: [] } as Node, cls, decls, low);
      const layerPath = node.source?.kind === 'psd' ? node.source.path.join(' / ') : node.name;
      this.rule(`.${cls}`, decls, `${layerPath} · ${node.type} · raster`);
      this.report(node, low);
      return markup;
    }

    switch (node.type) {
      case 'group':
        markup = this.group(node, cls, decls, low, depth, indent);
        break;
      case 'image':
        markup = this.image(node, cls, decls, low, indent);
        break;
      case 'shape':
        markup = this.shape(node, cls, decls, low, indent);
        break;
      case 'text':
        markup = this.text(node, cls, decls, low, indent);
        break;
      case 'adjustment': {
        // the PSD this layer came from (a placed PSD has its own colour mode and bit depth)
        const src = (node.source?.kind === 'psd' ? this.doc.sources[node.source.sourceId] : undefined) ?? this.doc.sources.psd;
        const adj = lowerAdjustment(node.kind, node.params, `${cls}-filter`, { bitDepth: src?.bitDepth, colorMode: src?.colorMode });
        if (!adj) {
          low.category = 'unsupported';
          low.reasons.push(`adjustment:${node.kind}`);
          markup = `${indent}<!-- adjustment layer "${escapeHtml(node.name)}" (${escapeHtml(node.kind)}) has no web equivalent yet -->`;
          this.report(node, low);
          return markup;
        }
        // The element covers the adjustment's area; backdrop-filter recolors everything behind it.
        decls.push(...this.box(node), ['pointer-events', 'none'], ['-webkit-backdrop-filter', adj.backdropFilter], ['backdrop-filter', adj.backdropFilter]);
        if (adj.svgFilter) this.svgFilters.push(adj.svgFilter);
        low.reasons.push(...adj.reasons);
        if (node.blendMode !== 'normal' && node.blendMode !== 'pass-through') low.reasons.push(`adjustment:blend-${node.blendMode}-ignored`);
        // Photoshop applies adjustments in the document's color space; browsers work in RGB.
        const mode = this.doc.sources.psd?.colorMode;
        if (mode && mode !== 'RGB') low.reasons.push(`adjustment:applied-in-rgb-not-${mode.toLowerCase()}`);
        if ((this.doc.sources.psd?.bitDepth ?? 8) === 32) low.reasons.push('adjustment:32-bit-document-uses-linear-light');
        markup = `${indent}<div class="${cls}"${this.attrs(node)} aria-hidden="true"></div>`;
        break;
      }
      case 'code': {
        decls.push(...this.box(node));
        const srcdoc = this.opts.codeFrameSrcdoc?.(node.id);
        const src = srcdoc === undefined ? this.opts.codeFrameUrl?.(node.id) : undefined;
        if (srcdoc !== undefined) {
          decls.push(['border', '0'], ['display', 'block']);
          // srcdoc + sandbox without allow-same-origin: the sketch still runs in an opaque origin
          markup = `${indent}<iframe class="${cls}"${this.attrs(node)} srcdoc="${escapeHtml(srcdoc)}" title="${escapeHtml(node.name)}" sandbox="allow-scripts"></iframe>`;
        } else if (src) {
          decls.push(['border', '0'], ['display', 'block']);
          markup = `${indent}<iframe class="${cls}"${this.attrs(node)} src="${escapeHtml(src)}" title="${escapeHtml(node.name)}" sandbox="allow-scripts"></iframe>`;
        } else markup = `${indent}<div class="${cls}"${this.attrs(node)} data-code="${escapeHtml(node.runtime)}:${escapeHtml(node.entry)}"></div>`;
        break;
      }
      case 'stage':
        return '';
    }

    this.common(node, cls, decls, low);
    // User-authored declarations (from the CSS editor) win over generated ones; "unset" removes one.
    if (node.customCss) {
      for (const [prop, value] of Object.entries(node.customCss)) {
        const i = decls.findIndex(([k]) => k === prop);
        if (value === 'unset' && i >= 0) decls.splice(i, 1);
        else if (i >= 0) decls[i] = [prop, value];
        else if (value !== 'unset') decls.push([prop, value]);
      }
    }
    if (low.reasons.length && low.category !== 'unsupported') low.category = 'approximated';
    const layerPath = node.source?.kind === 'psd' ? node.source.path.join(' / ') : node.name;
    this.rule(`.${cls}`, decls, `${layerPath} · ${node.type} · ${low.category}`);
    this.report(node, low);
    return markup;
  }

  /** Position and size in the parent's coordinate space. */
  private box(node: Node): Decls {
    return [
      ['left', px(node.x)],
      ['top', px(node.y)],
      ['width', px(node.width)],
      ['height', px(node.height)],
    ];
  }

  /** Opacity, blend mode, visibility, transform, masks and clipping — shared by all node types. */
  private common(node: Node, cls: string, decls: Decls, low: Lowering): void {
    // Fill opacity can only be folded into opacity when nothing else (effects) is drawn.
    let opacity = node.opacity;
    if (node.type === 'image' && node.fillOpacity < 1) {
      opacity *= node.fillOpacity;
      if (node.effects.some((e) => e.enabled)) low.reasons.push('fill-opacity-with-effects');
    }
    if (opacity < 1) decls.push(['opacity', String(round(opacity, 3))]);

    if (node.blendMode !== 'normal' && node.blendMode !== 'pass-through' && node.type !== 'adjustment') {
      const blend = cssBlendMode(node.blendMode);
      if (blend.value !== 'normal') decls.push(['mix-blend-mode', blend.value]);
      if (!blend.exact) low.reasons.push(`blend:${node.blendMode}→${blend.value}`);
    }

    if (!node.visible) decls.push(['display', 'none']);

    if (node.type !== 'text') {
      if (node.transform) {
        decls.push(['transform-origin', '0 0'], ['transform', `matrix(${node.transform.map((v) => round(v, 5)).join(', ')})`]);
      } else if (node.rotation) {
        decls.push(['transform-origin', '0 0'], ['transform', `rotate(${round(node.rotation, 3)}deg)`]);
      }
    }

    // Masks: own raster mask + clipping base are combined as intersecting mask layers.
    const maskLayers: { image: string; position: string; size: string }[] = [];
    if (node.mask?.type === 'raster') {
      const m = node.mask;
      maskLayers.push({ image: `url("${this.maskUrl(m.assetId)}")`, position: `${px(m.x)} ${px(m.y)}`, size: `${px(m.width)} ${px(m.height)}` });
      const coversNode = m.x <= 0 && m.y <= 0 && m.x + m.width >= node.width && m.y + m.height >= node.height;
      if (m.defaultColor > 0 && !coversNode) low.reasons.push('mask:inverted-default-color');
      if (m.feather) low.reasons.push('mask:feather-not-applied');
    } else if (node.mask?.type === 'vector') {
      decls.push(['clip-path', `path(${node.mask.fillRule === 'evenodd' ? 'evenodd, ' : ''}'${node.mask.path}')`]);
    }
    if (node.clipped) {
      const clip = this.clipMask(node, low);
      if (clip) maskLayers.push(clip);
    }
    if (maskLayers.length) {
      const join = (k: 'image' | 'position' | 'size') => maskLayers.map((l) => l[k]).join(', ');
      const repeat = maskLayers.map(() => 'no-repeat').join(', ');
      for (const prefix of ['-webkit-', '']) {
        decls.push([`${prefix}mask-position`, join('position')], [`${prefix}mask-size`, join('size')], [`${prefix}mask-repeat`, repeat]);
      }
      const images: Decls = [['-webkit-mask-image', join('image')], ['mask-image', join('image')]];
      if (this.opts.separateMaskCss) {
        this.maskRules.push(`.${cls} {\n${images.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`);
      } else decls.push(...images);
      if (maskLayers.length > 1) decls.push(['-webkit-mask-composite', 'source-in'], ['mask-composite', 'intersect']);
    }
  }

  /** Builds a mask layer from the clipping base (nearest non-clipped sibling below). */
  private clipMask(node: Node, low: Lowering): { image: string; position: string; size: string } | undefined {
    const parent = node.parent ? this.doc.nodes[node.parent] : undefined;
    if (!parent || !isContainer(parent)) return undefined;
    const idx = parent.children.indexOf(node.id);
    let base: Node | undefined;
    for (let i = idx - 1; i >= 0; i--) {
      const sib = this.doc.nodes[parent.children[i]!]!;
      if (!sib.clipped) {
        base = sib;
        break;
      }
    }
    if (!base) return undefined;
    const position = `${px(base.x - node.x)} ${px(base.y - node.y)}`;
    const size = `${px(base.width)} ${px(base.height)}`;
    if (base.type === 'image') {
      return { image: `url("${this.maskUrl(base.assetId)}")`, position, size };
    }
    if (base.type === 'shape') {
      return { image: `url("${shapeMaskDataUrl(base)}")`, position, size };
    }
    const render = base.meta?.renderAssetId;
    if (typeof render === 'string' && this.doc.assets[render]) {
      low.reasons.push(`clip:${base.type}-base-uses-raster`);
      return { image: `url("${this.maskUrl(render)}")`, position, size };
    }
    low.reasons.push(`clip:${base.type}-base-unsupported`);
    return undefined;
  }

  // ---------------------------------------------------------------------------

  private group(node: Extract<Node, { type: 'group' }>, cls: string, decls: Decls, low: Lowering, depth: number, indent: string): string {
    decls.push(...this.box(node));
    // A placed PSD shows its own canvas only, like a placed file in Photoshop.
    if (node.placement) decls.push(['overflow', 'hidden']);
    const passThrough = node.blendMode === 'pass-through';
    if (!passThrough) decls.push(['isolation', 'isolate']);
    else if (node.opacity < 1) low.reasons.push('group:pass-through-with-opacity-isolates');
    const fx = this.effects(node, 'filter');
    if (fx.filters.length) decls.push(['filter', fx.filters.join(' ')]);
    // An isolated group limits its adjustment layers to its own contents: making it a
    // "backdrop root" (any filter does) stops backdrop-filter from reaching layers below the group.
    else if (!passThrough && this.hasAdjustmentChild(node)) decls.push(['filter', 'opacity(1)']);
    low.reasons.push(...fx.reasons);
    low.notes.push(...fx.notes);
    const children = node.children.map((c) => this.node(c, depth + 1)).filter(Boolean).join('\n');
    const tag = this.tag(node, 'div');
    return `${indent}<${tag} class="${cls} psdc-group"${this.attrs(node)}>\n${children}\n${indent}</${tag}>`;
  }

  private image(node: Extract<Node, { type: 'image' }>, cls: string, decls: Decls, low: Lowering, indent: string): string {
    const asset = this.doc.assets[node.assetId] as ImageAsset | undefined;
    decls.push(...this.box(node));
    low.category = 'raster';
    low.notes.push(node.meta?.smartObject ? 'content:smart-object-pixels' : 'content:pixels');
    const fx = this.effects(node, 'filter');
    if (fx.filters.length) decls.push(['filter', fx.filters.join(' ')]);
    low.reasons.push(...fx.reasons);
    low.notes.push(...fx.notes);
    if (!asset || !asset.width) {
      return this.boxElement(node, cls, indent);
    }
    return `${indent}<img class="${cls}"${this.attrs(node)} src="${escapeHtml(this.url(node.assetId))}" width="${node.width}" height="${node.height}" alt="" draggable="false">`;
  }

  private shape(node: ShapeNode, cls: string, decls: Decls, low: Lowering, indent: string): string {
    decls.push(...this.box(node));
    const fillAlpha = node.fillOpacity;

    // Pattern fills have no CSS equivalent without the pattern pixels → use Photoshop's render.
    if (node.fill?.type === 'pattern') {
      return this.rasterFallback(node, cls, decls, low, indent, 'fill:pattern');
    }

    if (SHAPE_PRIMITIVES_AS_BOX.has(node.primitive)) {
      const paint = node.fill ? cssPaint(node.fill, fillAlpha) : undefined;
      if (paint && !paint.exact && node.fill?.type === 'gradient') low.reasons.push(`fill:${node.fill.kind}-gradient-approx`);
      const fx = this.effects(node, 'box');
      const backgrounds = [...fx.backgroundImages];
      let color = paint?.color;
      if (fx.colorOverride !== undefined) color = fx.colorOverride;
      // Extra fills sit above the base fill; CSS lists background layers top first.
      for (const extra of [...(node.fills ?? [])].reverse()) {
        const p = cssPaint(extra, fillAlpha);
        if (!p) low.reasons.push(`fill:${extra.type}-extra-fill`);
        else if (fx.colorOverride === undefined) backgrounds.push(p.image ?? `linear-gradient(${p.color}, ${p.color})`);
      }
      if (paint?.image && fx.colorOverride === undefined) backgrounds.push(paint.image);
      if (color) decls.push(['background-color', color]);
      if (backgrounds.length) decls.push(['background-image', backgrounds.join(', ')]);
      if (node.primitive === 'ellipse') decls.push(['border-radius', '50%']);
      else if (node.radii && node.radii.some((r) => r > 0)) {
        const [a, b, c, d] = node.radii;
        decls.push(['border-radius', a === b && b === c && c === d ? px(a) : [a, b, c, d].map(px).join(' ')]);
      }
      if (node.stroke) {
        const s = node.stroke;
        const sp = cssPaint(s.paint, s.opacity);
        if (sp?.color) {
          const offset = s.alignment === 'inside' ? -s.width : s.alignment === 'center' ? -s.width / 2 : 0;
          decls.push(['outline', `${px(s.width)} ${s.dash?.length ? 'dashed' : 'solid'} ${sp.color}`], ['outline-offset', px(offset)]);
        } else low.reasons.push('stroke:non-solid-paint');
      }
      if (fx.boxShadows.length) decls.push(['box-shadow', fx.boxShadows.join(', ')]);
      low.reasons.push(...fx.reasons);
      low.notes.push(...fx.notes);
      return this.boxElement(node, cls, indent);
    }

    // Arbitrary paths → inline SVG.
    low.category = 'svg';
    if (node.meta?.booleanOps) low.reasons.push('path:boolean-ops-approximated-by-fill-rule');
    const fx = this.effects(node, 'filter');
    if (fx.filters.length) decls.push(['filter', fx.filters.join(' ')]);
    low.reasons.push(...fx.reasons);
    low.notes.push(...fx.notes);
    let defs = '';
    let fillAttr = 'none';
    const fillPaint = fx.colorOverride !== undefined ? undefined : node.fill;
    // Extra fills: the same path again for each, above the base fill.
    let extraPaths = '';
    if (fx.colorOverride === undefined)
      (node.fills ?? []).forEach((extra, i) => {
        const f = this.svgPaint(extra, `${cls}-fill-${i + 2}`, fillAlpha, low);
        if (!f) return;
        defs += f.defs;
        extraPaths += `<path d="${node.path ?? ''}" fill="${f.fill}" fill-rule="${node.fillRule ?? 'nonzero'}"/>`;
      });
    if (fx.colorOverride !== undefined) fillAttr = fx.colorOverride;
    else if (fillPaint?.type === 'solid') fillAttr = cssColor(fillPaint.color, fillAlpha);
    else if (fillPaint?.type === 'gradient') {
      // SVG gradient in objectBoundingBox units, using the CSS angle convention.
      const gid = `${cls}-fill`;
      const rad = ((fillPaint.angle - 90) * Math.PI) / 180;
      const x1 = round(0.5 - Math.cos(rad) / 2, 4);
      const y1 = round(0.5 - Math.sin(rad) / 2, 4);
      const x2 = round(0.5 + Math.cos(rad) / 2, 4);
      const y2 = round(0.5 + Math.sin(rad) / 2, 4);
      const stops = fillPaint.stops
        .map((s) => `<stop offset="${round(s.offset, 4)}" stop-color="${cssColor({ ...s.color, a: 1 })}" stop-opacity="${round(s.color.a * fillAlpha, 3)}"/>`)
        .join('');
      defs += `<defs><linearGradient id="${gid}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient></defs>`;
      fillAttr = `url(#${gid})`;
      if (fillPaint.kind !== 'linear') low.reasons.push(`fill:${fillPaint.kind}-gradient-as-linear-in-svg`);
    }
    let strokeAttrs = '';
    if (node.stroke) {
      const s = node.stroke;
      const sp = s.paint.type === 'solid' ? cssColor(s.paint.color, s.opacity) : undefined;
      if (sp) {
        strokeAttrs = ` stroke="${sp}" stroke-width="${round(s.width, 2)}"`;
        if (s.lineCap) strokeAttrs += ` stroke-linecap="${s.lineCap}"`;
        if (s.lineJoin) strokeAttrs += ` stroke-linejoin="${s.lineJoin}"`;
        if (s.dash?.length) strokeAttrs += ` stroke-dasharray="${s.dash.map((d) => round(d, 2)).join(' ')}"`;
        if (s.alignment !== 'center') low.reasons.push(`stroke:${s.alignment}-drawn-centered`);
      } else low.reasons.push('stroke:non-solid-paint');
    }
    const svg =
      `<svg class="${cls}"${this.attrs(node)} width="${round(node.width, 2)}" height="${round(node.height, 2)}" viewBox="0 0 ${round(node.width, 2)} ${round(node.height, 2)}" overflow="visible">` +
      `${defs}<path d="${node.path ?? ''}" fill="${fillAttr}" fill-rule="${node.fillRule ?? 'nonzero'}"${extraPaths ? '' : strokeAttrs}/>${extraPaths}${extraPaths && strokeAttrs ? `<path d="${node.path ?? ''}" fill="none"${strokeAttrs}/>` : ''}</svg>`;
    return `${indent}${svg}`;
  }

  /** An SVG fill value (and its gradient definition) for a paint. */
  private svgPaint(p: Paint, id: string, alpha: number, low: Lowering): { fill: string; defs: string } | undefined {
    if (p.type === 'solid') return { fill: cssColor(p.color, alpha), defs: '' };
    if (p.type !== 'gradient') {
      low.reasons.push(`fill:${p.type}-extra-fill`);
      return undefined;
    }
    const rad = ((p.angle - 90) * Math.PI) / 180;
    const stops = p.stops.map((s) => `<stop offset="${round(s.offset, 4)}" stop-color="${cssColor({ ...s.color, a: 1 })}" stop-opacity="${round(s.color.a * alpha, 3)}"/>`).join('');
    return {
      fill: `url(#${id})`,
      defs: `<defs><linearGradient id="${id}" x1="${round(0.5 - Math.cos(rad) / 2, 4)}" y1="${round(0.5 - Math.sin(rad) / 2, 4)}" x2="${round(0.5 + Math.cos(rad) / 2, 4)}" y2="${round(0.5 + Math.sin(rad) / 2, 4)}">${stops}</linearGradient></defs>`,
    };
  }

  private rasterFallback(node: Node, cls: string, decls: Decls, low: Lowering, indent: string, reason: string): string {
    const render = node.meta?.renderAssetId;
    if (typeof render === 'string' && this.doc.assets[render]) {
      const asset = this.doc.assets[render] as ImageAsset;
      low.category = 'raster';
      low.notes.push(`fallback:${reason}`);
      // Photoshop's render covers the layer's pixel bounds, which may differ from the node box.
      const rb = node.meta?.renderBounds as { left: number; top: number } | undefined;
      if (rb) {
        const parentAbs = node.parent ? absolutePosition(this.doc, node.parent) : { x: 0, y: 0 };
        decls.splice(0, decls.length, ['left', px(rb.left - parentAbs.x)], ['top', px(rb.top - parentAbs.y)], ['width', px(asset.width)], ['height', px(asset.height)]);
      }
      return `${indent}<img class="${cls}"${this.attrs(node)} src="${escapeHtml(this.url(render))}" width="${asset.width}" height="${asset.height}" alt="" draggable="false">`;
    }
    low.category = 'unsupported';
    low.reasons.push(reason, 'no-raster-available');
    return this.boxElement(node, cls, indent);
  }

  private boxElement(node: Node, cls: string, indent: string): string {
    const tag = this.tag(node, 'div');
    return `${indent}<${tag} class="${cls}"${this.attrs(node)}></${tag}>`;
  }

  // ---------------------------------------------------------------------------
  // Text
  // ---------------------------------------------------------------------------

  private text(node: TextNode, cls: string, decls: Decls, low: Lowering, indent: string): string {
    const t = node.text;
    if (t.warped || t.orientation === 'vertical') {
      decls.push(...this.box(node));
      const alt = escapeHtml(t.content.replace(/\n/g, ' '));
      const out = this.rasterFallback(node, cls, decls, low, indent, t.warped ? 'text:warp' : 'text:vertical');
      return out.replace('alt=""', `alt="${alt}"`);
    }

    const first = t.runs[0]!;
    const parentAbs = node.parent ? absolutePosition(this.doc, node.parent) : { x: 0, y: 0 };
    const baseline = t.baseline ?? { x: parentAbs.x + node.x, y: parentAbs.y + node.y + first.fontSize };
    const lineHeight = first.lineHeight ?? first.fontSize * 1.2;
    const metrics = this.opts.fontMetrics?.(first.fontFamily);
    if (!metrics) low.notes.push('text:font-metrics-estimated');
    const m = metrics ?? DEFAULT_METRICS;
    // Distance from the top of the first line box to its baseline (CSS inline layout model).
    const baselineOffset = (lineHeight - (m.ascent + m.descent) * first.fontSize) / 2 + m.ascent * first.fontSize;

    const align = t.paragraph.align;
    let left: number;
    let top: number;
    let originX = '0';
    let shiftX = '';

    if (t.mode === 'box' && node.meta?.box) {
      const box = node.meta.box as { left: number; top: number; right: number; bottom: number };
      left = baseline.x + box.left - parentAbs.x;
      top = baseline.y + box.top - parentAbs.y;
      decls.push(['left', px(left)], ['top', px(top)], ['width', px(box.right - box.left)], ['height', px(box.bottom - box.top)]);
      decls.push(['white-space', 'pre-wrap'], ['overflow-wrap', 'break-word']);
      originX = px(-box.left);
      decls.push(['transform-origin', `${originX} ${px(-box.top)}`]);
      low.notes.push('text:box-wrapping-may-differ');
    } else {
      left = baseline.x - parentAbs.x;
      top = baseline.y - parentAbs.y - baselineOffset;
      decls.push(['left', px(left)], ['top', px(top)], ['white-space', 'pre']);
      if (align === 'center') {
        shiftX = 'translateX(-50%)';
        originX = '50%';
      } else if (align === 'right') {
        shiftX = 'translateX(-100%)';
        originX = '100%';
      }
      decls.push(['transform-origin', `${originX} ${px(baselineOffset)}`]);
    }

    const transforms = [shiftX, node.rotation ? `rotate(${round(node.rotation, 3)}deg)` : ''].filter(Boolean);
    if (transforms.length) decls.push(['transform', transforms.join(' ')]);
    else decls.pop(); // no transform → drop transform-origin

    if (align !== 'left') decls.push(['text-align', align]);
    if (t.paragraph.firstLineIndent) decls.push(['text-indent', px(t.paragraph.firstLineIndent)]);
    if (t.paragraph.startIndent) decls.push(['padding-left', px(t.paragraph.startIndent)]);
    if (t.paragraph.endIndent) decls.push(['padding-right', px(t.paragraph.endIndent)]);

    // Base run styles go on the element; other runs become spans.
    decls.push(...this.runDecls(first, node.fillOpacity, lineHeight));

    const fx = this.effects(node, 'text');
    if (fx.textShadows.length) decls.push(['text-shadow', fx.textShadows.join(', ')]);
    if (fx.textStroke) decls.push(...fx.textStroke);
    if (fx.colorOverride !== undefined) replaceDecl(decls, 'color', fx.colorOverride);
    if (fx.backgroundImages.length) {
      decls.push(['background-image', fx.backgroundImages.join(', ')], ['-webkit-background-clip', 'text'], ['background-clip', 'text']);
      replaceDecl(decls, 'color', 'transparent');
      if (fx.textShadows.length) low.reasons.push('text:gradient-overlay-with-shadow');
    }
    low.reasons.push(...fx.reasons);
    low.notes.push(...fx.notes);

    const body = t.runs
      .map((run, i) => {
        const content = escapeHtml(t.content.slice(run.start, run.end)).replace(/\n/g, '<br>');
        if (i === 0 && t.runs.length === 1) return content;
        const runDecls = diffDecls(this.runDecls(first, node.fillOpacity, lineHeight), this.runDecls(run, node.fillOpacity, lineHeight));
        if (!runDecls.length) return content;
        return `<span style="${escapeHtml(runDecls.map(([k, v]) => `${k}: ${v}`).join("; "))}">${content}</span>`;
      })
      .join('');

    for (const run of t.runs) this.useFont(run);
    const tag = this.tag(node, this.isHeading(node) ? 'h1' : 'p');
    return `${indent}<${tag} class="${cls}"${this.attrs(node)}>${body}</${tag}>`;
  }

  private hasAdjustmentChild(node: Node): boolean {
    return isContainer(node) && node.children.some((c) => this.doc.nodes[c]?.type === 'adjustment' && this.doc.nodes[c]!.visible);
  }

  /** The largest text on the stage becomes the h1; everything else is a paragraph. */
  private headingId: string | undefined | null = null;
  private isHeading(node: TextNode): boolean {
    if (this.headingId === null) {
      let best: { id: string; size: number } | undefined;
      for (const n of Object.values(this.doc.nodes)) {
        if (n.type !== 'text' || !n.visible) continue;
        const size = Math.max(...n.text.runs.map((r) => r.fontSize));
        if (!best || size > best.size) best = { id: n.id, size };
      }
      this.headingId = best?.id;
    }
    return this.headingId === node.id;
  }

  private runDecls(run: TextRun, fillOpacity: number, lineHeight: number): Decls {
    const d: Decls = [
      ['font-family', `${cssFontFamily(run.fontFamily)}, ${this.opts.fallbackFont}`],
      ['font-size', px(run.fontSize)],
      ['line-height', px(run.lineHeight ?? lineHeight)],
    ];
    d.push(['font-weight', String(run.fontWeight)]);
    if (run.fontStyle === 'italic') d.push(['font-style', 'italic']);
    if (run.letterSpacing) d.push(['letter-spacing', `${round(run.letterSpacing, 4)}em`]);
    d.push(['color', cssColor(run.color, fillOpacity)]);
    const deco = [run.underline ? 'underline' : '', run.strikethrough ? 'line-through' : ''].filter(Boolean);
    if (deco.length) d.push(['text-decoration', deco.join(' ')]);
    if (run.textTransform === 'uppercase') d.push(['text-transform', 'uppercase']);
    if (run.fontVariantCaps === 'small-caps') d.push(['font-variant-caps', 'small-caps']);
    if (run.baselineShift) d.push(['vertical-align', px(run.baselineShift)]);
    if (run.fauxBold) d.push(['-webkit-text-stroke', `${px(run.fontSize / 40)} currentColor`]);
    return d;
  }

  private useFont(run: TextRun): void {
    const set = this.fonts.get(run.fontFamily) ?? new Set<string>();
    set.add(`${run.fontWeight} ${run.fontStyle}`);
    this.fonts.set(run.fontFamily, set);
  }

  // ---------------------------------------------------------------------------
  // Effects
  // ---------------------------------------------------------------------------

  private effects(node: Node, target: 'box' | 'text' | 'filter') {
    const out = {
      boxShadows: [] as string[],
      textShadows: [] as string[],
      filters: [] as string[],
      backgroundImages: [] as string[],
      colorOverride: undefined as string | undefined,
      textStroke: undefined as Decls | undefined,
      reasons: [] as string[],
      notes: [] as string[],
      active: false,
    };
    const enabled = node.effects.filter((e) => e.enabled);
    out.active = enabled.length > 0;
    // Photoshop stacking is bottom→top; CSS shadow lists are top→bottom.
    const topDown = [...enabled].reverse();

    for (const e of topDown) {
      const color = (c: Parameters<typeof cssColor>[0]) => cssColor(c, e.opacity);
      switch (e.type) {
        case 'dropShadow':
        case 'innerShadow': {
          const g = shadowGeometry(e);
          const inner = e.type === 'innerShadow';
          if (target === 'box') out.boxShadows.push(boxShadow(g, color(e.color), inner));
          else if (inner) out.reasons.push(`effect:innerShadow-on-${node.type}`);
          else if (target === 'text') {
            out.textShadows.push(textShadow(g, color(e.color)));
            if (g.spread) out.reasons.push('effect:text-shadow-spread');
          } else {
            out.filters.push(dropShadowFilter(g, color(e.color)));
            if (g.spread) out.reasons.push('effect:drop-shadow-spread');
          }
          this.effectBlendNote(e, ['multiply', 'normal'], out.notes);
          break;
        }
        case 'outerGlow':
        case 'innerGlow': {
          const c = e.color ?? e.gradient?.stops[0]?.color;
          if (!c) break;
          if (e.gradient) out.reasons.push(`effect:${e.type}-gradient-as-solid`);
          const g = { x: 0, y: 0, ...softGeometry(e.size, e.spread) };
          if (target === 'box') out.boxShadows.push(boxShadow(g, color(c), e.type === 'innerGlow'));
          else if (e.type === 'innerGlow') out.reasons.push(`effect:innerGlow-on-${node.type}`);
          else if (target === 'text') out.textShadows.push(textShadow(g, color(c)));
          else out.filters.push(dropShadowFilter(g, color(c)));
          if (e.type === 'innerGlow' && e.source === 'center') out.reasons.push('effect:innerGlow-center');
          if (e.technique === 'precise') out.notes.push(`effect:${e.type}-precise-as-soft`);
          this.effectBlendNote(e, ['screen', 'normal'], out.notes);
          break;
        }
        case 'stroke': {
          const paint = cssPaint(e.paint, e.opacity);
          if (!paint?.color) {
            out.reasons.push('effect:stroke-non-solid');
            break;
          }
          if (target === 'box') {
            if (e.position === 'outside') out.boxShadows.unshift(`0 0 0 ${px(e.size)} ${paint.color}`);
            else if (e.position === 'inside') out.boxShadows.unshift(`inset 0 0 0 ${px(e.size)} ${paint.color}`);
            else out.boxShadows.unshift(`0 0 0 ${px(e.size / 2)} ${paint.color}`, `inset 0 0 0 ${px(e.size / 2)} ${paint.color}`);
          } else if (target === 'text') {
            const width = e.position === 'center' ? e.size : e.size * 2;
            out.textStroke = [['-webkit-text-stroke', `${px(width)} ${paint.color}`], ['paint-order', 'stroke fill']];
            if (e.position === 'inside') out.reasons.push('effect:text-stroke-inside');
          } else {
            out.reasons.push(`effect:stroke-on-${node.type}`);
          }
          break;
        }
        case 'colorOverlay':
        case 'gradientOverlay': {
          if (e.blendMode !== 'normal') out.reasons.push(`effect:${e.type}-blend-${e.blendMode}`);
          if (target === 'filter') {
            out.reasons.push(`effect:${e.type}-on-${node.type}`);
            break;
          }
          const paint = cssPaint(e.paint, e.opacity);
          if (!paint) break;
          if (paint.color && e.opacity >= 1) out.colorOverride = paint.color;
          else if (paint.color) out.backgroundImages.unshift(`linear-gradient(${paint.color}, ${paint.color})`);
          if (paint.image) out.backgroundImages.unshift(paint.image);
          break;
        }
        case 'patternOverlay':
        case 'bevel':
        case 'satin':
          out.reasons.push(`effect:${e.type}`);
          break;
      }
    }
    return out;
  }

  private effectBlendNote(e: Effect, accepted: string[], notes: string[]): void {
    if (!accepted.includes(e.blendMode)) notes.push(`effect:${e.type}-blend-${e.blendMode}-ignored`);
  }
}

function replaceDecl(decls: Decls, prop: string, value: string): void {
  const i = decls.findIndex(([k]) => k === prop);
  if (i >= 0) decls[i] = [prop, value];
  else decls.push([prop, value]);
}

function diffDecls(base: Decls, run: Decls): Decls {
  const b = new Map(base);
  return run.filter(([k, v]) => b.get(k) !== v);
}

/** SVG data URL with the shape's silhouette, for use as a CSS mask (clipping masks). */
function shapeMaskDataUrl(shape: ShapeNode): string {
  const w = round(shape.width, 2);
  const h = round(shape.height, 2);
  let body: string;
  if (shape.primitive === 'ellipse') body = `<ellipse cx='${w / 2}' cy='${h / 2}' rx='${w / 2}' ry='${h / 2}'/>`;
  else if (shape.primitive === 'rect') {
    const r = shape.radii?.[0] ?? 0;
    body = `<rect width='${w}' height='${h}' rx='${r}'/>`;
  } else body = `<path fill-rule='${shape.fillRule ?? 'nonzero'}' d='${shape.path ?? ''}'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
}

function buildReport(doc: CompositionDocument, entries: ReportEntry[]): ConversionReport {
  const counts: Record<ReportCategory, number> = { native: 0, svg: 0, raster: 0, approximated: 0, unsupported: 0 };
  for (const e of entries) counts[e.category]++;
  return { document: doc.name, width: doc.width, height: doc.height, warnings: [...doc.warnings], counts, entries };
}

/** Elements a layer may be emitted as (semantic HTML; no scripting, embedding or form submission). */
export const ALLOWED_TAGS = new Set([
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'figure', 'figcaption', 'blockquote', 'strong', 'em', 'small', 'label', 'a', 'button', 'ul', 'ol', 'li', 'address', 'time', 'mark',
]);

const ATTR_NAME = /^(id|title|role|lang|dir|alt|href|target|rel|tabindex|datetime|aria-[a-z-]+|data-(?!node$)[a-z0-9-]+)$/;

/** Serializes a node's user attributes: allow-listed names only, no event handlers, safe URLs. */
export function userAttributes(node: Node): string {
  const attrs = node.attributes;
  if (!attrs) return '';
  let out = '';
  for (const [rawName, value] of Object.entries(attrs)) {
    const name = rawName.toLowerCase();
    if (!ATTR_NAME.test(name)) continue;
    if (name === 'href' && !/^(https?:|mailto:|tel:|#|\/|\.)/i.test(value.trim())) continue;
    out += ` ${name}="${escapeHtml(value)}"`;
  }
  return out;
}

import type { Layer, Psd } from 'ag-psd';
import {
  appendChild,
  createDocument,
  hashBytes,
  hashString,
  nodeDefaults,
  SlugRegistry,
  type AdjustmentNode,
  type CompositionDocument,
  type FontAsset,
  type GroupNode,
  type ImageAsset,
  type ImageNode,
  type Node,
  type NodeBase,
  type ShapeNode,
  type TextNode,
} from '@psdc/model';
import { convertBlendMode } from './blend.ts';
import { convertEffects } from './effects.ts';
import { convertVectorContent } from './paint.ts';
import { bezierPathsToSvg, pathBounds } from './path.ts';
import { maskToAlpha, toRgba8, type Rgba8 } from './pixels.ts';
import { convertText, textGeometry } from './text.ts';

export interface NormalizeOptions {
  fileName?: string;
  /** keep layers that are hidden in Photoshop (as visible=false). Default true. */
  includeHidden?: boolean;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const COLOR_MODES: Record<number, string> = {
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab',
};

/**
 * Normalizes an ag-psd document into a CompositionDocument.
 *
 * - Every PSD layer becomes exactly one node (groups → group nodes), so the tree mirrors Photoshop.
 * - Coordinates become parent-relative; group boxes are the union of their children's boxes.
 * - Pixels are copied into image assets as 8-bit RGBA (encoding to PNG happens at emit time).
 * - Nothing is decided about *how* to render here; that's the lowering step's job.
 */
export function normalizePsd(psd: Psd, opts: NormalizeOptions = {}): CompositionDocument {
  const fileName = opts.fileName ?? 'document.psd';
  const name = fileName.replace(/\.(psd|psb)$/i, '');
  const doc = createDocument({ name, width: psd.width, height: psd.height });
  const ctx = new Context(doc, psd, opts);

  const composite = psd.imageData ? toRgba8(psd.imageData) : undefined;
  doc.sources.psd = {
    kind: 'psd',
    fileName,
    width: psd.width,
    height: psd.height,
    colorMode: COLOR_MODES[psd.colorMode ?? 3] ?? 'Unknown',
    bitDepth: psd.bitsPerChannel ?? 8,
    hasComposite: !!composite,
  };
  if (composite) {
    doc.assets.composite = ctx.imageAsset('composite', 'image', composite, 'assets/reference/composite.png');
  }

  const mode = doc.sources.psd.colorMode;
  if (mode !== 'RGB') doc.warnings.push(`Color mode is ${mode}; colors were converted to sRGB without an ICC profile and may differ.`);
  if ((psd.bitsPerChannel ?? 8) > 8) doc.warnings.push(`Document is ${psd.bitsPerChannel}-bit; pixels were reduced to 8-bit.`);
  // Resolution (pixels per inch) for mm / inch rulers.
  const res = psd.imageResources?.resolutionInfo;
  if (res?.horizontalResolution) doc.ppi = res.horizontalResolutionUnit === 'PPCM' ? res.horizontalResolution * 2.54 : res.horizontalResolution;
  if (!composite) doc.warnings.push('PSD has no composite image (save with "Maximize Compatibility" to enable fidelity checks).');
  if (psd.artboards?.count) doc.warnings.push('Document uses artboards; artboards are imported as groups for now.');

  const stage = doc.nodes[doc.root]!;
  stage.source = { kind: 'psd', sourceId: 'psd', path: [] };

  for (const layer of psd.children ?? []) ctx.importLayer(layer, doc.root, { left: 0, top: 0 }, []);

  return doc;
}

class Context {
  private slugs = new SlugRegistry();
  private nextId = 1;
  private readonly globalAngle: number;
  readonly doc: CompositionDocument;
  readonly psd: Psd;
  readonly opts: NormalizeOptions;

  constructor(doc: CompositionDocument, psd: Psd, opts: NormalizeOptions) {
    this.doc = doc;
    this.psd = psd;
    this.opts = opts;
    this.globalAngle = psd.imageResources?.globalAngle ?? 120;
  }

  private newId(name: string): string {
    return `n${this.nextId++}-${this.slugs.take(name)}`;
  }

  imageAsset(id: string, kind: 'image' | 'mask', img: Rgba8, path: string): ImageAsset {
    return {
      kind,
      path,
      mime: 'image/png',
      width: img.width,
      height: img.height,
      rgba: img.data,
      hash: hashBytes(img.data),
    };
  }

  /** Imports a layer (recursively for groups). Returns the absolute bounds it occupies, if any. */
  importLayer(layer: Layer, parentId: string, parentOrigin: { left: number; top: number }, parentPath: string[]): Bounds | undefined {
    if (layer.hidden && this.opts.includeHidden === false) return undefined;
    const layerName = layer.name ?? 'Layer';
    const path = [...parentPath, layerName];
    const id = this.newId(layerName);

    const base: Omit<NodeBase, 'x' | 'y' | 'width' | 'height'> & { x: number; y: number; width: number; height: number } = {
      ...nodeDefaults(),
      id,
      name: layerName,
      parent: null,
      opacity: layer.opacity ?? 1,
      fillOpacity: layer.fillOpacity ?? 1,
      visible: !layer.hidden,
      blendMode: convertBlendMode(layer.blendMode),
      clipped: !!layer.clipping,
      effects: convertEffects(layer.effects, this.globalAngle),
      source: {
        kind: 'psd',
        sourceId: 'psd',
        ...(layer.id !== undefined ? { layerId: layer.id } : {}),
        path,
        descriptorHash: descriptorHash(layer),
      },
    };

    // ---- groups -------------------------------------------------------------
    if (layer.children) {
      const group: GroupNode = { ...base, type: 'group', children: [] };
      appendChild(this.doc, parentId, group);
      // Children are positioned relative to the group's top-left, which we only know after
      // visiting them; import them relative to the document first, then rebase.
      let union: Bounds | undefined;
      for (const child of layer.children) {
        const b = this.importLayer(child, id, { left: 0, top: 0 }, path);
        if (b) union = unionBounds(union, b);
      }
      const box = union ?? { left: 0, top: 0, right: 0, bottom: 0 };
      group.x = box.left - parentOrigin.left;
      group.y = box.top - parentOrigin.top;
      group.width = box.right - box.left;
      group.height = box.bottom - box.top;
      for (const childId of group.children) {
        const child = this.doc.nodes[childId]!;
        child.x -= box.left;
        child.y -= box.top;
      }
      this.applyMasks(group, layer, box);
      return union;
    }

    const layerBounds: Bounds = {
      left: layer.left ?? 0,
      top: layer.top ?? 0,
      right: layer.right ?? 0,
      bottom: layer.bottom ?? 0,
    };

    let node: Node;
    let bounds: Bounds = layerBounds;

    if (layer.text) {
      node = this.textNode(base, layer, layerBounds);
      // Text without rendered pixels (e.g. generated files) has empty layer bounds: estimate the
      // box from the baseline, sizes and content so the layer has real geometry to edit.
      if (layerBounds.right <= layerBounds.left || layerBounds.bottom <= layerBounds.top) bounds = estimateTextBounds((node as TextNode).text) ?? layerBounds;
    } else if (layer.adjustment) {
      const adj: AdjustmentNode = {
        ...base,
        type: 'adjustment',
        kind: layer.adjustment.type,
        params: { ...layer.adjustment },
        x: 0,
        y: 0,
        width: this.psd.width,
        height: this.psd.height,
      };
      node = adj;
      bounds = { left: 0, top: 0, right: this.psd.width, bottom: this.psd.height };
    } else if (layer.vectorFill) {
      const shape = this.shapeNode(base, layer, layerBounds);
      node = shape.node;
      bounds = shape.bounds;
    } else {
      node = this.imageNode(base, layer, layerBounds);
    }

    node.x = bounds.left - parentOrigin.left;
    node.y = bounds.top - parentOrigin.top;
    node.width = bounds.right - bounds.left;
    node.height = bounds.bottom - bounds.top;

    appendChild(this.doc, parentId, node);
    this.applyMasks(node, layer, bounds);

    // Hidden or empty layers don't contribute to the parent group's box.
    if (!node.visible || node.width <= 0 || node.height <= 0) return undefined;
    return bounds;
  }

  private textNode(base: Omit<TextNode, 'type' | 'text'>, layer: Layer, bounds: Bounds): TextNode {
    const geom = textGeometry(layer.text!);
    const text = convertText(layer.text!, geom);
    const node: TextNode = { ...base, type: 'text', text, rotation: geom.rotation };
    if (geom.box) node.meta = { ...node.meta, box: geom.box };
    // Keep Photoshop's rendered text pixels: used for raster fallback and fidelity diffs.
    if (layer.imageData && bounds.right > bounds.left) {
      const assetId = `${node.id}-render`;
      this.doc.assets[assetId] = this.imageAsset(assetId, 'image', toRgba8(layer.imageData), `assets/images/${node.id}.png`);
      node.meta = { ...node.meta, renderAssetId: assetId };
    }
    for (const run of text.runs) this.registerFont(run.fontPostScriptName, run.fontFamily, run.fontWeight, run.fontStyle);
    return node;
  }

  private shapeNode(base: Omit<ShapeNode, 'type' | 'primitive'>, layer: Layer, layerBounds: Bounds): { node: ShapeNode; bounds: Bounds } {
    const fill = layer.vectorStroke?.fillEnabled === false ? undefined : convertVectorContent(layer.vectorFill);
    const paths = layer.vectorMask?.paths ?? [];
    const origin = layer.vectorOrigination?.keyDescriptorList;
    const node: ShapeNode = { ...base, type: 'shape', primitive: 'rect', ...(fill ? { fill } : {}) };

    // Fill layers without a vector mask cover the whole canvas (limited by their layer mask).
    let bounds: Bounds =
      paths.length === 0
        ? { left: 0, top: 0, right: this.psd.width, bottom: this.psd.height }
        : (pathBounds(paths) ?? layerBounds);

    const single = origin?.length === 1 && paths.length === 1 ? origin[0] : undefined;
    const box = single?.keyOriginShapeBoundingBox;
    if (single && box && (single.keyOriginType === 1 || single.keyOriginType === 2 || single.keyOriginType === 5) && isAxisAligned(single.transform)) {
      bounds = { left: box.left.value, top: box.top.value, right: box.right.value, bottom: box.bottom.value };
      if (single.keyOriginType === 5) node.primitive = 'ellipse';
      if (single.keyOriginType === 2 && single.keyOriginRRectRadii) {
        const r = single.keyOriginRRectRadii;
        node.radii = [r.topLeft.value, r.topRight.value, r.bottomRight.value, r.bottomLeft.value];
      }
    } else if (paths.length) {
      const conv = bezierPathsToSvg(paths, bounds.left, bounds.top);
      node.primitive = 'path';
      node.path = conv.d;
      node.fillRule = conv.fillRule;
      if (conv.usesBooleanOps) node.meta = { ...node.meta, booleanOps: true };
    }

    const vs = layer.vectorStroke;
    if (vs?.strokeEnabled) {
      const paint = convertVectorContent(vs.content) ?? { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } };
      node.stroke = {
        paint,
        width: vs.lineWidth?.value ?? 1,
        alignment: vs.lineAlignment ?? 'center',
        opacity: vs.opacity ?? 1,
        ...(vs.lineCapType ? { lineCap: vs.lineCapType } : {}),
        ...(vs.lineJoinType ? { lineJoin: vs.lineJoinType } : {}),
        ...(vs.lineDashSet?.length ? { dash: vs.lineDashSet.map((d) => d.value * (vs.lineWidth?.value ?? 1)) } : {}),
      };
    }

    // Keep Photoshop's rasterized shape for fallback/diffing.
    if (layer.imageData && layerBounds.right > layerBounds.left) {
      const assetId = `${node.id}-render`;
      this.doc.assets[assetId] = this.imageAsset(assetId, 'image', toRgba8(layer.imageData), `assets/images/${node.id}.png`);
      node.meta = { ...node.meta, renderAssetId: assetId, renderBounds: layerBounds };
    }
    return { node, bounds };
  }

  private imageNode(base: Omit<ImageNode, 'type' | 'assetId'>, layer: Layer, bounds: Bounds): ImageNode {
    const assetId = `${base.id}-img`;
    const node: ImageNode = { ...base, type: 'image', assetId };
    if (layer.imageData && bounds.right > bounds.left && bounds.bottom > bounds.top) {
      this.doc.assets[assetId] = this.imageAsset(assetId, 'image', toRgba8(layer.imageData), `assets/images/${base.id}.png`);
    } else {
      // Empty pixel layer — keep a 0×0 placeholder so the node stays valid.
      this.doc.assets[assetId] = { kind: 'image', path: `assets/images/${base.id}.png`, mime: 'image/png', width: 0, height: 0 };
    }
    if (layer.placedLayer) {
      node.meta = {
        ...node.meta,
        smartObject: { type: layer.placedLayer.type, linkedId: layer.placedLayer.id, hasFilters: !!layer.placedLayer.filter },
      };
    }
    return node;
  }

  private applyMasks(node: Node, layer: Layer, bounds: Bounds): void {
    const mask = layer.mask;
    if (mask && !mask.disabled && mask.imageData && !mask.fromVectorData) {
      const left = mask.left ?? 0;
      const top = mask.top ?? 0;
      const assetId = `${node.id}-mask`;
      const alpha = maskToAlpha(toRgba8(mask.imageData), mask.userMaskDensity ?? 1);
      this.doc.assets[assetId] = this.imageAsset(assetId, 'mask', alpha, `assets/masks/${node.id}.png`);
      node.mask = {
        type: 'raster',
        assetId,
        // node-local coordinates (0,0 = node top-left)
        x: left - bounds.left,
        y: top - bounds.top,
        width: alpha.width,
        height: alpha.height,
        defaultColor: mask.defaultColor ?? 0,
        ...(mask.userMaskDensity !== undefined ? { density: mask.userMaskDensity } : {}),
        ...(mask.userMaskFeather ? { feather: mask.userMaskFeather } : {}),
      };
      if (mask.userMaskFeather) node.meta = { ...node.meta, maskFeatherNotBaked: true };
    }
    // Vector masks on non-shape layers clip the content.
    if (node.type !== 'shape' && layer.vectorMask?.paths.length && !layer.vectorMask.disable) {
      const conv = bezierPathsToSvg(layer.vectorMask.paths, bounds.left, bounds.top);
      node.mask = { type: 'vector', path: conv.d, fillRule: conv.fillRule };
    }
  }

  private registerFont(postScriptName: string | undefined, family: string, weight: number, style: 'normal' | 'italic'): void {
    if (!postScriptName) return;
    const id = `font-${postScriptName}`;
    if (this.doc.assets[id]) return;
    const asset: FontAsset = { kind: 'font', postScriptName, family, weight, style, provider: 'unresolved' };
    this.doc.assets[id] = asset;
  }
}

function unionBounds(a: Bounds | undefined, b: Bounds): Bounds {
  if (!a) return { ...b };
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function isAxisAligned(t: number[] | undefined): boolean {
  if (!t || t.length < 4) return true;
  return Math.abs(t[1]!) < 1e-6 && Math.abs(t[2]!) < 1e-6;
}

/** Hash of a layer's properties, excluding pixel data — used to detect changes on re-import. */
function descriptorHash(layer: Layer): string {
  const { children, canvas, imageData, rawData, mask, realMask, ...rest } = layer;
  const maskInfo = mask ? { ...mask, imageData: undefined, canvas: undefined } : undefined;
  return hashString(JSON.stringify({ ...rest, mask: maskInfo, childCount: children?.length }));
}

/** Approximate text box (document px) from the first baseline, run sizes and line lengths. */
export function estimateTextBounds(text: TextNode['text']): Bounds | undefined {
  const b = text.baseline;
  if (!b || !text.content) return undefined;
  const size = Math.max(...text.runs.map((r) => r.fontSize), 1);
  const lead = Math.max(...text.runs.map((r) => r.lineHeight ?? r.fontSize * 1.2), size);
  const lines = text.content.split(/\r\n|\r|\n/);
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const track = 1 + (text.runs[0]?.letterSpacing ?? 0) / 0.55;
  const width = Math.round(longest * size * 0.55 * track);
  const align = text.paragraph.align;
  const left = align === 'center' ? b.x - width / 2 : align === 'right' ? b.x - width : b.x;
  const top = b.y - size * 0.8;
  return { left: Math.round(left), top: Math.round(top), right: Math.round(left + width), bottom: Math.round(top + size * 0.8 + (lines.length - 1) * lead + size * 0.25) };
}

/**
 * Composition document model.
 *
 * This is our own format — it describes the *visual intent* of a composition
 * (fills, effects, typography, geometry), not how Photoshop happens to store it.
 * The PSD importer is just one producer of this model; the web emitter and the
 * editor are its consumers.
 *
 * Conventions
 * - All lengths are CSS pixels at 1x (PSD pixels map 1:1).
 * - `x`/`y` are relative to the parent node's box (top-left origin).
 * - Colors are sRGB: r/g/b in 0–255, a in 0–1.
 * - Angles are in degrees, CSS convention (0deg = up, clockwise) unless a field says otherwise.
 * - Nodes live in a flat map keyed by id; tree order is `children` (first = bottom-most, painted first).
 */

export const SCHEMA_VERSION = 1;

export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
  /**
   * Exact CSS value when the color was authored outside plain sRGB hex/rgb (e.g. "oklch(0.7 0.2 30)",
   * "color(display-p3 1 0 0)"). r/g/b/a then hold its sRGB gamut-mapped fallback.
   */
  css?: string;
}

export type BlendMode =
  // Native CSS mix-blend-mode values
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'plus-lighter'
  // Photoshop-only modes (no CSS equivalent)
  | 'pass-through'
  | 'dissolve'
  | 'linear-burn'
  | 'darker-color'
  | 'lighter-color'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'subtract'
  | 'divide';

export interface GradientStop {
  /** 0–1 */
  offset: number;
  color: Color;
  /**
   * Where the midpoint between this stop and the next one sits, as a fraction (0–1) of the
   * distance between them. 0.5 = linear. Maps to a CSS color hint.
   */
  midpoint?: number;
}

export type GradientKind = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';

export interface GradientPaint {
  type: 'gradient';
  kind: GradientKind;
  /** CSS angle in degrees (0 = to top, 90 = to right). */
  angle: number;
  stops: GradientStop[];
  /** 1 = 100% */
  scale: number;
  reverse: boolean;
  /** true when stops had non-50% midpoints or non-trivial smoothness and were approximated */
  approximated?: boolean;
}

export interface SolidPaint {
  type: 'solid';
  color: Color;
}

export interface PatternPaint {
  type: 'pattern';
  patternName?: string;
  patternId?: string;
  assetId?: string;
  scale: number;
}

export type Paint = SolidPaint | GradientPaint | PatternPaint;

export interface StrokeStyle {
  paint: Paint;
  width: number;
  alignment: 'inside' | 'center' | 'outside';
  dash?: number[];
  lineCap?: 'butt' | 'round' | 'square';
  lineJoin?: 'miter' | 'round' | 'bevel';
  opacity: number;
}

// ---------------------------------------------------------------------------
// Effects (layer styles)
// ---------------------------------------------------------------------------

interface EffectBase {
  enabled: boolean;
  blendMode: BlendMode;
  opacity: number;
}

export interface ShadowEffect extends EffectBase {
  type: 'dropShadow' | 'innerShadow';
  color: Color;
  /** Photoshop light angle in degrees (counter-clockwise from 3 o'clock). */
  angle: number;
  distance: number;
  /** Photoshop "size" in px */
  size: number;
  /** Photoshop spread/choke percentage 0–100 */
  spread: number;
}

export interface GlowEffect extends EffectBase {
  type: 'outerGlow' | 'innerGlow';
  color?: Color;
  gradient?: GradientPaint;
  size: number;
  /** spread (outer) or choke (inner), 0–100 */
  spread: number;
  source?: 'edge' | 'center';
  technique?: 'softer' | 'precise';
}

export interface StrokeEffect extends EffectBase {
  type: 'stroke';
  paint: Paint;
  size: number;
  position: 'inside' | 'center' | 'outside';
}

export interface OverlayEffect extends EffectBase {
  type: 'colorOverlay' | 'gradientOverlay' | 'patternOverlay';
  paint: Paint;
}

/** Effects we parse and keep (so they can be re-rendered) but cannot express natively. */
export interface OpaqueEffect extends EffectBase {
  type: 'bevel' | 'satin';
  params: Record<string, unknown>;
}

export type Effect = ShadowEffect | GlowEffect | StrokeEffect | OverlayEffect | OpaqueEffect;
export type EffectType = Effect['type'];

// ---------------------------------------------------------------------------
// Masks / clipping
// ---------------------------------------------------------------------------

export interface RasterMask {
  type: 'raster';
  assetId: string;
  /** mask bounds, in node-local coordinates (0,0 = node top-left) */
  x: number;
  y: number;
  width: number;
  height: number;
  /** color outside the mask bounds: 0 = hidden, 255 = visible */
  defaultColor: number;
  /** Photoshop mask density 0–1 and feather px (already baked into the asset when non-default) */
  density?: number;
  feather?: number;
}

export interface VectorMask {
  type: 'vector';
  /** SVG path data in node-local coordinates (0,0 = node top-left) */
  path: string;
  fillRule: 'nonzero' | 'evenodd';
}

export type Mask = RasterMask | VectorMask;

// ---------------------------------------------------------------------------
// Typography
// ---------------------------------------------------------------------------

export interface TextRun {
  /** character offsets into TextContent.content, end exclusive */
  start: number;
  end: number;
  /** PostScript name as stored in the PSD, e.g. "Anton-Regular" */
  fontPostScriptName?: string;
  /** Resolved CSS family, e.g. "Anton" */
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  /** px, already multiplied by the text transform's vertical scale */
  fontSize: number;
  /** px; undefined = auto (Photoshop auto leading ≈ 120%) */
  lineHeight?: number;
  /** em */
  letterSpacing: number;
  color: Color;
  underline?: boolean;
  strikethrough?: boolean;
  textTransform?: 'none' | 'uppercase';
  fontVariantCaps?: 'normal' | 'small-caps';
  baselineShift?: number;
  fauxBold?: boolean;
  fauxItalic?: boolean;
}

export interface TextParagraph {
  align: 'left' | 'center' | 'right' | 'justify';
  firstLineIndent?: number;
  startIndent?: number;
  endIndent?: number;
  spaceBefore?: number;
  spaceAfter?: number;
}

export interface TextContent {
  content: string;
  /** point text = no wrapping; box text = wraps inside width */
  mode: 'point' | 'box';
  runs: TextRun[];
  paragraph: TextParagraph;
  orientation: 'horizontal' | 'vertical';
  /** baseline origin of the first line, in parent coordinates (from the PSD text transform) */
  baseline?: { x: number; y: number };
  /** true if the text is warped or on a path — cannot be reproduced natively */
  warped?: boolean;
}

// ---------------------------------------------------------------------------
// Rendering decisions
// ---------------------------------------------------------------------------

export type RenderStrategy = 'native' | 'svg' | 'raster' | 'hybrid';

export interface RenderInfo {
  strategy: RenderStrategy;
  /** machine-readable reason codes, e.g. "blend:vivid-light", "effect:bevel" */
  reasons: string[];
  /** raster fallback asset, when strategy is raster/hybrid */
  assetId?: string;
}

// ---------------------------------------------------------------------------
// Source references (for Photoshop sync)
// ---------------------------------------------------------------------------

export interface PsdSourceRef {
  kind: 'psd';
  sourceId: string;
  /** Photoshop layer id (lyid) — stable within a document across saves */
  layerId?: number;
  /** layer names from the root group to this layer */
  path: string[];
  /** hash of the layer's properties (excluding pixels) */
  descriptorHash?: string;
  /** hash of the layer's pixels */
  contentHash?: string;
}

export interface UserSourceRef {
  kind: 'user';
}

export type SourceRef = PsdSourceRef | UserSourceRef;

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

export interface NodeBase {
  id: string;
  name: string;
  parent: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  /** degrees, clockwise */
  rotation: number;
  /** optional full 2D affine matrix [a, b, c, d, e, f], applied with origin 0 0; overrides rotation */
  transform?: [number, number, number, number, number, number];
  opacity: number;
  /** Photoshop "fill opacity": affects content but not effects */
  fillOpacity: number;
  visible: boolean;
  locked: boolean;
  blendMode: BlendMode;
  /** this node is clipped to the alpha of the nearest non-clipped sibling below it */
  clipped: boolean;
  mask?: Mask;
  effects: Effect[];
  render: RenderInfo;
  source?: SourceRef;
  /** user-authored CSS declarations preserved verbatim (property → value) */
  customCss?: Record<string, string>;
  /** HTML element to emit instead of the default (e.g. "h2", "section", "button"); see emit-web ALLOWED_TAGS */
  tag?: string;
  /** extra HTML attributes (id, title, role, aria-*, data-*, lang, dir, alt, href); sanitized on emit */
  attributes?: Record<string, string>;
  /** importer-specific facts that don't belong in the visual model (e.g. smart object type) */
  meta?: Record<string, unknown>;
}

export interface StageNode extends NodeBase {
  type: 'stage';
  children: string[];
  background?: Paint;
}

/** A PSD (or project) placed into another document as a group (Phase 8.2). */
export interface Placement {
  /** the file it came from, shown in the UI and matched by "Update from PSD" */
  fileName: string;
  /** prefix of every node, asset and source id that came with it (ids never collide) */
  prefix: string;
}

export interface GroupNode extends NodeBase {
  type: 'group';
  children: string[];
  /** set on the group a PSD or project was placed as; its baseline is `doc.placedBaselines[id]` */
  placement?: Placement;
}

export interface ImageNode extends NodeBase {
  type: 'image';
  assetId: string;
}

export interface ShapeNode extends NodeBase {
  type: 'shape';
  primitive: 'rect' | 'ellipse' | 'path';
  /** top-left, top-right, bottom-right, bottom-left */
  radii?: [number, number, number, number];
  /** SVG path data in the node's own coordinate space (0,0 = node top-left) */
  path?: string;
  fillRule?: 'nonzero' | 'evenodd';
  fill?: Paint;
  /** more fills painted above `fill`, bottom to top (Figma-style fill list); solid and gradient */
  fills?: Paint[];
  stroke?: StrokeStyle;
}

export interface TextNode extends NodeBase {
  type: 'text';
  text: TextContent;
}

export interface AdjustmentNode extends NodeBase {
  type: 'adjustment';
  kind: string;
  params: Record<string, unknown>;
}

/**
 * How a code layer runs. `p5` and `q5` are classic global-mode scripts, `glsl` a fragment shader;
 * everything else is a JavaScript module that can import any library in @psdc/code-runtime's
 * LIBRARIES (the name says which starter template it came from).
 */
export type CodeRuntime =
  | 'three' | 'r3f' | 'p5' | 'q5' | 'canvas' | 'webgl' | 'glsl' | 'html' | 'svg'
  | 'pixi' | 'two' | 'paper' | 'zdog' | 'd3' | 'ogl' | 'regl' | 'hydra' | 'babylon'
  | 'matter' | 'tone'
  /** three.js with its WebGPU renderer and TSL (WebGL 2 fallback); p5.js in WEBGPU mode (Phase 9.3) */
  | 'webgpu' | 'p5webgpu';

/**
 * A creative-coding layer (PLAN.md §12): a live sketch rendered inside the node's box.
 * It composites like any other layer (opacity, blend mode); the canvas is transparent by default.
 */
export interface CodeNode extends NodeBase {
  type: 'code';
  runtime: CodeRuntime;
  /** module file name used in exports, e.g. "floating-sun.js" */
  entry: string;
  /** the sketch source (JavaScript module; GLSL fragment shader for `glsl`) */
  code: string;
  /** the main file's language (default JavaScript); TS/JSX compile in the browser (Phase 6) */
  language?: SketchLanguage;
  /** more files the sketch imports with relative paths, by file name (e.g. "utils.js", "lib/noise.ts") */
  files?: Record<string, string>;
  /** values the sketch reads as `props` (tweakable without editing code) */
  props: Record<string, unknown>;
  /** device-pixel-ratio cap for the sketch's canvas (default 2) */
  pixelRatio?: number;
  /** still frame shown in reports, thumbnails and when scripts are off */
  fallbackAssetId?: string;
  /** controls for `props`, as the sketch declared them with psdc.params() (Phase 8.4) */
  params?: ParamSchema;
  /** the sketch's clock: real time or a fixed frame rate, duration and loop (Phase 8.4) */
  clock?: ClockSettings;
  /** render resolution and adaptive quality (Phase 9.1) */
  quality?: RenderSettings;
}

/** One sketch parameter (psdc.params). `value` is the declared default; the current value is in `props`. */
export type ParamSpec =
  | { type: 'number'; value: number; min?: number; max?: number; step?: number; label?: string; folder?: string }
  | { type: 'boolean'; value: boolean; label?: string; folder?: string }
  | { type: 'color'; value: string; label?: string; folder?: string }
  | { type: 'select'; value: string | number; options: (string | number)[]; label?: string; folder?: string }
  | { type: 'text'; value: string; label?: string; folder?: string }
  | { type: 'vector'; value: number[]; min?: number; max?: number; step?: number; label?: string; folder?: string }
  | { type: 'button'; label?: string; folder?: string };

export type ParamSchema = Record<string, ParamSpec>;

/**
 * A sketch's clock. `realtime`: time follows the wall clock (and stands still while paused).
 * `fixed`: every frame advances exactly 1/fps s, paced to real time when the sketch keeps up and
 * never dropping a frame when it can't, so runs are reproducible and seekable frame by frame.
 */
export interface ClockSettings {
  mode: 'realtime' | 'fixed';
  fps: number;
  /** seconds; 0 = open-ended */
  duration: number;
  /** wrap time and frame at `duration` (seamless loops) */
  loop: boolean;
}

export const DEFAULT_CLOCK: ClockSettings = { mode: 'realtime', fps: 60, duration: 0, loop: false };

/**
 * How a sketch renders (Phase 9.1). The canvas resolution is the layer's size × devicePixelRatio,
 * where the sketch sees devicePixelRatio = min(screen ratio, pixelRatio cap) × scale.
 * `adaptive` lowers the scale (down to `minScale`) while frames take longer than 1/targetFps and
 * raises it back (up to `scale`) when there is room; each change fires a `resize` event.
 */
export interface RenderSettings {
  /** 0.25–1 (default 1) */
  scale?: number;
  adaptive?: boolean;
  /** lowest adaptive scale (default 0.5) */
  minScale?: number;
  /** frame rate the adaptive scale aims for (default 60) */
  targetFps?: number;
  /**
   * render in a background thread (Phase 9.2): the canvas is handed to a worker, so the sketch never
   * blocks the page it is on. Default on for GLSL; opt-in for three.js, Canvas 2D and WebGL sketches
   * (other runtimes need the page and ignore it).
   */
  worker?: boolean;
}

export type SketchLanguage = 'js' | 'ts' | 'jsx' | 'tsx';

export type Node = StageNode | GroupNode | ImageNode | ShapeNode | TextNode | AdjustmentNode | CodeNode;
export type NodeType = Node['type'];
export type ContainerNode = StageNode | GroupNode;

// ---------------------------------------------------------------------------
// Assets & document
// ---------------------------------------------------------------------------

export interface ImageAsset {
  kind: 'image' | 'mask';
  /** suggested relative path in an export, e.g. "assets/images/hero.png" */
  path: string;
  mime: 'image/png' | 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  /** encoded bytes (not serialized into composition.json) */
  data?: Uint8Array;
  /** raw RGBA pixels (not serialized) — kept so assets can be re-encoded */
  rgba?: Uint8ClampedArray;
  /** sha-256 hex of the encoded bytes or pixels */
  hash?: string;
}

export interface FontAsset {
  kind: 'font';
  postScriptName: string;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** where the font comes from — 'unresolved' means we only know its name */
  provider: 'user' | 'google' | 'local' | 'unresolved';
  url?: string;
}

export type Asset = ImageAsset | FontAsset;

export interface PsdSource {
  kind: 'psd';
  fileName: string;
  width: number;
  height: number;
  colorMode: string;
  bitDepth: number;
  /** whether the PSD contains a flattened composite (needed for fidelity checks) */
  hasComposite: boolean;
}

export interface CompositionDocument {
  schemaVersion: number;
  id: string;
  name: string;
  width: number;
  height: number;
  root: string;
  nodes: Record<string, Node>;
  assets: Record<string, Asset>;
  sources: Record<string, PsdSource>;
  /** problems found during import, e.g. unsupported color mode */
  warnings: string[];
  /**
   * The document as last imported from Photoshop, before any edits: the common ancestor for the
   * three-way merge of a re-import (@psdc/sync). A document-level field, so undoing a re-import
   * restores the previous baseline too. Not serialized into composition.json.
   */
  baseline?: CompositionDocument;
  /**
   * Baselines of placed PSDs, by the id of the group each was placed as (Phase 8.2): the merge base
   * for updating that group from a newer save. Not serialized into composition.json.
   */
  placedBaselines?: Record<string, CompositionDocument>;
  /** ruler guides in document px (Phase 8.6): saved with the document, never exported */
  guides?: { x: number[]; y: number[]; locked?: boolean };
  /** grid spacing (Phase 8.6) */
  grid?: { size: number; subdivisions: number };
  /** pixels per inch: rulers in mm and inches, print sizes (default 72; PSDs bring their own) */
  ppi?: number;
}

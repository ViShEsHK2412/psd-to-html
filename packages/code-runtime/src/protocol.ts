/**
 * Messages between the editor (host) and a sketch preview (the sandboxed runtime iframe).
 *
 * Everything crosses a process boundary via postMessage, so messages are small and infrequent:
 * stats are batched twice per second, console output is batched and capped.
 */
import type { ClockSettings, CodeRuntime, ParamSchema, RenderSettings } from '@psdc/model';

export type { ClockSettings, ParamSchema, RenderSettings };

/** Every code layer runtime (React Three Fiber runs as a module sketch). */
export type SketchRuntime = CodeRuntime;

/** Runtimes that load one classic script (no modules, no extra files): p5, q5 and p5 in WebGPU mode. */
export const isClassicRuntime = (rt: string): boolean => rt === 'p5' || rt === 'q5' || rt === 'p5webgpu';

/** A p5 sketch that needs the WebGPU add-on: the WebGPU starter, or any p5 sketch using WEBGPU. */
export const usesP5WebGPU = (rt: string, code: string): boolean => rt === 'p5webgpu' || (rt === 'p5' && /\bWEBGPU\b/.test(code));

export interface RunMessage {
  type: 'run';
  runtime: SketchRuntime;
  code: string;
  props: Record<string, unknown>;
  /** devicePixelRatio cap for the sketch (default 2) */
  pixelRatio: number;
  /** URLs of the libraries the runtime may load (import map entries for module sketches) */
  libs: LibraryUrls;
  /** start paused (e.g. the preview is hidden) */
  paused?: boolean;
  /** full import map for module sketches (exports inline their libraries); overrides `libs` */
  importMap?: Record<string, string>;
  /** an exported page: no host, so no frame meter */
  standalone?: boolean;
  /** extra modules (specifier → compiled code), mapped in the import map (multi-file sketches) */
  files?: Record<string, string>;
  /** the sketch's clock (default: real time) */
  clock?: ClockSettings;
  /** fast-forward to this frame before showing anything (seeking backwards restarts the sketch) */
  startFrame?: number;
  /** start with the transport stopped (time stands still until play or step) */
  stopped?: boolean;
  /** render resolution and adaptive quality */
  render?: RenderSettings;
  /** measure GPU time from the start (the performance HUD is open) */
  hud?: boolean;
  /**
   * The project's asset library (Phase 9.4): file name → URL, for psdc.asset(name). In the editor
   * the local server's URLs; in exports data: URLs (made into blob URLs when first used).
   */
  assets?: Record<string, string>;
  /**
   * Library files an export carries for its loaders (three's Draco and Basis decoders): path under
   * the library root (e.g. "three-addons/libs/draco/gltf/draco_decoder.wasm") → data: URL. Inlined
   * modules ask for them as `psdc-lib:/<path>`.
   */
  libFiles?: Record<string, string>;
}

export interface LibraryUrls {
  three: string;
  /** prefix for `three/addons/…` imports, ending with "/" */
  threeAddons: string;
  /** classic-script build of p5 (global and instance mode) */
  p5: string;
  /** classic-script build of q5 (p5-compatible, faster) */
  q5?: string;
  /** p5's WebGPU add-on (classic script, loaded after p5 when a sketch uses WEBGPU) */
  p5webgpu?: string;
  /** base URL of the vendored library bundles (see libraries.ts), ending with "/" */
  vendor?: string;
}

export type HostMessage =
  | RunMessage
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'props'; props: Record<string, unknown> }
  | { type: 'dispose' }
  /** the transport: time runs, stops, or advances one frame */
  | { type: 'transport'; action: 'play' | 'stop' | 'step' }
  /** fast-forward to a later frame (earlier frames: restart with startFrame) */
  | { type: 'seek'; frame: number }
  | { type: 'clock'; clock: ClockSettings }
  /** a button parameter was pressed: psdc.on(name, …) listeners run */
  | { type: 'trigger'; name: string }
  /** capture the sketch's current frame (a still for exports and thumbnails) */
  | { type: 'capture' }
  /** measure GPU time (the performance HUD is open) or stop */
  | { type: 'hud'; on: boolean }
  /** new render settings, applied live (a changed resolution fires `resize` in the sketch) */
  | { type: 'render'; render: RenderSettings };

export interface FrameStats {
  /** frames per second over the last window */
  fps: number;
  /** mean frame time, ms */
  avg: number;
  /** 95th percentile frame time, ms */
  p95: number;
  /** longest frame, ms */
  worst: number;
  /** total frames since the sketch started */
  frames: number;
}

/**
 * What a sketch costs (Phase 9.1), averaged per frame over the last stats window (~0.5 s). GPU
 * time needs a timer query per frame, so it is measured only while asked for (`hud`) or while
 * adaptive resolution uses it; everything else is counted all the time.
 */
export interface PerfStats {
  /** the sketch's JavaScript per frame (its animation-frame callbacks), ms */
  cpu: number;
  /** GPU time per frame across its WebGL 2 contexts, ms (undefined: not measured or not supported) */
  gpu?: number;
  /** WebGL draw calls per frame */
  drawCalls: number;
  /** triangles drawn per frame (WebGL) */
  triangles: number;
  /** live WebGL objects */
  textures: number;
  buffers: number;
  programs: number;
  framebuffers: number;
  /** the largest canvas, device pixels */
  canvas: { width: number; height: number };
  /** devicePixelRatio the sketch sees now (cap × scale) */
  dpr: number;
  /** the render scale now (lower than the setting while adaptive resolution is saving time) */
  scale: number;
  /** JavaScript heap in use, MB (Chrome only; coarse) */
  heap?: number;
  /** WebGL contexts lost since the start (too many contexts, or a GPU reset) */
  lost: number;
  /** frame times of the window, ms (for a graph) */
  samples: number[];
  /** the sketch renders in a background thread (Phase 9.2) */
  worker?: boolean;
  /** the graphics API the sketch draws with (Phase 9.3) */
  api?: 'webgpu' | 'webgl2' | 'webgl' | '2d';
}

export interface SketchError {
  message: string;
  /** 1-based line in the user's code (0 when unknown) */
  line: number;
  column: number;
  kind: 'syntax' | 'runtime' | 'promise' | 'load';
}

export type LogLevel = 'log' | 'info' | 'warn' | 'error';

export type RuntimeMessage =
  | { type: 'ready' }
  | { type: 'started'; runtime: SketchRuntime }
  | { type: 'stats'; stats: FrameStats; paused: boolean; contexts: number; perf?: PerfStats }
  | { type: 'error'; error: SketchError }
  | { type: 'console'; entries: { level: LogLevel; text: string }[]; dropped: number }
  | { type: 'disposed' }
  /** the sketch's clock: sent ~10×/s while it changes, and after every transport action */
  | { type: 'time'; time: SketchTime }
  /** the sketch declared its parameters (psdc.params) */
  | { type: 'params'; schema: ParamSchema }
  /** the captured frame as a PNG data URL (undefined: nothing to capture) */
  | { type: 'capture'; image?: string; width: number; height: number };

export interface SketchTime {
  /** frames since the start (wraps with a looping duration) */
  frame: number;
  /** seconds since the start (wraps with a looping duration) */
  time: number;
  /** frames since the start, never wrapping (seeking works on this) */
  total: number;
  /** the transport is running (false while stopped; a hidden preview also stands still) */
  playing: boolean;
  /** a seek is fast-forwarding */
  seeking: boolean;
}

export const isRuntimeMessage = (data: unknown): data is RuntimeMessage =>
  typeof data === 'object' && data !== null && (data as { __psdc?: unknown }).__psdc === 1 && typeof (data as { type?: unknown }).type === 'string';

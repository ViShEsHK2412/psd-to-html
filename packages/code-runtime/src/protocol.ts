/**
 * Messages between the editor (host) and a sketch preview (the sandboxed runtime iframe).
 *
 * Everything crosses a process boundary via postMessage, so messages are small and infrequent:
 * stats are batched twice per second, console output is batched and capped.
 */
import type { ClockSettings, CodeRuntime, ParamSchema } from '@psdc/model';

export type { ClockSettings, ParamSchema };

/** Every code layer runtime (React Three Fiber runs as a module sketch). */
export type SketchRuntime = CodeRuntime;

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
}

export interface LibraryUrls {
  three: string;
  /** prefix for `three/addons/…` imports, ending with "/" */
  threeAddons: string;
  /** classic-script build of p5 (global and instance mode) */
  p5: string;
  /** classic-script build of q5 (p5-compatible, faster) */
  q5?: string;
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
  | { type: 'capture' };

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
  | { type: 'stats'; stats: FrameStats; paused: boolean; contexts: number }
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

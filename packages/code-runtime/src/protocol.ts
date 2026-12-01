/**
 * Messages between the editor (host) and a sketch preview (the sandboxed runtime iframe).
 *
 * Everything crosses a process boundary via postMessage, so messages are small and infrequent:
 * stats are batched twice per second, console output is batched and capped.
 */
import type { CodeRuntime } from '@psdc/model';

export type SketchRuntime = Exclude<CodeRuntime, 'r3f'>;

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
  | { type: 'dispose' };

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
  | { type: 'disposed' };

export const isRuntimeMessage = (data: unknown): data is RuntimeMessage =>
  typeof data === 'object' && data !== null && (data as { __psdc?: unknown }).__psdc === 1 && typeof (data as { type?: unknown }).type === 'string';

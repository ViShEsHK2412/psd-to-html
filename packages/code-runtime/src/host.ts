/**
 * PreviewHost: owns one sandboxed sketch iframe for the editor (browser only).
 *
 * - Every run gets a fresh iframe (the only reliable way to free JS and GPU state); the previous
 *   one is asked to release its WebGL contexts first.
 * - A watchdog replaces a sketch that stops sending heartbeats (an infinite loop, a 10-second
 *   frame). This only helps because the preview runs in another process (see page.ts).
 * - The sketch is paused while the preview is scrolled out of view, hidden, or the tab is in
 *   the background, and resumed when it comes back (unless the user paused it).
 */
import { importMapFor } from './libraries.ts';
import {
  isRuntimeMessage,
  type ClockSettings,
  type ParamSchema,
  type PerfStats,
  type RenderSettings,
  type SketchTime,
  type FrameStats,
  type HostMessage,
  type LibraryUrls,
  type LogLevel,
  type RuntimeMessage,
  type SketchError,
  type SketchRuntime,
} from './protocol.ts';

export type PreviewStatus = 'idle' | 'loading' | 'running' | 'paused' | 'error' | 'unresponsive';

export interface SketchSpec {
  runtime: SketchRuntime;
  code: string;
  props?: Record<string, unknown>;
  pixelRatio?: number;
  /** the sketch's clock (default: real time) */
  clock?: ClockSettings;
  /** start with the transport stopped (time stands still until play or step) */
  stopped?: boolean;
  /** extra modules of a multi-file sketch (specifier → compiled code) */
  files?: Record<string, string>;
  /** render resolution and adaptive quality */
  render?: RenderSettings;
  /** the project's asset library: file name → URL (psdc.asset) */
  assets?: Record<string, string>;
}

export interface PreviewHostOptions {
  container: HTMLElement;
  /**
   * URL of the preview page (from previewPage()), on a different site than the editor.
   * Pass a function to get a fresh site after a sketch froze: Chromium keeps a frozen renderer
   * process alive and reuses it for the same site, so the next preview must use another site
   * (e.g. `http://sketch-${n}.localhost:5180/…` — every *.localhost name is its own site).
   */
  previewUrl: string | ((generation: number) => string);
  /** optional source transform before running, e.g. guardLoops (JS runtimes only) */
  transform?: (code: string, runtime: SketchRuntime) => string;
  libs: LibraryUrls;
  /** no heartbeat for this long while running → the sketch is replaced (default 2500ms) */
  watchdogMs?: number;
  /** time allowed from iframe creation to the first heartbeat (default 15s; libraries load) */
  bootMs?: number;
  /** extra iframe attributes, e.g. a title */
  title?: string;
  onStatus?: (status: PreviewStatus) => void;
  onStats?: (stats: FrameStats, info: { contexts: number; perf?: PerfStats }) => void;
  onError?: (error: SketchError) => void;
  onConsole?: (entries: { level: LogLevel; text: string }[], dropped: number) => void;
  /** the sketch's clock moved (~10×/s while it runs, and after every transport action) */
  onTime?: (time: SketchTime) => void;
  /** the sketch declared its parameters (psdc.params, or GLSL uniform comments) */
  onParams?: (schema: ParamSchema) => void;
}

const safe = <T,>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export class PreviewHost {
  private opts: PreviewHostOptions;
  private frame: HTMLIFrameElement | undefined;
  private spec: SketchSpec | undefined;
  private status: PreviewStatus = 'idle';
  private lastBeat = 0;
  private bootDeadline = 0;
  private userPaused = false;
  private visible = true;
  private timer: ReturnType<typeof setInterval>;
  private io: IntersectionObserver | undefined;
  private runId = 0;
  /** bumped whenever a frozen sketch had to be abandoned (selects a fresh preview site) */
  private generation = 0;
  /** the transport: stopped means time stands still (separate from pause, which also hides) */
  private stopped = false;
  private lastTime: SketchTime | undefined;
  /** a run that seeks before showing: where it starts, and the previous frame kept on screen until then */
  private startFrame = 0;
  private previous: HTMLIFrameElement | undefined;
  /** GPU time is measured (the performance HUD is open) */
  private hud = false;
  private captureWaiters: ((v: { image: string; width: number; height: number } | undefined) => void)[] = [];

  constructor(opts: PreviewHostOptions) {
    this.opts = opts;
    window.addEventListener('message', this.onMessage);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.timer = setInterval(this.watchdog, 250);
    if (typeof IntersectionObserver !== 'undefined') {
      this.io = new IntersectionObserver((entries) => {
        this.visible = entries.some((e) => e.isIntersecting);
        this.syncPause();
      });
      this.io.observe(opts.container);
    }
  }

  get current(): PreviewStatus {
    return this.status;
  }

  /** Starts (or restarts) a sketch in a fresh iframe, from frame 0. */
  run(spec: SketchSpec): void {
    this.stopped = !!spec.stopped;
    this.startAt(spec, 0);
  }

  /** The last time the sketch reported. */
  get time(): SketchTime | undefined {
    return this.lastTime;
  }

  /** Whether the transport is stopped (time stands still). */
  get transportStopped(): boolean {
    return this.stopped;
  }

  play(): void {
    this.stopped = false;
    // at the end of a non-looping duration, play starts over (like a video player)
    const c = this.spec?.clock;
    const t = this.lastTime;
    if (c && c.duration > 0 && !c.loop && t && t.time >= c.duration - 1 / Math.max(1, c.fps)) return this.seek(0);
    this.post({ type: 'transport', action: 'play' });
  }

  stopTransport(): void {
    this.stopped = true;
    this.post({ type: 'transport', action: 'stop' });
  }

  /** One frame forward (the transport stops). */
  step(): void {
    this.stopped = true;
    this.post({ type: 'transport', action: 'stop' });
    this.post({ type: 'transport', action: 'step' });
  }

  /**
   * Goes to a frame: later frames fast-forward in place; earlier ones restart the sketch and
   * fast-forward from 0 (sketches keep state, so this is the only exact way back), with the
   * current frame left on screen until the new one is there.
   */
  seek(frame: number): void {
    if (!this.spec) return;
    const target = Math.max(0, Math.floor(frame));
    if (this.frame && this.lastTime && target >= this.lastTime.total && this.status !== 'error') {
      this.post({ type: 'seek', frame: target });
      return;
    }
    this.startAt(this.spec, target, true);
  }

  setClock(clock: ClockSettings): void {
    if (this.spec) this.spec = { ...this.spec, clock };
    this.post({ type: 'clock', clock });
  }

  /** The sketch's current frame as a PNG data URL (undefined when it has nothing to show). */
  capture(timeoutMs = 2000): Promise<{ image: string; width: number; height: number } | undefined> {
    if (!this.frame) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const done = (v: { image: string; width: number; height: number } | undefined) => {
        clearTimeout(timer);
        this.captureWaiters = this.captureWaiters.filter((w) => w !== done);
        resolve(v);
      };
      const timer = setTimeout(() => done(undefined), timeoutMs);
      this.captureWaiters.push(done);
      this.post({ type: 'capture' });
    });
  }

  /** Measures GPU time while the performance HUD is open (kept across runs). */
  setHud(on: boolean): void {
    this.hud = on;
    this.post({ type: 'hud', on });
  }

  /** New render resolution / adaptive settings, applied live. */
  setRender(render: RenderSettings | undefined): void {
    if (this.spec) this.spec = { ...this.spec, render };
    this.post({ type: 'render', render: render ?? {} });
  }

  /** Presses a button parameter. */
  trigger(name: string): void {
    this.post({ type: 'trigger', name });
  }

  private startAt(spec: SketchSpec, startFrame: number, keepPrevious = false): void {
    this.spec = spec;
    this.startFrame = startFrame;
    if (keepPrevious && this.frame) {
      // the old frame stays visible (and is told to stop) until the new one has caught up
      this.previous?.remove();
      this.previous = this.frame;
      this.frame = undefined;
      try {
        this.previous.contentWindow?.postMessage({ type: 'transport', action: 'stop' } satisfies HostMessage, '*');
      } catch {
        /* gone */
      }
    } else this.teardown();
    const id = ++this.runId;
    const f = document.createElement('iframe');
    f.className = 'psdc-sketch';
    f.title = this.opts.title ?? 'Sketch preview';
    // No allow-same-origin: the sketch can't touch the editor, its storage or cookies.
    f.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-downloads');
    f.setAttribute('allow', 'accelerometer; gyroscope; fullscreen; xr-spatial-tracking');
    f.style.cssText = 'display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:normal';
    f.dataset.run = String(id);
    if (this.previous) f.style.cssText += ';position:absolute;inset:0;opacity:0';
    const url = this.opts.previewUrl;
    f.src = typeof url === 'function' ? url(this.generation) : url;
    this.frame = f;
    this.lastBeat = 0;
    this.bootDeadline = performance.now() + (this.opts.bootMs ?? 15000);
    this.setStatus('loading');
    this.opts.container.append(f);
  }

  /** Re-runs the last sketch (e.g. after it was stopped by the watchdog). */
  restart(): void {
    if (this.spec) this.run(this.spec);
  }

  pause(): void {
    this.userPaused = true;
    this.syncPause();
  }

  resume(): void {
    this.userPaused = false;
    this.syncPause();
  }

  get paused(): boolean {
    return this.userPaused;
  }

  /** Live props update — no reload. */
  setProps(props: Record<string, unknown>): void {
    if (this.spec) this.spec = { ...this.spec, props };
    this.post({ type: 'props', props });
  }

  stop(): void {
    this.teardown();
    this.setStatus('idle');
  }

  destroy(): void {
    this.teardown();
    clearInterval(this.timer);
    this.io?.disconnect();
    window.removeEventListener('message', this.onMessage);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  // ---------------------------------------------------------------------------

  private get shouldPause(): boolean {
    return this.userPaused || !this.visible || document.hidden;
  }

  private syncPause(): void {
    if (!this.frame) return;
    this.post({ type: this.shouldPause ? 'pause' : 'resume' });
    if (this.status === 'running' || this.status === 'paused') this.setStatus(this.userPaused ? 'paused' : 'running');
    // A paused or hidden sketch still heartbeats, but timers may be throttled: don't misfire.
    this.lastBeat = performance.now();
  }

  private onVisibility = () => this.syncPause();

  /** The seeking frame caught up: show it, drop the one kept on screen. */
  private reveal(): void {
    const old = this.previous;
    if (!old) return;
    this.previous = undefined;
    if (this.frame) this.frame.style.opacity = '';
    try {
      old.contentWindow?.postMessage({ type: 'dispose' } satisfies HostMessage, '*');
    } catch {
      /* gone */
    }
    setTimeout(() => old.remove(), 30);
  }

  private teardown(): void {
    this.reveal();
    const f = this.frame;
    this.frame = undefined;
    if (!f) return;
    try {
      f.contentWindow?.postMessage({ type: 'dispose' } satisfies HostMessage, '*');
    } catch {
      /* already gone */
    }
    // Give the runtime one task to release its WebGL contexts, then drop the frame.
    setTimeout(() => f.remove(), 30);
  }

  private post(msg: HostMessage): void {
    this.frame?.contentWindow?.postMessage(msg, '*');
  }

  private setStatus(s: PreviewStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.opts.onStatus?.(s);
  }

  private onMessage = (e: MessageEvent) => {
    const f = this.frame;
    if (!f || e.source !== f.contentWindow || !isRuntimeMessage(e.data)) return;
    const msg = e.data as RuntimeMessage;
    this.lastBeat = performance.now();
    switch (msg.type) {
      case 'ready':
        if (!this.spec) return;
        let code = this.spec.code;
        if (this.opts.transform && this.spec.runtime !== 'glsl') {
          try {
            code = this.opts.transform(code, this.spec.runtime);
          } catch {
            /* run untransformed */
          }
        }
        this.post({
          type: 'run',
          runtime: this.spec.runtime,
          code,
          props: this.spec.props ?? {},
          pixelRatio: this.spec.pixelRatio ?? 2,
          libs: this.opts.libs,
          importMap: importMapFor(this.opts.libs),
          paused: this.shouldPause,
          clock: this.spec.clock,
          files: this.spec.files && Object.fromEntries(Object.entries(this.spec.files).map(([k, v]) => [k, this.opts.transform ? safe(() => this.opts.transform!(v, this.spec!.runtime), v) : v])),
          startFrame: this.startFrame || undefined,
          stopped: this.stopped || undefined,
          render: this.spec.render,
          hud: this.hud || undefined,
          assets: this.spec.assets,
        });
        break;
      case 'started':
        if (this.status === 'loading') this.setStatus(this.userPaused ? 'paused' : 'running');
        break;
      case 'stats':
        if (this.status === 'loading' && msg.stats.frames > 0) this.setStatus(this.userPaused ? 'paused' : 'running');
        this.opts.onStats?.(msg.stats, { contexts: msg.contexts, perf: msg.perf });
        break;
      case 'error':
        this.reveal();
        this.setStatus('error');
        this.opts.onError?.(msg.error);
        break;
      case 'console':
        this.opts.onConsole?.(msg.entries, msg.dropped);
        break;
      case 'time':
        this.lastTime = msg.time;
        if (this.previous && !msg.time.seeking && msg.time.total >= this.startFrame) this.reveal();
        this.opts.onTime?.(msg.time);
        break;
      case 'params':
        this.opts.onParams?.(msg.schema);
        break;
      case 'capture':
        for (const w of [...this.captureWaiters]) w(msg.image ? { image: msg.image, width: msg.width, height: msg.height } : undefined);
        break;
    }
  };

  private watchdog = () => {
    if (!this.frame || this.status === 'unresponsive' || this.status === 'idle') return;
    const now = performance.now();
    if (this.shouldPause) return;
    const late = this.lastBeat ? now - this.lastBeat > (this.opts.watchdogMs ?? 2500) : now > this.bootDeadline;
    if (!late) return;
    // Remove immediately: a frozen document can't release anything anyway.
    this.frame.remove();
    this.frame = undefined;
    this.generation++;
    this.setStatus('unresponsive');
    this.opts.onError?.({
      message: this.lastBeat
        ? `The sketch stopped responding for over ${Math.round((this.opts.watchdogMs ?? 2500) / 1000)} s (an endless loop or a very long frame), so it was stopped.`
        : 'The sketch did not start in time. Check the browser console of the preview for network errors.',
      line: 0,
      column: 0,
      kind: 'runtime',
    });
  };
}

/**
 * Reports main-thread frames longer than 50 ms in *this* document (Long Animation Frames API,
 * Chromium 123+). Used to show that the editor stays smooth while a sketch runs.
 */
export function observeLongFrames(cb: (durationMs: number) => void): () => void {
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) return () => {};
  const po = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) cb(e.duration);
  });
  po.observe({ type: 'long-animation-frame', buffered: false });
  return () => po.disconnect();
}

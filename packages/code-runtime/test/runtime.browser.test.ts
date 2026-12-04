/**
 * Real-browser tests for the sketch runtime (Chrome via playwright-core, like the fidelity suite).
 *
 * The host page is served from http://localhost:<port> and the preview from http://127.0.0.1:<port>
 * — two different sites — exactly as the lab does, so these tests exercise the real isolation.
 * Skipped when Chrome is not installed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { launchBrowser } from '@psdc/fidelity';
import { EXAMPLES, guardLoops, LIBRARIES, previewPage, PREVIEW_HEADERS, TEMPLATES, vendorFile } from '../src/index.ts';
import { vendorAsset } from '../src/vendor.node.ts';
import { compileSketch } from '../src/compile.ts';
import { tmpdir } from 'node:os';
import { decodePng } from '../../project/src/png.ts';
import { library as assetLibrary } from './asset-fixtures.ts';
const vendorDir = join(tmpdir(), 'psdc-vendor-cache');

const require = createRequire(import.meta.url);
const srcDir = resolve(import.meta.dirname, '../src');
// Resolve package roots from their main entry (three's exports map hides package.json).
const pkgRoot = (name: string) => { let d = dirname(require.resolve(name)); while (!d.endsWith(join('node_modules', name))) d = dirname(d); return d; };
const threeDir = pkgRoot('three');
const p5Dir = pkgRoot('p5');

let ASSETS: Record<string, Uint8Array> = {};
let server: Server;
let port = 0;
let browser: Browser | undefined;
let page: Page;
const consoleErrors: string[] = [];

const HOST_HTML = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<div id="box" style="width:320px;height:240px"></div>
<script type="module">
  import { PreviewHost } from '/src/host.ts';
  window.PreviewHost = PreviewHost;
  const log = (window.__log = { status: [], stats: [], errors: [], console: [] });
  window.makeHost = (port, watchdogMs, page = 'preview.html') => {
    const libOrigin = 'http://127.0.0.1:' + port;
    window.host?.destroy();
    window.host = new PreviewHost({
      container: document.getElementById('box'),
      // a fresh *.localhost site per generation: a frozen sketch's process is never reused
      previewUrl: (g) => 'http://sketch-' + g + '.localhost:' + port + '/' + page,
      libs: { three: libOrigin + '/lib/three/three.module.js', threeAddons: libOrigin + '/lib/three-addons/', p5: libOrigin + '/lib/p5/p5.min.js', p5webgpu: libOrigin + '/lib/p5/p5.webgpu.min.js', q5: libOrigin + '/lib/q5/q5.js', vendor: libOrigin + '/vendor/' },
      watchdogMs,
      onStatus: (s) => log.status.push(s),
      onStats: (s, i) => log.stats.push({ ...s, contexts: i.contexts, perf: i.perf }),
      onError: (e) => log.errors.push(e),
      onConsole: (entries) => log.console.push(...entries),
      onTime: (t) => { log.time = t; },
      onParams: (p) => { log.params = p; },
    });
  };
  window.resizeHost = (w, h) => { document.getElementById('box').style.cssText = 'width:' + w + 'px;height:' + h + 'px'; };
  // Host frame counter: proves the editor keeps rendering while a sketch is frozen.
  window.hostFrames = 0;
  const tick = () => { window.hostFrames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  window.ready = true;
</script>`;

function serve(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x');
  const send = (body: string | Buffer, type: string, headers: Record<string, string> = {}) => {
    res.writeHead(200, { 'content-type': type, ...headers });
    res.end(body);
  };
  const p = url.pathname;
  if (p === '/host.html') return send(HOST_HTML, 'text/html');
  if (p.startsWith('/src/') && p.endsWith('.ts')) {
    const file = join(srcDir, p.slice(5));
    if (!file.startsWith(srcDir)) return res.writeHead(404).end();
    return send(stripTypeScriptTypes(readFileSync(file, 'utf8')), 'text/javascript');
  }
  if (p === '/preview.html') return send(previewPage(), 'text/html', PREVIEW_HEADERS);
  // a browser without WebGPU (for the fallbacks)
  if (p === '/preview-nogpu.html') return send(previewPage().replace('<script>', "<script>Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });</script><script>"), 'text/html', PREVIEW_HEADERS);
  const lib = (base: string, rel: string) => {
    const file = resolve(base, rel);
    if (!file.startsWith(base)) return res.writeHead(404).end();
    send(readFileSync(file), 'text/javascript', PREVIEW_HEADERS);
  };
  if (p.startsWith('/lib/three/')) return lib(join(threeDir, 'build'), p.slice('/lib/three/'.length));
  if (p.startsWith('/lib/three-addons/')) return lib(join(threeDir, 'examples/jsm'), p.slice('/lib/three-addons/'.length));
  if (p.startsWith('/lib/p5/')) return lib(join(p5Dir, 'lib'), p.slice('/lib/p5/'.length));
  if (p === '/lib/q5/q5.js') return lib(pkgRoot('q5'), 'q5.js');
  // the asset library (Phase 9.4), as the lab serves it: /assets/<version>/<name>, open to the previews
  if (p.startsWith('/assets/')) {
    const name = decodeURIComponent(p.split('/').pop() ?? '');
    const bytes = ASSETS[name];
    if (!bytes) return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
    return send(Buffer.from(bytes), 'application/octet-stream', PREVIEW_HEADERS);
  }
  if (p.startsWith('/vendor/')) {
    vendorAsset(p.slice('/vendor/'.length), vendorDir)
      .then((file) => send(readFileSync(file), 'text/javascript', PREVIEW_HEADERS))
      .catch(() => res.writeHead(500).end());
    return;
  }
  res.writeHead(404).end();
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Perf = { cpu: number; gpu?: number; drawCalls: number; triangles: number; textures: number; buffers: number; programs: number; canvas: { width: number; height: number }; dpr: number; scale: number; lost: number; samples: number[] };
const log = () => page.evaluate(() => (window as unknown as { __log: { status: string[]; stats: { fps: number; frames: number; contexts: number; perf?: Perf }[]; errors: { message: string; line: number; kind: string }[]; console: { level: string; text: string }[] } }).__log);
const resetLog = () => page.evaluate(() => Object.assign((window as unknown as { __log: object }).__log, { status: [], stats: [], errors: [], console: [] }));
/** Runs a sketch; JS code goes through the loop guard like in the editor unless `raw`. */
const run = (spec: { runtime: string; code: string; props?: object }, raw = false) =>
  page.evaluate((s) => (window as unknown as { host: { run(s: object): void } }).host.run(s), raw || spec.runtime === 'glsl' ? spec : { ...spec, code: guardLoops(spec.code).code });
const until = async (fn: () => Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await wait(100);
  }
  return false;
};

beforeAll(async () => {
  try {
    browser = await launchBrowser();
  } catch {
    browser = undefined;
    return;
  }
  ASSETS = await assetLibrary();
  server = createServer(serve);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
  page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  await page.goto(`http://localhost:${port}/host.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
  await page.evaluate((p) => (window as unknown as { makeHost(p: number, w: number): void }).makeHost(p, 2000), port);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
});

describe('sketch runtime in Chrome', () => {
  const needsBrowser = () => {
    if (!browser) return false;
    return true;
  };

  it('runs the three.js template in an isolated, cross-site iframe and reports frame stats', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'three', code: TEMPLATES.three.code, props: TEMPLATES.three.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 20))).toBe(true);
    const l = await log();
    expect(l.errors).toEqual([]);
    expect(l.status).toContain('running');
    expect(l.stats.at(-1)!.contexts).toBe(1);
    expect(l.stats.at(-1)!.fps).toBeGreaterThan(10);
    // The preview really is cross-site and sandboxed (opaque origin).
    const frame = page.frames().find((f) => /^http:\/\/sketch-\d+\.localhost:\d+\/preview\.html/.test(f.url()));
    expect(frame).toBeTruthy();
    expect(await frame!.evaluate(() => origin)).toBe('null');
  }, 30_000);

  it('keeps the editor rendering while a sketch is frozen, then stops the sketch (watchdog)', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: `requestAnimationFrame(function f(){ requestAnimationFrame(f); });\nsetTimeout(() => { for (;;) {} }, 800);` }, true);
    expect(await until(async () => (await log()).stats.length > 0)).toBe(true);
    const before = await page.evaluate(() => (window as unknown as { hostFrames: number }).hostFrames);
    await wait(2000); // the sketch is now stuck in an endless loop
    const after = await page.evaluate(() => (window as unknown as { hostFrames: number }).hostFrames);
    // Headless Chrome renders at ~60 fps; a shared main thread would give ~0 frames here.
    expect(after - before).toBeGreaterThan(30);
    expect(await until(async () => (await log()).status.includes('unresponsive'), 6000)).toBe(true);
    expect((await log()).errors.at(-1)!.message).toMatch(/stopped responding/);
    expect(await page.locator('#box iframe').count()).toBe(0);

    // The next run starts on a fresh site (a new process), even though the old one is still stuck.
    await resetLog();
    await run({ runtime: 'canvas', code: TEMPLATES.canvas.code, props: TEMPLATES.canvas.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 5))).toBe(true);
    expect((await log()).errors).toEqual([]);
  }, 40_000);

  it('stops a guarded endless loop with a line-numbered error, keeping the process healthy', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: `let n = 0;
setTimeout(() => {
  while (true) { n++; }
}, 300);
requestAnimationFrame(function f(){ requestAnimationFrame(f); });` });
    expect(await until(async () => (await log()).errors.length > 0, 6000)).toBe(true);
    const l = await log();
    expect(l.errors[0], JSON.stringify(l.errors)).toMatchObject({ line: 3 });
    expect(l.errors[0]!.message).toMatch(/endless loop/);
    expect(l.status).not.toContain('unresponsive');
    // Frames keep coming after the loop was stopped.
    const f0 = (await log()).stats.at(-1)?.frames ?? 0;
    expect(await until(async () => ((await log()).stats.at(-1)?.frames ?? 0) > f0 + 10)).toBe(true);
  }, 30_000);

  it('reports syntax and runtime errors with the line number in the user code', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: `const a = 1;\nconst b = 2;\nconst c = ;\n` });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'syntax' });

    await resetLog();
    await run({ runtime: 'canvas', code: `let x = 1;\nsetTimeout(() => {\n  missingFunction(x);\n}, 10);\n` });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'runtime' });
    expect((await log()).errors[0]!.message).toMatch(/missingFunction/);
  }, 30_000);

  it('pauses (holding animation frames) and resumes', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: TEMPLATES.canvas.code, props: TEMPLATES.canvas.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 10))).toBe(true);
    await page.evaluate(() => (window as unknown as { host: { pause(): void } }).host.pause());
    await wait(700);
    const a = (await log()).stats.at(-1)!.frames;
    await wait(1100);
    const b = (await log()).stats.at(-1)!.frames;
    expect(b - a).toBeLessThanOrEqual(1);
    expect((await log()).status.at(-1)).toBe('paused');
    await page.evaluate(() => (window as unknown as { host: { resume(): void } }).host.resume());
    expect(await until(async () => (await log()).stats.at(-1)!.frames > b + 10)).toBe(true);
  }, 30_000);

  it('never double-counts frames when pause and resume race the first frame', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: TEMPLATES.canvas.code, props: TEMPLATES.canvas.props });
    // Toggle rapidly while the sketch boots (as visibility changes do in the editor).
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => (window as unknown as { host: { pause(): void } }).host.pause());
      await page.evaluate(() => (window as unknown as { host: { resume(): void } }).host.resume());
    }
    await wait(1600);
    const refresh = await page.evaluate(() => new Promise<number>((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(f); else r(n * 2); }; requestAnimationFrame(f); }));
    const fps = (await log()).stats.at(-1)!.fps;
    expect(fps).toBeGreaterThan(0);
    expect(fps).toBeLessThanOrEqual(Math.max(refresh, 60) * 1.25);
  }, 30_000);

  for (const rt of ['three', 'glsl', 'p5', 'canvas'] as const) {
    it(`reports a frame rate no higher than the display refresh (${rt})`, async () => {
      if (!needsBrowser()) return;
      await resetLog();
      await run({ runtime: rt, code: TEMPLATES[rt].code, props: TEMPLATES[rt].props });
      expect(await until(async () => (await log()).stats.filter((x) => x.frames > 0).length >= 3, 15000)).toBe(true);
      const refresh = await page.evaluate(() => new Promise<number>((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
      const fps = (await log()).stats.at(-1)!.fps;
      expect(fps, `refresh ${refresh}`).toBeLessThanOrEqual(Math.max(refresh, 60) * 1.25);
    }, 30_000);
  }

  // Every Blank starter and every example must keep running without errors (the old canvas starter
  // threw on a negative arc radius about 1.3 s in, so a short smoke test missed it). Blank starters
  // also declare their parameters, so the controls are never empty.
  const STARTS = [
    ...(Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]).map((rt) => ({ rt, name: 'blank starter', blank: true, ...TEMPLATES[rt] })),
    ...(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[]).flatMap((rt) => EXAMPLES[rt].map((ex) => ({ rt, name: `example "${ex.id}"`, blank: false, ...ex }))),
  ];
  for (const start of STARTS) {
    it(`the ${start.rt} ${start.name} runs for 2 s without errors, at small and large layer sizes`, async () => {
      if (!needsBrowser()) return;
      for (const size of [[64, 48], [400, 300]] as const) {
        await resetLog();
        await page.evaluate(() => Object.assign((window as unknown as { __log: object }).__log, { params: undefined }));
        await page.evaluate(([w, h]) => (window as unknown as { resizeHost(w: number, h: number): void }).resizeHost(w, h), size);
        await run({ runtime: start.rt, code: compileSketch({ code: start.code, language: start.language }).code, props: start.props });
        await wait(2000);
        const l = await log();
        expect(l.errors, `${start.rt} ${start.name} at ${size.join('×')}`).toEqual([]);
        if (start.blank) expect(Object.keys((l as unknown as { params?: object }).params ?? {}).length, `${start.rt} declares parameters`).toBeGreaterThan(0);
      }
      await page.evaluate(() => (window as unknown as { resizeHost(w: number, h: number): void }).resizeHost(320, 240));
    }, 30_000);
  }

  it('runs Shadertoy-style shaders (mainImage, iTime, iResolution, iMouse) and reports their lines', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    // Shadertoy's own default shader, as pasted from shadertoy.com/new
    const toy = `void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec2 uv = fragCoord/iResolution.xy;
    vec3 col = 0.5 + 0.5*cos(iTime+uv.xyx+vec3(0,2,4)+iMouse.x*0.0+float(iFrame)*0.0);
    fragColor = vec4(col,1.0);
}
`;
    await run({ runtime: 'glsl', code: toy });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 10))).toBe(true);
    expect((await log()).errors).toEqual([]);
    await resetLog();
    await run({ runtime: 'glsl', code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  oops;
}
` });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'syntax' });
  }, 30_000);

  it('runs each animation frame callback once per frame, even with several previews in one process', async () => {
    if (!needsBrowser()) return;
    // Four previews on the SAME site share a renderer process (the worst case).
    const result = await page.evaluate(async (port) => {
      const PreviewHost = (window as unknown as { PreviewHost: typeof import('../src/host.ts').PreviewHost }).PreviewHost;
      const boxes: HTMLElement[] = [];
      const fps: number[][] = [[], [], [], []];
      const counts: string[] = [];
      const hosts = [0, 1, 2, 3].map((i) => {
        const box = document.createElement('div');
        box.style.cssText = 'width:160px;height:120px';
        document.body.append(box);
        boxes.push(box);
        return new PreviewHost({
          container: box,
          previewUrl: 'http://sketch-shared.localhost:' + port + '/preview.html',
          libs: { three: '', threeAddons: '', p5: '' },
          onStats: (s) => fps[i]!.push(s.fps),
          onConsole: (entries) => entries.forEach((e) => counts.push(i + ':' + e.text)),
        });
      });
      // Each sketch counts its own draw calls per distinct frame timestamp.
      const code = 'let last = -1, dup = 0, n = 0; function f(t) { if (t === last) dup++; last = t; n++; if (n === 120) console.log("dup=" + dup); requestAnimationFrame(f); } requestAnimationFrame(f);';
      hosts.forEach((h) => h.run({ runtime: 'canvas', code }));
      await new Promise((r) => setTimeout(r, 4000));
      const refresh = await new Promise<number>((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); });
      hosts.forEach((h) => h.destroy());
      boxes.forEach((b) => b.remove());
      return { fps: fps.map((a) => a.at(-1) ?? 0), counts, refresh };
    }, port);
    expect(result.counts.length, JSON.stringify(result)).toBe(4);
    for (const c of result.counts) expect(c).toMatch(/dup=0$/);
    for (const f of result.fps) expect(f, JSON.stringify(result)).toBeLessThanOrEqual(Math.max(result.refresh, 60) * 1.25);
  }, 30_000);

  it('updates props live without reloading', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'canvas', code: `psdc.onProps((p) => console.log('size=' + p.size));\nrequestAnimationFrame(function f(){ requestAnimationFrame(f); });`, props: { size: 1 } });
    expect(await until(async () => (await log()).stats.length > 1)).toBe(true);
    await page.evaluate(() => (window as unknown as { host: { setProps(p: object): void } }).host.setProps({ size: 7 }));
    expect(await until(async () => (await log()).console.some((c) => c.text === 'size=7'))).toBe(true);
  }, 30_000);

  it('runs p5 (global mode) and GLSL, and reports GLSL compile errors by line', async () => {
    if (!needsBrowser()) return;
    await resetLog();
    await run({ runtime: 'p5', code: TEMPLATES.p5.code, props: TEMPLATES.p5.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 10), 15000)).toBe(true);
    expect((await log()).errors).toEqual([]);

    await resetLog();
    await run({ runtime: 'glsl', code: TEMPLATES.glsl.code, props: TEMPLATES.glsl.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 10))).toBe(true);
    expect((await log()).errors).toEqual([]);

    await resetLog();
    await run({ runtime: 'glsl', code: `void main() {\n  fragColor = vec4(1.0);\n  oops;\n}\n` });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'syntax' });
  }, 40_000);

  it('survives 30 rapid WebGL reloads without exhausting contexts', async () => {
    if (!needsBrowser()) return;
    consoleErrors.length = 0;
    for (let i = 0; i < 30; i++) {
      await run({ runtime: 'three', code: TEMPLATES.three.code, props: TEMPLATES.three.props });
      await wait(60);
    }
    await resetLog();
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 5), 15000)).toBe(true);
    const l = await log();
    expect(l.errors).toEqual([]);
    expect(l.stats.at(-1)!.contexts).toBe(1);
    expect(await page.locator('#box iframe').count()).toBe(1);
    expect(consoleErrors.filter((e) => /WebGL|context/i.test(e))).toEqual([]);
  }, 60_000);
});

describe('sketch clock, transport and params (Phase 8.4)', () => {
  type Time = { frame: number; time: number; total: number; playing: boolean; seeking: boolean };
  const time = () => page.evaluate(() => (window as unknown as { __log: { time?: Time } }).__log.time);
  const params = () => page.evaluate(() => (window as unknown as { __log: { params?: Record<string, unknown> } }).__log.params);
  const host = (method: string, ...args: unknown[]) =>
    page.evaluate(([m, a]) => (window as unknown as { host: Record<string, (...x: unknown[]) => unknown> }).host[m as string]!(...(a as unknown[])), [method, args] as const);
  const runClock = async (code: string, clock: object, extra: object = {}) => {
    await resetLog();
    await page.evaluate(() => Object.assign((window as unknown as { __log: object }).__log, { time: undefined, params: undefined }));
    await run({ runtime: 'canvas', code, ...extra, clock } as never);
  };
  // Logs, every frame, the frame number, psdc time and the deltas of performance.now and rAF time.
  const CLOCK_SKETCH = `let last = performance.now(), lastT = 0;
requestAnimationFrame(function f(t) {
  const now = performance.now();
  console.log(JSON.stringify({ frame: psdc.frame, time: psdc.time, dNow: now - last, dT: t - lastT }));
  last = now; lastT = t;
  requestAnimationFrame(f);
});`;
  const frames = async () => (await log()).console.map((c) => JSON.parse(c.text) as { frame: number; time: number; dNow: number; dT: number });

  it('steps a fixed 30 fps clock exactly, frame by frame, with time standing still between', async () => {
    if (!browser) return;
    await runClock(CLOCK_SKETCH, { mode: 'fixed', fps: 30, duration: 0, loop: false });
    expect(await until(async () => ((await time())?.total ?? 0) > 3)).toBe(true);
    await host('stopTransport');
    await wait(300);
    const stoppedAt = (await time())!.total;
    await wait(400);
    expect((await time())!.total).toBe(stoppedAt); // stopped: no frames, no time
    for (let i = 0; i < 3; i++) await host('step');
    expect(await until(async () => (await time())!.total === stoppedAt + 3)).toBe(true);
    const t = (await time())!;
    expect(t.playing).toBe(false);
    expect(t.time).toBeCloseTo((stoppedAt + 3) / 30, 6);
    await wait(250);
    const steps = (await frames()).slice(-3);
    for (const s of steps) {
      expect(s.dNow).toBeCloseTo(1000 / 30, 6); // performance.now advanced exactly one frame
      expect(s.dT).toBeCloseTo(1000 / 30, 6);
    }
  }, 30_000);

  it('seeks forward in place and backward by replaying from the start', async () => {
    if (!browser) return;
    await runClock(CLOCK_SKETCH, { mode: 'fixed', fps: 60, duration: 0, loop: false });
    expect(await until(async () => ((await time())?.total ?? 0) > 2)).toBe(true);
    await host('stopTransport');
    await host('seek', 240);
    expect(await until(async () => (await time())?.total === 240 && !(await time())!.seeking)).toBe(true);
    expect((await time())!.time).toBeCloseTo(4, 6);
    await host('seek', 60);
    expect(await until(async () => (await time())?.total === 60 && !(await time())!.seeking, 10_000)).toBe(true);
    expect((await time())!.playing).toBe(false); // the transport state survives the replay
    expect(await until(async () => (await page.locator('#box iframe').count()) === 1)).toBe(true); // the frame kept on screen is removed
    // the replay ran every frame from 0: the sketch saw frames 0..60 in order
    const seen = (await frames()).map((f) => f.frame);
    expect(seen.slice(-61)).toEqual(Array.from({ length: 61 }, (_, i) => i));
  }, 30_000);

  it('wraps time and frame with a looping duration, and stops at the end without loop', async () => {
    if (!browser) return;
    await runClock(CLOCK_SKETCH, { mode: 'fixed', fps: 10, duration: 1, loop: true }, { stopped: true });
    expect(await until(async () => (await time()) !== undefined)).toBe(true);
    await host('seek', 25);
    expect(await until(async () => (await time())?.total === 25)).toBe(true);
    expect(await time()).toMatchObject({ frame: 5 });
    expect((await time())!.time).toBeCloseTo(0.5, 6);

    await host('setClock', { mode: 'fixed', fps: 60, duration: 0.5, loop: false });
    await host('seek', 0);
    await host('play');
    expect(await until(async () => (await time())?.playing === false && (await time())!.total >= 30, 6000)).toBe(true);
    expect((await time())!.total).toBe(30); // stopped exactly at the end
  }, 30_000);

  it('declares params, keeps saved values that fit, and runs button handlers', async () => {
    if (!browser) return;
    await runClock(
      `const p = psdc.params({
  count: { value: 5, min: 0, max: 10, step: 1 },
  tint: '#f00',
  mode: { value: 'dots', options: ['dots', 'lines'] },
  size: [1, 2],
  label: 'hello',
  on: true,
  reset: () => console.log('reset pressed ' + p.count),
});
console.log(JSON.stringify(p));
psdc.onProps((q) => console.log('props ' + q.count + ' ' + (q === p)));
requestAnimationFrame(function f() { requestAnimationFrame(f); });`,
      { mode: 'realtime', fps: 60, duration: 0, loop: false },
      { props: { count: 7, tint: 'not a colour' } },
    );
    expect(await until(async () => (await params()) !== undefined)).toBe(true);
    expect(await params()).toEqual({
      count: { type: 'number', value: 5, min: 0, max: 10, step: 1 },
      tint: { type: 'color', value: '#ff0000' },
      mode: { type: 'select', value: 'dots', options: ['dots', 'lines'] },
      size: { type: 'vector', value: [1, 2] },
      label: { type: 'text', value: 'hello' },
      on: { type: 'boolean', value: true },
      reset: { type: 'button' },
    });
    expect(await until(async () => (await log()).console.length > 0)).toBe(true);
    // the saved count fits and wins; the invalid tint falls back to the default
    expect(JSON.parse((await log()).console[0]!.text)).toEqual({ count: 7, tint: '#ff0000', mode: 'dots', size: [1, 2], label: 'hello', on: true });
    await host('setProps', { count: 9, tint: '#00ff00', mode: 'lines', size: [1, 2], label: 'hello', on: true });
    await host('trigger', 'reset');
    expect(await until(async () => (await log()).console.some((c) => c.text === 'reset pressed 9'))).toBe(true);
    expect((await log()).console.some((c) => c.text === 'props 9 true')).toBe(true); // updated in place
  }, 30_000);

  it('turns commented GLSL uniforms into params and feeds them typed values', async () => {
    if (!browser) return;
    await resetLog();
    await page.evaluate(() => Object.assign((window as unknown as { __log: object }).__log, { params: undefined }));
    await run({
      runtime: 'glsl',
      code: `uniform float u_speed; // value=2 min=0 max=5 label=Speed
uniform vec3 u_tint; // value=#3366ff
uniform bool u_invert; // value=true
uniform vec2 u_offset; // value=0.25,0.5
void main() { fragColor = vec4(u_tint * u_speed * 0.1 + vec3(u_offset, 0.0), u_invert ? 1.0 : 0.5); }`,
    });
    expect(await until(async () => (await params()) !== undefined)).toBe(true);
    expect(await params()).toEqual({
      speed: { type: 'number', value: 2, min: 0, max: 5, label: 'Speed' },
      tint: { type: 'color', value: '#3366ff' },
      invert: { type: 'boolean', value: true },
      offset: { type: 'vector', value: [0.25, 0.5] },
    });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 5))).toBe(true);
    expect((await log()).errors).toEqual([]);
  }, 30_000);
});

describe('TypeScript, JSX, several files and React Three Fiber (Phase 6)', () => {
  it('runs a TypeScript sketch split across files, with errors on the right line', async () => {
    if (!browser) return;
    await resetLog();
    const c = compileSketch({
      code: `import { greet } from './lib/greet';\nimport type { Point } from './types.ts';\nconst p: Point = { x: 1, y: 2 };\nconsole.log(greet('files') + ' ' + (p.x + p.y));\nrequestAnimationFrame(function f() { requestAnimationFrame(f); });`,
      language: 'ts',
      files: { 'lib/greet.ts': `import { exclaim } from '../util.js';\nexport const greet = (who: string): string => exclaim('hello ' + who);`, 'util.js': "export const exclaim = (s) => s + '!';", 'types.ts': 'export interface Point { x: number; y: number }' },
    });
    await page.evaluate((s) => (window as unknown as { host: { run(s: object): void } }).host.run(s), { runtime: 'canvas', code: c.code, files: c.files });
    expect(await until(async () => (await log()).console.some((m) => m.text === 'hello files! 3'))).toBe(true);
    expect((await log()).errors).toEqual([]);

    await resetLog();
    const bad = compileSketch({ code: 'const a: number = 1;\nconst b: string = "x";\nnull.boom();\n', language: 'ts' });
    await run({ runtime: 'canvas', code: bad.code });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'runtime' });
  }, 30_000);

  it('runs the React Three Fiber starter (JSX, one shared React)', async () => {
    if (!browser) return;
    await resetLog();
    await run({ runtime: 'r3f', code: compileSketch({ code: TEMPLATES.r3f.code, language: 'jsx' }).code, props: TEMPLATES.r3f.props });
    expect(await until(async () => (await log()).stats.some((s) => s.frames > 10 && s.contexts === 1), 15_000)).toBe(true);
    expect((await log()).errors).toEqual([]);
  }, 40_000);
});

describe('performance figures and render resolution (Phase 9.1)', () => {
  const hostCall = (fn: string, arg?: unknown) => page.evaluate(([f, a]) => (window as unknown as { host: Record<string, (x: unknown) => void> }).host[f as string]!(a), [fn, arg] as const);
  const lastPerf = async () => (await log()).stats.at(-1)?.perf;

  it('counts draw calls, triangles and WebGL objects, and measures GPU time while asked', async () => {
    if (!browser) return;
    await resetLog();
    await run({ runtime: 'three', code: EXAMPLES.three[0]!.code, props: EXAMPLES.three[0]!.props });
    // one torus knot: 256 × 48 segments → 24 576 triangles, in one draw call per frame (the first
    // window can include frames from before the scene started drawing, so wait for a full one)
    expect(await until(async () => (await lastPerf())?.triangles === 256 * 48 * 2)).toBe(true);
    const p = (await lastPerf())!;
    expect(p.drawCalls).toBe(1);
    expect(p.textures + p.buffers).toBeGreaterThan(0);
    expect(p.programs).toBeGreaterThanOrEqual(1);
    expect(p.canvas).toEqual({ width: 320, height: 240 });
    expect(p.cpu).toBeGreaterThanOrEqual(0);
    expect(p.samples.length).toBeGreaterThan(5);
    expect(p.gpu).toBeUndefined(); // not asked for
    await hostCall('setHud', true);
    // timer queries exist in desktop Chrome; when the GPU can't time, gpu stays undefined
    const supported = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')?.getExtension('EXT_disjoint_timer_query_webgl2'));
    if (supported) expect(await until(async () => typeof (await lastPerf())?.gpu === 'number')).toBe(true);
    await hostCall('setHud', false);
    expect((await log()).errors).toEqual([]);
  }, 30_000);

  it('renders at a lower resolution, and changes it live with a resize event', async () => {
    if (!browser) return;
    await resetLog();
    const code = `const c = document.createElement('canvas'); document.body.append(c);
const size = () => { c.width = Math.round(innerWidth * devicePixelRatio); c.height = Math.round(innerHeight * devicePixelRatio); console.log('size ' + c.width + 'x' + c.height); };
size(); addEventListener('resize', size);
requestAnimationFrame(function f() { requestAnimationFrame(f); });`;
    await page.evaluate((s) => (window as unknown as { host: { run(s: object): void } }).host.run(s), { runtime: 'canvas', code, render: { scale: 0.5 } });
    expect(await until(async () => (await log()).console.some((m) => m.text === 'size 160x120'))).toBe(true);
    expect(await until(async () => (await lastPerf())?.scale === 0.5)).toBe(true);
    await hostCall('setRender', { scale: 0.25 });
    expect(await until(async () => (await log()).console.some((m) => m.text === 'size 80x60'))).toBe(true);
    await hostCall('setRender', {});
    expect(await until(async () => (await log()).console.some((m) => m.text === 'size 320x240'))).toBe(true);
  }, 30_000);

  it('lowers the resolution while frames are slow (adaptive), down to the lowest scale', async () => {
    if (!browser) return;
    await resetLog();
    // 40 ms of work per frame against a 60 fps target
    const code = `const c = document.createElement('canvas'); document.body.append(c);
addEventListener('resize', () => console.log('dpr ' + devicePixelRatio));
requestAnimationFrame(function f() { const end = __psdcNow() + 40; while (__psdcNow() < end) {} requestAnimationFrame(f); }); // psdc-noprotect`;
    await page.evaluate((s) => (window as unknown as { host: { run(s: object): void } }).host.run(s), { runtime: 'canvas', code, render: { adaptive: true, minScale: 0.5 } });
    expect(await until(async () => (await lastPerf())?.scale === 0.5, 15_000)).toBe(true);
    const l = await log();
    expect(l.console.filter((m) => m.text.startsWith('dpr ')).length).toBeGreaterThanOrEqual(2); // stepped down
    expect(l.console.at(-1)?.text).toBe('dpr 0.5');
    expect(l.errors).toEqual([]);
  }, 30_000);

  it('reports a lost WebGL context with a warning', async () => {
    if (!browser) return;
    await resetLog();
    await run({ runtime: 'canvas', code: `const gl = document.createElement('canvas').getContext('webgl2');
setTimeout(() => gl.getExtension('WEBGL_lose_context').loseContext(), 300);
requestAnimationFrame(function f() { requestAnimationFrame(f); });` });
    expect(await until(async () => ((await lastPerf())?.lost ?? 0) === 1)).toBe(true);
    expect((await log()).console.some((m) => m.level === 'warn' && /WebGL context was lost/.test(m.text))).toBe(true);
  }, 30_000);
});

describe('background thread (Phase 9.2)', () => {
  const lastPerf = async () => (await log()).stats.at(-1)?.perf as (Perf & { worker?: boolean }) | undefined;
  const runSpec = (s: object) => page.evaluate((x) => (window as unknown as { host: { run(s: object): void } }).host.run(x), s);
  const previewFrame = () => page.frames().find((f) => /preview\.html/.test(f.url()) && f.parentFrame() === page.mainFrame());

  it('runs GLSL in a worker by default, with stats, time and a still frame', async () => {
    if (!browser) return;
    await resetLog();
    await run({ runtime: 'glsl', code: TEMPLATES.glsl.code, props: TEMPLATES.glsl.props });
    expect(await until(async () => (await lastPerf())?.worker === true && ((await log()).stats.at(-1)?.frames ?? 0) > 10)).toBe(true);
    const l = await log();
    expect(l.errors).toEqual([]);
    expect(l.stats.at(-1)!.contexts).toBe(1);
    expect((await lastPerf())!.canvas).toEqual({ width: 320, height: 240 });
    // the page holds only the placeholder canvas; drawing happens in the worker
    expect(await previewFrame()!.evaluate(() => document.querySelectorAll('canvas').length)).toBe(1);
    const still = await page.evaluate(() => (window as unknown as { host: { capture(): Promise<{ image: string; width: number } | undefined> } }).host.capture());
    expect(still?.width).toBe(320);
    expect(still?.image.startsWith('data:image/png;base64,')).toBe(true);
    // turned off: the same shader runs on the page
    await resetLog();
    await runSpec({ runtime: 'glsl', code: TEMPLATES.glsl.code, props: TEMPLATES.glsl.props, render: { worker: false } });
    expect(await until(async () => (await lastPerf())?.worker === false && ((await log()).stats.at(-1)?.frames ?? 0) > 5)).toBe(true);
  }, 30_000);

  it('runs a three.js sketch unchanged in a worker, addons sharing its three, input forwarded', async () => {
    if (!browser) return;
    await resetLog();
    const code = EXAMPLES.three[0]!.code.replace(
      "import * as THREE from 'three';",
      "import * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
    ) + `\nconst controls = new OrbitControls(camera, renderer.domElement);\ncontrols.addEventListener('change', () => console.log('orbit ' + camera.position.x.toFixed(2)));\nconsole.log('same three ' + (controls.object instanceof THREE.Camera));\n`;
    await runSpec({ runtime: 'three', code: guardLoops(code).code, props: EXAMPLES.three[0]!.props, render: { worker: true } });
    expect(await until(async () => (await lastPerf())?.triangles === 256 * 48 * 2)).toBe(true);
    expect((await lastPerf())!.worker).toBe(true);
    expect((await log()).console.some((m) => m.text === 'same three true')).toBe(true);
    // drag on the page's canvas: OrbitControls in the worker turns the camera
    await previewFrame()!.evaluate(async () => {
      const c = document.querySelector('canvas')!;
      const ev = (type: string, x: number) => c.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 100, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: true, bubbles: true }));
      ev('pointerdown', 100);
      for (let x = 110; x <= 200; x += 10) {
        ev('pointermove', x);
        await new Promise((r) => setTimeout(r, 16));
      }
      ev('pointerup', 200);
    });
    expect(await until(async () => (await log()).console.some((m) => m.text.startsWith('orbit '))) ).toBe(true);
    expect((await log()).errors).toEqual([]);
  }, 30_000);

  it('reports runtime errors on the right line, and explains missing page elements', async () => {
    if (!browser) return;
    await resetLog();
    await runSpec({ runtime: 'canvas', code: guardLoops(`const c = document.createElement('canvas').getContext('2d');\nlet n = 0;\nrequestAnimationFrame(() => { n.boom(); });\n`).code, render: { worker: true } });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 3, kind: 'runtime' });
    await resetLog();
    await runSpec({ runtime: 'canvas', code: `document.createElement('canvas');\nconst img = document.createElement('img');\n`, render: { worker: true } });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]!.message).toMatch(/not available in the background thread.*createImageBitmap/);
    expect((await log()).errors[0]!.line).toBe(2);
  }, 30_000);

  it('steps a fixed clock in the worker, and stops a stuck worker sketch (watchdog)', async () => {
    if (!browser) return;
    await resetLog();
    await runSpec({ runtime: 'glsl', code: TEMPLATES.glsl.code, clock: { mode: 'fixed', fps: 30, duration: 0, loop: false }, stopped: true });
    expect(await until(async () => (await log()).status.includes('running'))).toBe(true);
    const frame = () => page.evaluate(() => (window as unknown as { __log: { time?: { total: number } } }).__log.time?.total ?? -1);
    const f0 = await frame();
    await page.evaluate(() => (window as unknown as { host: { step(): void } }).host.step());
    expect(await until(async () => (await frame()) === f0 + 1)).toBe(true);

    await resetLog();
    await runSpec({ runtime: 'canvas', code: `requestAnimationFrame(function f(){ requestAnimationFrame(f); });\nsetTimeout(() => { for (;;) {} }, 800);`, render: { worker: true } });
    expect(await until(async () => (await log()).stats.length > 0)).toBe(true);
    const before = await page.evaluate(() => (window as unknown as { hostFrames: number }).hostFrames);
    expect(await until(async () => (await log()).status.includes('unresponsive'), 8000)).toBe(true);
    const after = await page.evaluate(() => (window as unknown as { hostFrames: number }).hostFrames);
    expect(after - before).toBeGreaterThan(30);
  }, 40_000);
});

describe('WebGPU (Phase 9.3)', () => {
  const lastPerf = async () => (await log()).stats.at(-1)?.perf as (Perf & { worker?: boolean; api?: string }) | undefined;
  const runSpec = (x: object) => page.evaluate((y) => (window as unknown as { host: { run(s: object): void } }).host.run(y), x);
  // the knot (three's WebGPU backend adds a full-screen triangle of its own)
  const TRIS = 256 * 48 * 2;

  it('runs the three.js WebGPU starter (TSL) on WebGPU, with figures, GPU time and a still frame', async () => {
    if (!browser) return;
    await resetLog();
    await page.evaluate(() => (window as unknown as { host: { setHud(on: boolean): void } }).host.setHud(true));
    await runSpec({ runtime: 'webgpu', code: guardLoops(EXAMPLES.webgpu[0]!.code).code, props: EXAMPLES.webgpu[0]!.props });
    expect(await until(async () => ((await lastPerf())?.triangles ?? 0) >= TRIS, 15_000)).toBe(true);
    const p = (await lastPerf())!;
    expect(p.api).toBe('webgpu');
    expect(p.drawCalls).toBeGreaterThanOrEqual(1);
    expect(p.programs).toBeGreaterThanOrEqual(1);
    expect(p.buffers).toBeGreaterThan(0);
    expect(await until(async () => typeof (await lastPerf())?.gpu === 'number')).toBe(true);
    const l = await log();
    expect(l.console.some((m) => m.text === 'Rendering with WebGPU')).toBe(true);
    expect(l.errors).toEqual([]);
    expect(l.stats.at(-1)!.contexts).toBe(0); // WebGPU doesn't use the WebGL context budget
    const still = await page.evaluate(() => (window as unknown as { host: { capture(): Promise<{ image: string; width: number } | undefined> } }).host.capture());
    expect(still?.width).toBe(320);
    await page.evaluate(() => (window as unknown as { host: { setHud(on: boolean): void } }).host.setHud(false));
  }, 40_000);

  it('falls back to WebGL 2 by itself (forceWebGL), and runs in a background thread', async () => {
    if (!browser) return;
    await resetLog();
    await runSpec({ runtime: 'webgpu', code: guardLoops(EXAMPLES.webgpu[0]!.code.replace('new THREE.WebGPURenderer({ antialias: true, alpha: true })', 'new THREE.WebGPURenderer({ antialias: true, alpha: true, forceWebGL: true })')).code, props: EXAMPLES.webgpu[0]!.props });
    expect(await until(async () => ((await lastPerf())?.triangles ?? 0) >= TRIS, 15_000)).toBe(true);
    expect((await lastPerf())!.api).toBe('webgl2');
    expect((await log()).console.some((m) => /rendering with WebGL 2/.test(m.text))).toBe(true);

    await resetLog();
    await runSpec({ runtime: 'webgpu', code: guardLoops(EXAMPLES.webgpu[0]!.code).code, props: EXAMPLES.webgpu[0]!.props, render: { worker: true } });
    expect(await until(async () => ((await lastPerf())?.triangles ?? 0) >= TRIS, 15_000)).toBe(true);
    expect(await lastPerf()).toMatchObject({ api: 'webgpu', worker: true });
    expect((await log()).errors).toEqual([]);
  }, 40_000);

  it('runs p5 in WEBGPU mode, and in WEBGL mode where WebGPU is missing', async () => {
    if (!browser) return;
    await resetLog();
    await runSpec({ runtime: 'p5webgpu', code: guardLoops(TEMPLATES.p5webgpu.code).code, props: TEMPLATES.p5webgpu.props });
    expect(await until(async () => ((await lastPerf())?.drawCalls ?? 0) > 0 && (await lastPerf())?.api === 'webgpu', 15_000)).toBe(true);
    expect((await log()).errors).toEqual([]);

    await page.evaluate((p) => (window as unknown as { makeHost(p: number, w: number, page: string): void }).makeHost(p, 2000, 'preview-nogpu.html'), port);
    try {
      await resetLog();
      await runSpec({ runtime: 'p5webgpu', code: guardLoops(TEMPLATES.p5webgpu.code).code, props: TEMPLATES.p5webgpu.props });
      expect(await until(async () => ((await lastPerf())?.drawCalls ?? 0) > 0, 15_000)).toBe(true);
      expect((await lastPerf())!.api).toBe('webgl2');
      const l = await log();
      expect(l.console.some((m) => /WebGPU is not available here/.test(m.text))).toBe(true);
      expect(l.errors).toEqual([]);
    } finally {
      await page.evaluate((p) => (window as unknown as { makeHost(p: number, w: number): void }).makeHost(p, 2000), port);
    }
  }, 40_000);
});

describe('asset library (Phase 9.4)', () => {
  const runSpec = (s: object) => page.evaluate((x) => (window as unknown as { host: { run(s: object): void } }).host.run(x), s);
  const assets = () => Object.fromEntries(Object.keys(ASSETS).map((n) => [n, `http://127.0.0.1:${port}/assets/v1/${encodeURIComponent(n)}`]));
  const said = async (prefix: string) => (await log()).console.find((m) => m.text.startsWith(prefix))?.text;

  it('gives sketches the URLs of their files (any letter case), and names what is there when one is missing', async () => {
    if (!browser) return;
    await resetLog();
    const code = `const data = await (await fetch(psdc.asset('Data.JSON'))).json();
console.log('json ' + data.n + ' ' + psdc.hasAsset('RED.png') + ' ' + psdc.assets.join(','));
try { psdc.asset('robot.glb'); } catch (e) { console.log('missing ' + e.message); }
requestAnimationFrame(function f() { requestAnimationFrame(f); });
`;
    await runSpec({ runtime: 'canvas', code: guardLoops(code).code, assets: assets() });
    expect(await until(async () => !!(await said('missing ')))).toBe(true);
    expect(await said('json ')).toBe('json 42 true data.json,red.png,sky.hdr,tri.bin,tri.glb,tri.gltf');
    expect(await said('missing ')).toMatch(/No file "robot\.glb" in the asset library\. It has: data\.json, red\.png/);
    expect((await log()).errors).toEqual([]);
  }, 30_000);

  const THREE_ASSETS = `import * as THREE from 'three';
import { load, loadEnvironment } from 'psdc/three';
const renderer = new THREE.WebGLRenderer({ alpha: true });
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 3;
const a = await load('tri.glb', renderer);
const b = await load('tri.gltf', renderer); // its buffer: "buffers/tri.bin", found in the library by name
const env = await loadEnvironment('sky.hdr');
const tex = await load('red.png', renderer);
scene.add(a.scene, b.scene);
scene.environment = env;
console.log(['models', a.scene.children[0].geometry.attributes.position.count, b.scene.children[0].geometry.attributes.position.count, 'hdr', env.image.width, env.mapping === THREE.EquirectangularReflectionMapping, 'png', tex.image.width, tex.colorSpace].join(' '));
// three's Draco and Basis decoders load from next to their loaders (on the page, in a worker, in exports)
const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
const draco = new DRACOLoader().preload();
await draco.decoderPending;
const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
await new KTX2Loader().detectSupport(renderer).init();
console.log('decoders ready');
try { await load('nope.glb'); } catch (e) { console.log('error ' + e.message); }
renderer.setAnimationLoop(() => renderer.render(scene, camera));
`;

  it('loads glTF (binary, and with separate files), HDR and image textures through psdc/three, and finds the decoders', async () => {
    if (!browser) return;
    for (const worker of [false, true]) {
      await resetLog();
      await runSpec({ runtime: 'three', code: guardLoops(THREE_ASSETS).code, assets: assets(), render: { worker } });
      expect(await until(async () => !!(await said('error ')) || (await log()).errors.length > 0, 20_000), `worker: ${worker}`).toBe(true);
      expect((await log()).errors, `worker: ${worker}`).toEqual([]);
      expect(await said('models ')).toBe('models 3 3 hdr 2 true png 4 srgb');
      expect(await said('decoders ')).toBe('decoders ready');
      expect(await said('error ')).toMatch(/No file "nope\.glb"/);
      expect(await until(async () => ((await log()).stats.at(-1)?.perf as { worker?: boolean } | undefined)?.worker === worker)).toBe(true);
    }
  }, 60_000);

  it('feeds GLSL textures from the library (iChannel0), in a worker, with errors on the uniform line', async () => {
    if (!browser) return;
    await resetLog();
    const code = `uniform sampler2D iChannel0; // asset=red.png filter=nearest
void mainImage(out vec4 c, in vec2 p) {
  c = vec4(texture(iChannel0, p / iResolution.xy).rgb, 1.0);
}
`;
    await runSpec({ runtime: 'glsl', code, assets: assets() });
    const centre = async () => {
      const still = await page.evaluate(() => (window as unknown as { host: { capture(): Promise<{ image: string } | undefined> } }).host.capture());
      if (!still) return undefined;
      const png = await decodePng(Buffer.from(still.image.split(',')[1]!, 'base64'));
      const i = (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4;
      return [...png.rgba.slice(i, i + 4)];
    };
    expect(await until(async () => JSON.stringify(await centre()) === JSON.stringify([255, 0, 0, 255]), 10_000)).toBe(true);
    expect((await log()).errors).toEqual([]);
    await resetLog();
    await runSpec({ runtime: 'glsl', code: `// a comment\nuniform sampler2D u_tex; // asset=missing.png\nvoid main() { fragColor = texture(u_tex, vec2(0.5)); }\n`, assets: assets() });
    expect(await until(async () => (await log()).errors.length > 0)).toBe(true);
    expect((await log()).errors[0]).toMatchObject({ line: 2, kind: 'runtime' });
    expect((await log()).errors[0]!.message).toMatch(/^u_tex: No file "missing\.png"/);
  }, 30_000);
});

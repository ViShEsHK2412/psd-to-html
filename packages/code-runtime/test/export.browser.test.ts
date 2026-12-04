/**
 * Exported code layers run in a real browser, opened straight from disk (file://), with every
 * library inlined (Phase 7). Skips when no Chrome/Chromium is available.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser } from 'playwright-core';
import { launchBrowser } from '@psdc/fidelity';
import { exportProject } from '@psdc/emit-web';
import { appendChild, createDocument, nodeDefaults, type CodeNode, type CodeRuntime } from '@psdc/model';
import { exportSketchPage, LIBRARIES, resolveSpecifier, TEMPLATES, vendorFile, type LibraryReader } from '../src/index.ts';
import { vendorAsset } from '../src/vendor.node.ts';

const require = createRequire(import.meta.url);
// three's exports map hides package.json: walk up from the main entry.
const pkgRoot = (name: string) => {
  let d = dirname(require.resolve(name));
  while (!d.endsWith(join('node_modules', name))) d = dirname(d);
  return d;
};
const threeDir = pkgRoot('three');
const p5Dir = pkgRoot('p5');

/** Reads vendored libraries from node_modules (the lab reads the same files over HTTP). */
const vendorDir = join(tmpdir(), 'psdc-vendor-cache');
const read: LibraryReader = async (path) => {
  if (path.startsWith('vendor/')) return readFileSync(await vendorAsset(path.slice('vendor/'.length), vendorDir), 'utf8');
  if (path === 'q5/q5.js') return readFileSync(join(pkgRoot('q5'), 'q5.js'), 'utf8');
  const file = path.startsWith('three-addons/')
    ? join(threeDir, 'examples/jsm', path.slice('three-addons/'.length))
    : path.startsWith('three/')
      ? join(threeDir, 'build', path.slice('three/'.length))
      : path.startsWith('p5/')
        ? join(p5Dir, 'lib', path.slice('p5/'.length))
        : undefined;
  try {
    return file ? readFileSync(file, 'utf8') : undefined;
  } catch {
    return undefined;
  }
};

const ORBIT = `import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4;
new OrbitControls(camera, renderer.domElement);
const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 128, 16), new THREE.MeshNormalMaterial());
scene.add(mesh);
renderer.setAnimationLoop((t) => { mesh.rotation.y = t / 1000; renderer.render(scene, camera); window.__frames = (window.__frames || 0) + 1; });
`;

function codeNode(id: string, runtime: CodeRuntime, code: string, props: Record<string, unknown>, x: number): CodeNode {
  return { ...nodeDefaults(), id, name: `${runtime} sketch`, parent: null, x, y: 0, width: 160, height: 120, type: 'code', runtime, entry: `${id}.js`, code, props };
}

describe('sketch export', () => {
  it('resolves three, addons and relative imports to vendored paths', () => {
    expect(resolveSpecifier('three')).toBe('three/three.module.js');
    expect(resolveSpecifier('three/addons/controls/OrbitControls.js')).toBe('three-addons/controls/OrbitControls.js');
    expect(resolveSpecifier('./three.core.js', 'three/three.module.js')).toBe('three/three.core.js');
    expect(resolveSpecifier('../utils/X.js', 'three-addons/controls/OrbitControls.js')).toBe('three-addons/utils/X.js');
    expect(resolveSpecifier('https://cdn.example/x.js')).toBeUndefined();
  });

  it('inlines the whole module graph (no import left pointing at a file)', async () => {
    const out = await exportSketchPage({ name: 'Orbit', runtime: 'three', code: ORBIT, props: {} }, read);
    expect(out.modules).toContain('three/three.module.js');
    expect(out.modules).toContain('three/three.core.js');
    expect(out.modules).toContain('three-addons/controls/OrbitControls.js');
    expect(out.external).toEqual([]);
    expect(out.html).not.toMatch(/<\/script>[^]*<\/script>[^]*<\/script>[^]*<\/script>[^]*<\/script>/); // the sketch JSON can't close its element
  });

  it('inlines the three.js WebGPU build and TSL, and the p5 WebGPU add-on (Phase 9.3)', async () => {
    const gpu = await exportSketchPage({ name: 'GPU', runtime: 'webgpu', code: TEMPLATES.webgpu.code, props: {} }, read);
    expect(gpu.modules).toEqual(expect.arrayContaining(['three/three.webgpu.js', 'three/three.tsl.js', 'three/three.core.js']));
    expect(gpu.external).toEqual([]);
    const p5gpu = await exportSketchPage({ name: 'p5 GPU', runtime: 'p5', code: 'async function setup() { await createCanvas(100, 100, WEBGPU); }', props: {} }, read);
    expect(p5gpu.modules).toEqual(['p5/p5.min.js', 'p5/p5.webgpu.min.js']);
    const p5plain = await exportSketchPage({ name: 'p5', runtime: 'p5', code: 'function setup() { createCanvas(100, 100); }', props: {} }, read);
    expect(p5plain.modules).toEqual(['p5/p5.min.js']);
  });
});

let browser: Browser | undefined;
let dir: string;

beforeAll(async () => {
  try {
    browser = await launchBrowser();
  } catch {
    browser = undefined;
  }
  dir = mkdtempSync(join(tmpdir(), 'psdc-export-'));
}, 60_000);

afterAll(async () => {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('exported sketches in Chrome (file://)', () => {
  it('every runtime and a three.js addon import start without errors, offline', async () => {
    if (!browser) return;
    const doc = createDocument({ name: 'Export', width: 1000, height: 140 });
    const sketches: CodeNode[] = [
      codeNode('three', 'three', TEMPLATES.three.code, TEMPLATES.three.props, 0),
      codeNode('orbit', 'three', ORBIT, {}, 170),
      codeNode('p5', 'p5', TEMPLATES.p5.code, TEMPLATES.p5.props, 340),
      codeNode('glsl', 'glsl', TEMPLATES.glsl.code, TEMPLATES.glsl.props, 510),
      codeNode('canvas', 'canvas', TEMPLATES.canvas.code, TEMPLATES.canvas.props, 680),
      codeNode('pixi', 'pixi', TEMPLATES.pixi.code, TEMPLATES.pixi.props, 850),
      codeNode('q5', 'q5', TEMPLATES.q5.code, TEMPLATES.q5.props, 0),
      codeNode('matter', 'matter', TEMPLATES.matter.code, TEMPLATES.matter.props, 170),
      // Phase 6: React Three Fiber (JSX, the shared React bundle) and a TypeScript sketch in two files
      { ...codeNode('r3f', 'r3f', TEMPLATES.r3f.code, TEMPLATES.r3f.props, 340), language: 'jsx' },
      {
        ...codeNode('multi', 'canvas', "import { draw } from './draw';\nconst c = document.createElement('canvas');\ndocument.body.append(c);\nrequestAnimationFrame(function f(t: number) { draw(c, t); requestAnimationFrame(f); });", {}, 510),
        language: 'ts',
        files: { 'draw.ts': "export function draw(c: HTMLCanvasElement, t: number): void { const g = c.getContext('2d')!; g.fillStyle = 'red'; g.fillRect(0, 0, (t / 10) % 100, 10); }" },
      },
      // Phase 9.2: three.js + an addon in a background thread (the GLSL layer above already is, by default)
      { ...codeNode('orbitw', 'three', ORBIT, {}, 680), quality: { worker: true } },
      // Phase 9.3: three.js WebGPU + TSL (three/webgpu, three/tsl inlined), and p5 in WEBGPU mode (its add-on inlined)
      codeNode('webgpu', 'webgpu', TEMPLATES.webgpu.code, TEMPLATES.webgpu.props, 850),
      codeNode('p5webgpu', 'p5webgpu', TEMPLATES.p5webgpu.code, TEMPLATES.p5webgpu.props, 0),
    ];
    for (const n of sketches) appendChild(doc, doc.root, n);
    const codePages: Record<string, string> = {};
    for (const n of sketches) codePages[n.id] = (await exportSketchPage(n, read)).html;
    const { files } = exportProject(doc, { codePages, reference: false });
    for (const [path, data] of files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), data);
    }
    const index = files.get('index.html') as string;
    for (const n of sketches) expect(index).toContain(`src="code/${n.id}.html"`);

    const page = await browser.newPage();
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    // Sketch pages report to their parent (the poster) with postMessage: collect it.
    await page.addInitScript(() => {
      const w = window as unknown as { __msgs: { type: string; error?: { message: string } }[] };
      w.__msgs = [];
      addEventListener('message', (e) => e.data && e.data.__psdc && w.__msgs.push(e.data));
    });
    await page.goto(pathToFileURL(join(dir, 'index.html')).href);
    await page.waitForTimeout(3000);
    const msgs = await page.evaluate(() => (window as unknown as { __msgs: { type: string; error?: { message: string } }[] }).__msgs);
    expect(msgs.filter((m) => m.type === 'error').map((m) => m.error?.message)).toEqual([]);
    expect(msgs.filter((m) => m.type === 'started').length).toBe(sketches.length);
    // Each sketch frame drew into a canvas.
    const frames = page.frames().filter((f) => f.url().includes('/code/'));
    expect(frames.length).toBe(sketches.length);
    for (const f of frames) expect(await f.evaluate(() => document.querySelectorAll('canvas').length), f.url()).toBeGreaterThan(0);
    const orbit = frames.find((f) => f.url().endsWith('/code/orbit.html'))!;
    expect(await orbit.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0)).toBeGreaterThan(10);
    // background-thread layers: the page holds only the placeholder canvas, and nothing ran on it
    for (const id of ['glsl', 'orbitw']) {
      const f = frames.find((x) => x.url().endsWith(`/code/${id}.html`))!;
      expect(await f.evaluate(() => ({ canvases: document.querySelectorAll('canvas').length, frames: (window as unknown as { __frames?: number }).__frames ?? 0 }))).toEqual({ canvases: 1, frames: 0 });
    }
    // Offline: nothing but the exported files was requested.
    expect(requests.filter((u) => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:') && !u.includes('fonts.googleapis'))).toEqual([]);
    await page.close();
  }, 60_000);
});

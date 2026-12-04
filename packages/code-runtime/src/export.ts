/**
 * Standalone sketch pages for exported projects (Phase 7, PLAN.md §12–13).
 *
 * Each code layer exports as `code/<layer>.html`, embedded by the poster in a sandboxed iframe (its
 * own globals, like in the editor). The page carries everything it needs inline — the runtime, the
 * sketch and its libraries — so the export works offline and when opened straight from disk
 * (`file://`), where browsers refuse to load module scripts from files:
 *
 * - module sketches (three.js, canvas, html): every imported module (three's core, addons and their
 *   relative imports) becomes a `data:` URL in an import map, under a private bare specifier;
 * - p5: the classic build as a `data:` script;
 * - GLSL: no libraries.
 *
 * Imports the exporter can't resolve (e.g. full https:// URLs) are left alone and need the network.
 */
import type { CodeNode } from '@psdc/model';
import { runtimeBootstrap } from './bootstrap.ts';
import { compileSketch, FILE_PREFIX } from './compile.ts';
import { isClassicRuntime, usesP5WebGPU, type RunMessage, type SketchRuntime } from './protocol.ts';
import { LIBRARIES, vendorFile } from './libraries.ts';

/**
 * Reads a library file: `three/three.module.js`, `three-addons/controls/OrbitControls.js`, `p5/p5.min.js`,
 * `q5/q5.js`, or a vendored bundle `vendor/<file>` (see libraries.ts).
 */
export type LibraryReader = (path: string) => Promise<string | undefined>;

export interface SketchExport {
  html: string;
  /** library files inlined (paths as given to the reader) */
  modules: string[];
  /** imports left as they are (not vendored, need the network) */
  external: string[];
}

const KEY = '@psdc-lib/';
// static `import … from '…'`, `import '…'`, `export … from '…'`, dynamic `import('…')`
const IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s*)?from\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g;

/** Library path for an import specifier, or undefined when it isn't vendored. */
export function resolveSpecifier(spec: string, from?: string): string | undefined {
  if (spec === 'three') return 'three/three.module.js';
  if (spec === 'three/webgpu') return 'three/three.webgpu.js';
  if (spec === 'three/tsl') return 'three/three.tsl.js';
  if (spec.startsWith('three/addons/')) return `three-addons/${spec.slice('three/addons/'.length)}`;
  if (spec.startsWith('three/examples/jsm/')) return `three-addons/${spec.slice('three/examples/jsm/'.length)}`;
  if (LIBRARIES.some((l) => l.specifier === spec)) return `vendor/${vendorFile(spec)}`;
  if (from && (spec.startsWith('./') || spec.startsWith('../'))) {
    const parts = from.split('/').slice(0, -1);
    for (const seg of spec.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }
  return undefined;
}

/** Collects the module graph reachable from `code` and returns an import map of data: URLs. */
async function inlineModules(code: string, read: LibraryReader): Promise<{ code: string; importMap: Record<string, string>; modules: string[]; external: string[] }> {
  const sources = new Map<string, string>();
  const external = new Set<string>();
  const queue: string[] = [];
  const scan = (src: string, from?: string) => {
    for (const m of src.matchAll(IMPORT_RE)) {
      const path = resolveSpecifier(m[3]!, from);
      if (!path) {
        if (!from) external.add(m[3]!);
        continue;
      }
      if (!sources.has(path) && !queue.includes(path)) queue.push(path);
    }
  };
  scan(code);
  while (queue.length) {
    const path = queue.shift()!;
    const src = await read(path);
    if (src === undefined) throw new Error(`Library file not found for export: ${path}`);
    sources.set(path, src);
    scan(src, path);
  }
  const rewrite = (src: string, from?: string) =>
    src.replace(IMPORT_RE, (all, head: string, q: string, spec: string) => {
      const path = resolveSpecifier(spec, from);
      return path && sources.has(path) ? `${head}${q}${KEY}${path}${q}` : all;
    });
  const importMap: Record<string, string> = {};
  for (const [path, src] of sources) importMap[`${KEY}${path}`] = `data:text/javascript;base64,${base64(rewrite(src, path))}`;
  return { code: rewrite(code), importMap, modules: [...sources.keys()], external: [...external] };
}

/** Builds the standalone page for one code layer. */
/**
 * A standalone page for one code layer. `poster` (an image URL, e.g. the layer's still frame as a
 * data URL) shows until the sketch has drawn its first frame.
 */
export async function exportSketchPage(
  node: Pick<CodeNode, 'name' | 'runtime' | 'code' | 'props' | 'pixelRatio' | 'clock' | 'language' | 'files' | 'quality'>,
  read: LibraryReader,
  opts: { poster?: string } = {},
): Promise<SketchExport> {
  const runtime = (node.runtime === 'r3f' ? 'three' : node.runtime) as SketchRuntime;
  const msg: RunMessage = {
    type: 'run',
    runtime,
    code: node.code,
    props: node.props ?? {},
    pixelRatio: node.pixelRatio ?? 2,
    libs: { three: '', threeAddons: '', p5: '' },
    standalone: true,
    clock: node.clock,
    render: node.quality,
  };
  // TS / JSX → JavaScript; extra files only for module sketches (p5 and q5 load one classic script)
  const classic = isClassicRuntime(runtime);
  const compiled = runtime === 'glsl' ? { code: node.code, files: {} } : compileSketch({ code: node.code, language: node.language, files: classic ? undefined : node.files });
  msg.code = compiled.code;
  let modules: string[] = [];
  let external: string[] = [];
  if (classic) {
    const lib = async (path: string) => {
      const src = await read(path);
      if (src === undefined) throw new Error(`Library file not found for export: ${path}`);
      modules.push(path);
      return `data:text/javascript;base64,${base64(src)}`;
    };
    if (runtime === 'q5') msg.libs.q5 = await lib('q5/q5.js');
    else msg.libs.p5 = await lib('p5/p5.min.js');
    // p5 in WEBGPU mode also needs its WebGPU add-on (Phase 9.3)
    if (usesP5WebGPU(runtime, node.code)) msg.libs.p5webgpu = await lib('p5/p5.webgpu.min.js');
  } else if (runtime !== 'glsl') {
    const inlined = await inlineModules(compiled.code, read);
    msg.code = inlined.code;
    msg.importMap = inlined.importMap;
    modules = inlined.modules;
    external = inlined.external;
    const files: Record<string, string> = {};
    for (const [spec, src] of Object.entries(compiled.files)) {
      const one = await inlineModules(src, read);
      Object.assign(msg.importMap, one.importMap);
      modules.push(...one.modules.filter((m) => !modules.includes(m)));
      external.push(...one.external);
      files[spec] = `data:text/javascript;base64,${base64(one.code)}`;
    }
    if (Object.keys(files).length) msg.files = files;
    external = [...new Set(external.filter((e) => !e.startsWith(FILE_PREFIX)))];
  }
  // JSON inside <script>: "<" escaped so the code can never close the element.
  const json = JSON.stringify(msg).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(node.name)}</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  body > canvas, body > main > canvas { display: block; }
  canvas { touch-action: none; }
  #psdc-poster { position: fixed; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
</style>
<script>(${runtimeBootstrap.toString()})();</script>
<script type="application/json" id="psdc-sketch">${json}</script>
<script>
  addEventListener('DOMContentLoaded', function () {
    window.__psdcRun(JSON.parse(document.getElementById('psdc-sketch').textContent));
  });
</script>
</head>
<body>${opts.poster ? `<img id="psdc-poster" alt="" src="${opts.poster.replace(/"/g, '&quot;')}">` : ''}</body>
</html>
`;
  return { html, modules, external };
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** UTF-8 → base64 in browsers and Node. */
function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * PhotoCraft as a headless rasterizer (PLAN.md §5.2, tier T1).
 *
 * PhotoCraft (https://github.com/storytold/photocraft, MIT OR Apache-2.0) reimplements Photoshop's
 * compositing, including the layer effects CSS can't draw (bevel & emboss, satin, contoured and
 * gradient glows, pattern overlays). Its command-line tool ships in the Linux build, so on Windows it
 * runs inside WSL; elsewhere it runs directly. `npm run photocraft:install` sets it up.
 *
 * Used from Node only (the converter CLI, the fidelity harness, the lab's local server).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const isWindows = process.platform === 'win32';
/** Where install-photocraft puts the CLI inside WSL (Windows) or on this machine. */
const WSL_HOME_CLI = '$HOME/.psdc/squashfs-root/usr/bin/photocraft-cli';
const WSL_LIBS = '$HOME/.psdc/squashfs-root/usr/lib';
const NATIVE_CLI = process.env.PHOTOCRAFT_CLI;

/** A Windows path as WSL sees it: C:\a\b → /mnt/c/a/b. */
export function toWslPath(p: string): string {
  const abs = resolve(p);
  const m = /^([a-zA-Z]):\\(.*)$/.exec(abs);
  return m ? `/mnt/${m[1]!.toLowerCase()}/${m[2]!.replace(/\\/g, '/')}` : abs.replace(/\\/g, '/');
}

let available: boolean | undefined;

/** Whether the PhotoCraft CLI can run here (checked once). */
export function photocraftAvailable(): boolean {
  if (available !== undefined) return available;
  try {
    const r = isWindows && !NATIVE_CLI
      ? spawnSync('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-lc', `test -x ${WSL_HOME_CLI} && echo ok`], { encoding: 'utf8', timeout: 30_000 })
      : spawnSync(NATIVE_CLI ?? 'photocraft-cli', ['--version'], { encoding: 'utf8', timeout: 30_000 });
    available = r.status === 0 && /ok|photocraft/i.test(r.stdout);
  } catch {
    available = false;
  }
  return available;
}

interface Reply {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** Runs one `photocraft-cli serve` session over stdio with the given requests. */
function serve(requests: { method: string; params?: unknown }[], readRoot: string, writeRoot: string, timeoutMs = 120_000): Promise<Reply[]> {
  const lines = requests.map((r, i) => JSON.stringify({ id: i + 1, ...r })).join('\n') + '\n';
  const [cmd, args] = isWindows && !NATIVE_CLI
    ? [
        'wsl.exe',
        ['-d', 'Ubuntu', '--', 'bash', '-lc', `LD_LIBRARY_PATH=${WSL_LIBS} ${WSL_HOME_CLI} serve --automation-read-root '${toWslPath(readRoot)}' --automation-write-root '${toWslPath(writeRoot)}'`],
      ]
    : [NATIVE_CLI ?? 'photocraft-cli', ['serve', '--automation-read-root', readRoot, '--automation-write-root', writeRoot]];
  return new Promise((done, fail) => {
    const child = spawn(cmd as string, args as string[], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const replies: Reply[] = [];
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`PhotoCraft timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString();
      let nl: number;
      while ((nl = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, nl).trim();
        out = out.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        try {
          replies.push(JSON.parse(line) as Reply);
        } catch {
          /* not a reply */
        }
        if (replies.length === requests.length) child.stdin.end();
      }
    });
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', (e) => {
      clearTimeout(timer);
      fail(e);
    });
    child.on('close', () => {
      clearTimeout(timer);
      if (replies.length < requests.length) fail(new Error(`PhotoCraft ended early: ${err.slice(-400) || 'no output'}`));
      else done(replies);
    });
    child.stdin.write(lines);
  });
}

export interface LayerRender {
  /** export key: group indices then the layer index, top to bottom per level (see layerKey) */
  key: string;
  /** full-canvas RGBA PNG */
  png: Uint8Array;
}

/**
 * Renders every layer of a PSD on its own (content, effects, mask, opacity and fill opacity; not
 * its blend mode), as PhotoCraft's Export Layers to Files does.
 */
export async function renderLayers(psdPath: string): Promise<LayerRender[]> {
  const out = mkdtempSync(join(tmpdir(), 'psdc-photocraft-'));
  try {
    const replies = await serve(
      [
        { method: 'doc.open', params: { path: toPathFor(psdPath) } },
        { method: 'doc.exportLayers', params: { dir: 'layers', format: 'png', prefix: 'L', visibleOnly: false } },
      ],
      dirname(resolve(psdPath)),
      out,
    );
    const bad = replies.find((r) => !r.ok);
    if (bad) throw new Error(`PhotoCraft: ${bad.error}`);
    const dir = join(out, 'layers');
    const renders: LayerRender[] = [];
    for (const f of readdirSync(dir)) {
      const key = /^L_((?:\d+s_)*\d+)_/.exec(f)?.[1];
      if (!key || !statSync(join(dir, f)).isFile()) continue;
      // "0001s_0000" → "1/0": group indices, then the layer index
      renders.push({ key: key.split('s_').map((n) => String(Number(n))).join('/'), png: new Uint8Array(readFileSync(join(dir, f))) });
    }
    return renders;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** Converts a Lab (or any other mode) PSD to an RGB PSD that ag-psd can read. */
export async function convertToRgbPsd(psdPath: string): Promise<Uint8Array> {
  const out = mkdtempSync(join(tmpdir(), 'psdc-photocraft-'));
  try {
    const replies = await serve(
      [
        { method: 'doc.open', params: { path: toPathFor(psdPath) } },
        { method: 'engine.execute', params: { command: 'image.mode.rgb' } },
        { method: 'doc.save', params: { path: 'converted.psd', maximizeCompatibility: true } },
      ],
      dirname(resolve(psdPath)),
      out,
    );
    const bad = replies.find((r) => !r.ok);
    if (bad) throw new Error(`PhotoCraft: ${bad.error}`);
    return new Uint8Array(readFileSync(join(out, 'converted.psd')));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function toPathFor(p: string): string {
  return isWindows && !NATIVE_CLI ? toWslPath(p) : resolve(p);
}

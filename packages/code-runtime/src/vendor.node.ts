/**
 * Node side: bundles a library from node_modules into one ES module, cached on disk.
 * Used by the lab's dev/preview server and by tests. Not for browsers.
 *
 * Any package format works (ESM, CommonJS, UMD); `three` stays an external import so bundles
 * that use it (postprocessing) share the sketch's three.js instance.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'rolldown';
import { LIBRARIES, vendorFile, type LibraryInfo } from './libraries.ts';

const pending = new Map<string, Promise<string>>();

/** Path of the bundled library (built on first use). `from`: a directory whose node_modules has the package. */
export function vendorLibrary(specifier: string, cacheDir: string, from: string = process.cwd()): Promise<string> {
  const lib = LIBRARIES.find((l) => l.specifier === specifier);
  if (!lib) return Promise.reject(new Error(`Unknown library: ${specifier}`));
  const out = join(cacheDir, vendorFile(specifier));
  const key = out;
  if (!pending.has(key)) pending.set(key, bundle(lib, out, from).finally(() => pending.delete(key)));
  return pending.get(key)!;
}

async function bundle(lib: LibraryInfo, out: string, from: string): Promise<string> {
  const require = createRequire(join(from, 'noop.js'));
  const root = packageRoot(require, lib.pkg);
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string;
  const stamp = `${out}.version`;
  if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, 'utf8') === version && statSync(out).size > 0) return out;
  mkdirSync(dirname(out), { recursive: true });
  // Let the bundler resolve the package (browser + import conditions → its ES module build).
  const input = lib.entry ? join(root, lib.entry).split('\\').join('/') : lib.pkg;
  await build({
    input: { entry: '\0psdc-entry' },
    cwd: from,
    platform: 'browser',
    external: [/^three($|\/)/],
    plugins: [
      {
        name: 'psdc-entry',
        resolveId: (id: string) => (id === '\0psdc-entry' ? id : null),
        // Re-export everything, plus a default export for CommonJS/UMD packages.
        load: (id: string) => (id === '\0psdc-entry' ? `import * as m from ${JSON.stringify(input)};\nexport * from ${JSON.stringify(input)};\nexport default (m.default ?? m);\n` : null),
      },
    ],
    output: { file: out, format: 'esm', minify: true, codeSplitting: false },
    logLevel: 'silent',
    transform: { define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' } },
  } as never);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(stamp, version);
  return out;
}

function packageRoot(require: NodeJS.Require, pkg: string): string {
  try {
    return dirname(require.resolve(`${pkg}/package.json`));
  } catch {
    // packages whose exports map hides package.json: walk up from the main entry
    let d = dirname(require.resolve(pkg));
    while (!existsSync(join(d, 'package.json')) || JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).name !== pkg) d = dirname(d);
    return d;
  }
}

/** Builds every library (e.g. ahead of a session, or in CI). */
export async function vendorAll(cacheDir: string, from?: string): Promise<{ specifier: string; file?: string; error?: string }[]> {
  const out: { specifier: string; file?: string; error?: string }[] = [];
  for (const l of LIBRARIES) {
    try {
      out.push({ specifier: l.specifier, file: await vendorLibrary(l.specifier, cacheDir, from) });
    } catch (e) {
      out.push({ specifier: l.specifier, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

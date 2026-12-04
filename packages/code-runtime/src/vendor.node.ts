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
import { groupFile, LIBRARIES, vendorFile, type LibraryInfo } from './libraries.ts';

const pending = new Map<string, Promise<string>>();

/** Path of the bundled library (built on first use). `from`: a directory whose node_modules has the package. */
export function vendorLibrary(specifier: string, cacheDir: string, from: string = process.cwd()): Promise<string> {
  const lib = LIBRARIES.find((l) => l.specifier === specifier);
  if (!lib) return Promise.reject(new Error(`Unknown library: ${specifier}`));
  const out = join(cacheDir, vendorFile(specifier));
  const key = out;
  if (!pending.has(key)) pending.set(key, (lib.group ? groupMember(lib, out, cacheDir, from) : bundle(lib, out, from)).finally(() => pending.delete(key)));
  return pending.get(key)!;
}

/** A vendor file by name: a library's bundle, or a group's shared bundle (`react-stack.js`). */
export function vendorAsset(file: string, cacheDir: string, from: string = process.cwd()): Promise<string> {
  const lib = LIBRARIES.find((l) => vendorFile(l.specifier) === file);
  if (lib) return vendorLibrary(lib.specifier, cacheDir, from);
  const group = [...new Set(LIBRARIES.map((l) => l.group).filter(Boolean))].find((g) => groupFile(g!) === file);
  if (group) return groupBundle(group, cacheDir, from);
  return Promise.reject(new Error(`Unknown vendor file: ${file}`));
}

/**
 * One bundle for a group (one React for React DOM and Fiber), exporting each member's namespace:
 * `export const __ns = { react: …, 'react-dom/client': … }`.
 */
function groupBundle(group: string, cacheDir: string, from: string): Promise<string> {
  const out = join(cacheDir, groupFile(group));
  if (!pending.has(out)) {
    const run = (async () => {
      const members = LIBRARIES.filter((l) => l.group === group);
      const require = createRequire(join(from, 'noop.js'));
      const version = members.map((m) => `${m.pkg}@${JSON.parse(readFileSync(join(packageRoot(require, m.pkg), 'package.json'), 'utf8')).version}`).join(' ');
      const stamp = `${out}.version`;
      if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, 'utf8') === version && statSync(out).size > 0) return out;
      mkdirSync(dirname(out), { recursive: true });
      const entry =
        members.map((m, i) => `import * as m${i} from ${JSON.stringify(m.specifier)};`).join('\n') +
        `\nexport const __ns = { ${members.map((m, i) => `${JSON.stringify(m.specifier)}: m${i}`).join(', ')} };\n`;
      await build({
        input: { entry: '\0psdc-group' },
        cwd: from,
        platform: 'browser',
        external: [/^three($|\/)/],
        plugins: [{ name: 'psdc-group', resolveId: (id: string) => (id === '\0psdc-group' ? id : null), load: (id: string) => (id === '\0psdc-group' ? entry : null) }],
        output: { file: out, format: 'esm', minify: true, codeSplitting: false },
        logLevel: 'silent',
        transform: { define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' } },
      } as never);
      const { writeFileSync } = await import('node:fs');
      writeFileSync(stamp, version);
      return out;
    })().finally(() => pending.delete(out));
    pending.set(out, run);
  }
  return pending.get(out)!;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** A member of a group: re-exports its part of the shared bundle under its real export names. */
async function groupMember(lib: LibraryInfo, out: string, cacheDir: string, from: string): Promise<string> {
  await groupBundle(lib.group!, cacheDir, from);
  const require = createRequire(join(from, 'noop.js'));
  const { pathToFileURL } = await import('node:url');
  const mod = (await import(pathToFileURL(require.resolve(lib.specifier)).href)) as Record<string, unknown>;
  const names = Object.keys(mod).filter((k) => k !== 'default' && k !== '__esModule' && IDENT.test(k));
  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    out,
    `import { __ns } from './${groupFile(lib.group!)}';\nconst m = __ns[${JSON.stringify(lib.specifier)}];\nexport default (m.default ?? m);\nexport const { ${names.join(', ')} } = m;\n`,
  );
  return out;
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

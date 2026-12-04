/**
 * TypeScript / JSX sketches and multi-file sketches (Phase 6).
 *
 * - TS, JSX and TSX compile to JavaScript with Sucrase (fast, in the browser, and line-preserving,
 *   so runtime errors point at the right line). JSX uses React's automatic runtime
 *   (`react/jsx-runtime`, vendored), so JSX sketches don't import React for it.
 * - Extra files: relative imports (`./utils.js`, `./shaders/noise.ts`, without extension too) are
 *   rewritten to `@psdc-file/<path>` specifiers that the runtime maps to the files' modules.
 */
import { transform, type Transform } from 'sucrase';
import type { SketchLanguage } from '@psdc/model';

export type { SketchLanguage };

export interface CompiledSketch {
  /** the main module, compiled and linked */
  code: string;
  /** extra modules by specifier (`@psdc-file/utils.js` → code) */
  files: Record<string, string>;
}

const LANGUAGE_OF: Record<string, SketchLanguage> = { js: 'js', mjs: 'js', ts: 'ts', mts: 'ts', jsx: 'jsx', tsx: 'tsx' };

export const FILE_PREFIX = '@psdc-file/';

/** The language of a file by its extension (default JavaScript). */
export const languageOf = (path: string): SketchLanguage => LANGUAGE_OF[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'js';

/** Compiles one source to JavaScript (throws a SyntaxError with a line number on bad input). */
export function compileSource(code: string, language: SketchLanguage = 'js', fileName = 'sketch'): string {
  if (language === 'js') return code;
  const transforms: Transform[] = language === 'ts' ? ['typescript'] : language === 'jsx' ? ['jsx'] : ['typescript', 'jsx'];
  return transform(code, { transforms, jsxRuntime: 'automatic', production: true, filePath: fileName, keepUnusedImports: false, disableESTransforms: true }).code;
}

// static `import … from '…'`, `import '…'`, `export … from '…'`, dynamic `import('…')`
const IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s*)?from\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g;

function resolvePath(spec: string, from: string, known: Set<string>): string | undefined {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  const base = parts.join('/');
  for (const candidate of [base, `${base}.js`, `${base}.ts`, `${base}.tsx`, `${base}.jsx`, `${base}/index.js`, `${base}/index.ts`]) if (known.has(candidate)) return candidate;
  return undefined;
}

/**
 * Compiles a sketch and links its files. `main` is the entry's file name (relative imports in it
 * resolve against it); `files` maps more file names (e.g. "utils.js", "lib/noise.ts") to source.
 */
export function compileSketch(src: { code: string; language?: SketchLanguage; files?: Record<string, string>; main?: string }): CompiledSketch {
  const main = src.main ?? `main.${src.language === 'tsx' ? 'tsx' : src.language === 'ts' ? 'ts' : src.language === 'jsx' ? 'jsx' : 'js'}`;
  const names = new Set(Object.keys(src.files ?? {}));
  const link = (code: string, from: string) =>
    names.size
      ? code.replace(IMPORT_RE, (whole, head: string, q: string, spec: string) => {
          if (!spec.startsWith('./') && !spec.startsWith('../')) return whole;
          const hit = resolvePath(spec, from, names);
          return hit ? `${head}${q}${FILE_PREFIX}${hit}${q}` : whole;
        })
      : code;
  const files: Record<string, string> = {};
  for (const [name, code] of Object.entries(src.files ?? {})) files[`${FILE_PREFIX}${name}`] = link(compileSource(code, languageOf(name), name), name);
  return { code: link(compileSource(src.code, src.language ?? 'js', main), main), files };
}

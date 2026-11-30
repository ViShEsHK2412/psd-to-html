/**
 * Converts a PSD to a standalone HTML/CSS project.
 *
 *   npm run convert -- path/to/file.psd [outDir]
 *
 * Output defaults to out/<file-name>/. Prints the conversion report.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { importPsd } from '@psdc/import-psd';
import { exportProject, formatReport } from '@psdc/emit-web';

const [input, outArg] = process.argv.slice(2);
if (!input) {
  console.error('usage: npm run convert -- <file.psd> [outDir]');
  process.exit(1);
}

const file = resolve(input);
const name = basename(file).replace(/\.(psd|psb)$/i, '');
const outDir = resolve(outArg ?? join('out', name));

const started = performance.now();
const doc = importPsd(readFileSync(file), { fileName: basename(file) });
const { files, result } = exportProject(doc, { page: { title: name } });
for (const [path, content] of files) {
  const target = join(outDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

console.log(formatReport(result.report));
console.log(`\nwrote ${files.size} files to ${outDir} in ${Math.round(performance.now() - started)} ms`);

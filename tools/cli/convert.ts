/**
 * Converts a PSD to a standalone HTML/CSS project.
 *
 *   npm run convert -- path/to/file.psd [outDir]
 *
 * Output defaults to out/<file-name>/. Prints the conversion report.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { importPsd } from '@psdc/import-psd';
import { exportProject, formatReport } from '@psdc/emit-web';

const [input, outArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!input) {
  console.error('usage: npm run convert -- <file.psd> [outDir]');
  process.exit(1);
}

const file = resolve(input);
const name = basename(file).replace(/\.(psd|psb)$/i, '');
const outDir = resolve(outArg ?? join('out', name));

// Replace a previous export cleanly, but never wipe a folder we didn't create.
if (existsSync(outDir) && readdirSync(outDir).length) {
  const ours = existsSync(join(outDir, 'data', 'composition.json')) || existsSync(join(outDir, 'composition.json'));
  if (!ours && !process.argv.includes('--force')) {
    console.error(`${outDir} is not empty and does not look like a previous export. Use --force to overwrite.`);
    process.exit(1);
  }
  // Remove contents rather than the folder itself (it may be open in an editor or shell).
  for (const entry of readdirSync(outDir)) rmSync(join(outDir, entry), { recursive: true, force: true });
}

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

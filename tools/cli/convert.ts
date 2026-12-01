/**
 * Converts a PSD to a standalone HTML/CSS project.
 *
 *   npm run convert -- path/to/file.psd [outDir] [--no-raster]
 *
 * Output defaults to out/<file-name>/. Prints the conversion report. When PhotoCraft is installed
 * (npm run photocraft:install), layers whose effects CSS can't draw use its render, and PSDs the
 * reader can't open (Lab colour) are converted to RGB first; --no-raster turns that off.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { importPsd } from '@psdc/import-psd';
import { exportProject, formatReport } from '@psdc/emit-web';
import { applyEffectRenders, convertToRgbPsd, photocraftAvailable, renderLayers } from '@psdc/raster';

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
const raster = !process.argv.includes('--no-raster') && photocraftAvailable();
let doc;
try {
  doc = importPsd(readFileSync(file), { fileName: basename(file) });
} catch (err) {
  if (!raster) throw err;
  doc = importPsd(await convertToRgbPsd(file), { fileName: basename(file) });
}
if (raster) {
  const fx = applyEffectRenders(doc, await renderLayers(file));
  doc = fx.doc;
  if (fx.rasterized.length) console.log(`PhotoCraft rendered ${fx.rasterized.length} layer(s) whose effects CSS can't draw.`);
}
const { files, result } = exportProject(doc, { page: { title: name } });
for (const [path, content] of files) {
  const target = join(outDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

console.log(formatReport(result.report));
console.log(`\nwrote ${files.size} files to ${outDir} in ${Math.round(performance.now() - started)} ms`);

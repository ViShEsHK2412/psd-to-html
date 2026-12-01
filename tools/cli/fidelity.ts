/**
 * Measures how closely the generated HTML matches Photoshop's own render.
 *
 *   npm run fidelity -- <file.psd | folder> [--out out/fidelity] [--threshold 0.1] [--raster photocraft]
 *
 * --raster photocraft: layers whose effects CSS can't reproduce are rendered by PhotoCraft (T1),
 * and PSDs ag-psd can't read (Lab) are converted to RGB by it first.
 *
 * For each PSD with a composite: renders the HTML in headless Chrome, pixel-diffs it against the
 * composite, prints a similarity score and writes rendered/diff PNGs plus summary.json.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { importPsd } from '@psdc/import-psd';
import { launchBrowser, measureFidelity } from '@psdc/fidelity';
import { applyEffectRenders, convertToRgbPsd, photocraftAvailable, renderLayers } from '@psdc/raster';

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args.splice(i, 2)[1]! : fallback;
};
const outDir = resolve(flag('--out', 'out/fidelity'));
const threshold = Number(flag('--threshold', '0.1'));
const raster = flag('--raster', 'none');
const fontMetrics = args.includes('--font-metrics');
if (fontMetrics) args.splice(args.indexOf('--font-metrics'), 1);
if (raster === 'photocraft' && !photocraftAvailable()) {
  console.error('PhotoCraft is not installed: npm run photocraft:install');
  process.exit(1);
}
const input = args[0];
if (!input) {
  console.error('usage: npm run fidelity -- <file.psd | folder> [--out dir] [--threshold 0.1]');
  process.exit(1);
}

const files: string[] = [];
const walk = (p: string) => {
  if (statSync(p).isDirectory()) {
    for (const e of readdirSync(p)) if (e !== '.git') walk(join(p, e));
  } else if (/\.(psd|psb)$/i.test(p)) files.push(p);
};
walk(resolve(input));

const root = statSync(resolve(input)).isDirectory() ? resolve(input) : resolve(input, '..');
const browser = await launchBrowser();
const results: { file: string; similarity?: number; diffPixels?: number; error?: string }[] = [];

try {
  for (const file of files) {
    const rel = relative(root, file).replace(/\\/g, '/');
    try {
      let doc;
      try {
        doc = importPsd(readFileSync(file), { fileName: basename(file) });
      } catch (err) {
        if (raster !== 'photocraft') throw err;
        doc = importPsd(await convertToRgbPsd(file), { fileName: basename(file) }); // e.g. Lab documents
      }
      if (raster === 'photocraft') {
        const fx = applyEffectRenders(doc, await renderLayers(file));
        doc = fx.doc;
      }
      const r = await measureFidelity(browser, doc, { threshold, measureFonts: fontMetrics });
      if (!r) {
        results.push({ file: rel, error: 'no composite' });
        continue;
      }
      const base = join(outDir, rel.replace(/\.(psd|psb)$/i, ''));
      mkdirSync(join(base, '..'), { recursive: true });
      writeFileSync(`${base}.render.png`, r.rendered);
      writeFileSync(`${base}.diff.png`, r.diff);
      results.push({ file: rel, similarity: r.similarity, diffPixels: r.diffPixels });
      console.log(`${(r.similarity * 100).toFixed(2).padStart(6)}%  ${rel}`);
    } catch (err) {
      results.push({ file: rel, error: err instanceof Error ? err.message : String(err) });
      console.log(`  ERROR  ${rel}: ${err instanceof Error ? err.message : err}`);
    }
  }
} finally {
  await browser.close();
}

const scored = results.filter((r) => r.similarity !== undefined);
const mean = scored.reduce((s, r) => s + r.similarity!, 0) / (scored.length || 1);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'summary.json'), JSON.stringify({ threshold, mean, results }, null, 2));
console.log(`\n${scored.length} scored, ${results.length - scored.length} skipped · mean similarity ${(mean * 100).toFixed(2)}% · details in ${outDir}`);

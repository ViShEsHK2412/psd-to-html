/**
 * Stress & complexity run: builds each scenario at full size, writes it as a PSD, then times
 * read → normalize → emit → export and checks the output for correctness.
 *
 *   npm run stress                 # all scenarios except heavy ones
 *   npm run stress -- --heavy      # include the huge-canvas scenario
 *   npm run stress -- many-layers --size 5000
 *   npm run stress -- --save       # also write the generated PSDs to fixtures/stress/
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePsd, readPsdBytes } from '@psdc/import-psd';
import { emitDocument, exportProject } from '@psdc/emit-web';
import { writeFixture } from '../fixtures/build.ts';
import { checkOutput } from './checks.ts';
import { SCENARIOS } from './scenarios.ts';

const args = process.argv.slice(2);
const heavy = args.includes('--heavy');
const save = args.includes('--save');
const sizeIdx = args.indexOf('--size');
const sizeOverride = sizeIdx >= 0 ? Number(args[sizeIdx + 1]) : undefined;
const only = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--size');

const selected = SCENARIOS.filter((s) => (only.length ? only.includes(s.name) : heavy || !s.heavy));
if (!selected.length) {
  console.error(`unknown scenario. available: ${SCENARIOS.map((s) => s.name).join(', ')}`);
  process.exit(1);
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const rows: string[][] = [['scenario', 'size', 'layers', 'psd', 'read', 'normalize', 'emit', 'export', 'out', 'mem peak', 'result']];
let failed = 0;

for (const s of selected) {
  const size = sizeOverride ?? s.size;
  process.stdout.write(`▶ ${s.name} (${size}) — ${s.description}\n`);
  try {
    const psdBytes = writeFixture(s.build(size));
    if (save) {
      mkdirSync('fixtures/stress', { recursive: true });
      writeFileSync(join('fixtures/stress', `${s.name}-${size}.psd`), psdBytes);
    }
    global.gc?.();
    let heapPeak = (process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers);
    const sample = () => (heapPeak = Math.max(heapPeak, (process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers)));
    const t0 = performance.now();
    const psd = readPsdBytes(psdBytes);
    const t1 = performance.now();
    sample();
    const doc = normalizePsd(psd, { fileName: `${s.name}.psd` });
    const t2 = performance.now();
    sample();
    emitDocument(doc);
    const t3 = performance.now();
    sample();
    const project = exportProject(doc);
    const t4 = performance.now();
    sample();
    const outBytes = [...project.files.values()].reduce((n, f) => n + (typeof f === 'string' ? Buffer.byteLength(f) : f.length), 0);
    const problems = checkOutput(doc, project);
    if (problems.length) failed++;
    rows.push([
      s.name,
      String(size),
      String(Object.keys(doc.nodes).length - 1),
      mb(psdBytes.length),
      `${Math.round(t1 - t0)} ms`,
      `${Math.round(t2 - t1)} ms`,
      `${Math.round(t3 - t2)} ms`,
      `${Math.round(t4 - t3)} ms`,
      mb(outBytes),
      mb(heapPeak),
      problems.length ? `FAIL (${problems.length})` : 'ok',
    ]);
    for (const p of problems.slice(0, 10)) console.log(`   ✗ ${p}`);
    const c = project.result.report.counts;
    console.log(`   categories: native ${c.native} · svg ${c.svg} · raster ${c.raster} · approximated ${c.approximated} · unsupported ${c.unsupported}`);
  } catch (err) {
    failed++;
    rows.push([s.name, String(size), '-', '-', '-', '-', '-', '-', '-', '-', 'CRASH']);
    console.log(`   ✗ crashed: ${err instanceof Error ? err.stack : err}`);
  }
}

const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
console.log('\n' + rows.map((r, ri) => r.map((c, i) => (i < 1 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join('  ') + (ri === 0 ? `\n${widths.map((w) => '─'.repeat(w)).join('  ')}` : '')).join('\n'));
console.log(`\n${selected.length - failed}/${selected.length} scenarios passed`);
process.exitCode = failed ? 1 : 0;

/**
 * Runs every PSD under a directory through import + emit and summarizes the results.
 * Used to smoke-test the converter against real Photoshop files.
 *
 *   npm run batch -- fixtures/corpus
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { importPsd } from '@psdc/import-psd';
import { emitDocument, type ReportCategory } from '@psdc/emit-web';

const dir = process.argv[2] ?? 'fixtures';
const files: string[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) {
      if (e !== '.git' && e !== 'node_modules') walk(p);
    } else if (/\.(psd|psb)$/i.test(e)) files.push(p);
  }
};
walk(dir);

const totals: Record<ReportCategory, number> = { native: 0, svg: 0, raster: 0, approximated: 0, unsupported: 0 };
const reasons = new Map<string, number>();
const failures: { file: string; error: string }[] = [];
let ok = 0;
const started = performance.now();

for (const file of files) {
  try {
    const doc = importPsd(readFileSync(file), { fileName: file });
    const out = emitDocument(doc);
    for (const [k, v] of Object.entries(out.report.counts)) totals[k as ReportCategory] += v;
    for (const e of out.report.entries) for (const r of e.reasons) {
      const key = r.replace(/-on-\w+$/, '-on-*');
      reasons.set(key, (reasons.get(key) ?? 0) + 1);
    }
    ok++;
  } catch (err) {
    failures.push({ file: relative(dir, file), error: err instanceof Error ? err.message : String(err) });
  }
}

console.log(`${ok}/${files.length} files converted in ${Math.round(performance.now() - started)} ms`);
console.log('layers by category:', totals);
console.log('top approximation reasons:');
for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${String(n).padStart(5)}  ${r}`);
if (failures.length) {
  console.log(`\n${failures.length} failures:`);
  const byError = new Map<string, string[]>();
  for (const f of failures) byError.set(f.error, [...(byError.get(f.error) ?? []), f.file]);
  for (const [error, list] of byError) console.log(`  ${error}\n    ${list.slice(0, 5).join('\n    ')}${list.length > 5 ? `\n    …and ${list.length - 5} more` : ''}`);
  process.exitCode = 1;
}

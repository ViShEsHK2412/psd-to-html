/**
 * Prints the raw ag-psd layer tree of a PSD (no pixels) — for debugging the importer.
 *
 *   npm run inspect -- file.psd [--full]
 */
import { readFileSync } from 'node:fs';
import type { Layer } from 'ag-psd';
import { readPsdBytes } from '@psdc/import-psd';

const file = process.argv[2];
if (!file) {
  console.error('usage: npm run inspect -- <file.psd> [--full]');
  process.exit(1);
}
const full = process.argv.includes('--full');
const psd = readPsdBytes(readFileSync(file), { structureOnly: true });
console.log(`${psd.width}×${psd.height}, color mode ${psd.colorMode}, ${psd.bitsPerChannel}-bit`);

const KINDS = ['text', 'vectorFill', 'vectorMask', 'vectorOrigination', 'adjustment', 'placedLayer', 'effects', 'mask'] as const;

function show(layers: Layer[] | undefined, depth: number): void {
  for (const l of layers ?? []) {
    const kinds = KINDS.filter((k) => l[k] !== undefined);
    const pad = '  '.repeat(depth);
    console.log(`${pad}- "${l.name}" [${l.left},${l.top} → ${l.right},${l.bottom}] ${l.blendMode} opacity=${l.opacity}${l.hidden ? ' hidden' : ''} ${kinds.join(',')}`);
    if (full) {
      const { children, imageData, canvas, ...rest } = l;
      const json = JSON.stringify(rest, (k, v) => (k === 'imageData' || k === 'canvas' ? undefined : v), 2);
      console.log(json.replace(/^/gm, `${pad}    `));
    }
    show(l.children, depth + 1);
  }
}
show(psd.children, 0);

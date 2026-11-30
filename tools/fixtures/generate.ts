import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPoster, writeFixture } from './build.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'generated');
mkdirSync(outDir, { recursive: true });

const fixtures = { 'poster.psd': buildPoster() };
for (const [name, psd] of Object.entries(fixtures)) {
  const bytes = writeFixture(psd);
  writeFileSync(join(outDir, name), bytes);
  console.log(`wrote ${name} (${(bytes.length / 1024).toFixed(1)} KB)`);
}

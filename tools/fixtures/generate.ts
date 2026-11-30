import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPoster, buildPosterRevision, withLayerIds, writeFixture } from './build.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'generated');
mkdirSync(outDir, { recursive: true });

// sync/: the same poster before and after a round of Photoshop changes (same file name), for
// "Update from PSD" — open sync/poster.psd, edit, then update from sync/revised/poster.psd.
const fixtures = {
  'poster.psd': buildPoster(),
  'sync/poster.psd': withLayerIds(buildPoster()),
  'sync/revised/poster.psd': buildPosterRevision(),
};
for (const [name, psd] of Object.entries(fixtures)) {
  const bytes = writeFixture(psd);
  mkdirSync(dirname(join(outDir, name)), { recursive: true });
  writeFileSync(join(outDir, name), bytes);
  console.log(`wrote ${name} (${(bytes.length / 1024).toFixed(1)} KB)`);
}

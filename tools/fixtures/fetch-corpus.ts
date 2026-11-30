/**
 * Downloads the PhotoCraft corpus (MIT OR Apache-2.0): 258 Photoshop-authored PSDs, each storing
 * Photoshop's own rendering of itself — our ground truth for fidelity checks.
 * https://github.com/storytold/photocraft-corpus
 *
 *   npm run corpus --            # clone (or update) into fixtures/corpus
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/storytold/photocraft-corpus.git';
const target = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'corpus');

if (existsSync(join(target, '.git'))) {
  execFileSync('git', ['-C', target, 'pull', '--ff-only', '--depth', '1'], { stdio: 'inherit' });
} else {
  execFileSync('git', ['clone', '--depth', '1', REPO, target], { stdio: 'inherit' });
}
console.log(`corpus ready at ${target}`);

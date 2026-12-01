/**
 * Installs (or updates) the PhotoCraft command-line tool used as the T1 rasterizer.
 *
 *   npm run photocraft:install
 *
 * Downloads the latest PhotoCraft nightly AppImage for Linux x86-64 from the official GitHub
 * releases, verifies it against the release's SHA256SUMS.txt, and unpacks it to ~/.psdc in WSL on
 * Windows (or ~/.psdc on Linux). The Windows build of PhotoCraft has no command-line mode, so on
 * Windows the Linux tool runs inside WSL (Ubuntu). Files are kept under .tools/ (git-ignored).
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, '.tools', 'photocraft');
const log = (m: string) => console.log(`[photocraft] ${m}`);

const toWsl = (p: string) => p.replace(/^([A-Za-z]):\\/, (_m, d: string) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, '/');

async function main(): Promise<void> {
  mkdirSync(dir, { recursive: true });
  // The releases feed (no API rate limit) names the newest tag; asset URLs follow from it.
  const feed = await (await fetch('https://github.com/storytold/photocraft/releases.atom')).text();
  const tag = /<title>[^<]*?(v\d[^<\s]*)<\/title>/.exec(feed)?.[1];
  if (!tag) throw new Error('no PhotoCraft release found in the releases feed');
  const base = `https://github.com/storytold/photocraft/releases/download/${tag}`;
  const app = { name: `photocraft-${tag.slice(1)}-linux-x86_64.AppImage`, browser_download_url: `${base}/photocraft-${tag.slice(1)}-linux-x86_64.AppImage` };
  const sums = { browser_download_url: `${base}/SHA256SUMS.txt` };
  const release = { tag_name: tag };
  const stamp = join(dir, 'installed.txt');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === release.tag_name && !process.argv.includes('--force')) {
    log(`already at ${release.tag_name}`);
    return;
  }
  log(`downloading ${app.name}`);
  const bytes = Buffer.from(await (await fetch(app.browser_download_url)).arrayBuffer());
  const sumText = await (await fetch(sums.browser_download_url)).text();
  const expected = sumText.split('\n').find((l) => l.trim().endsWith(app.name))?.split(/\s+/)[0];
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (!expected || expected !== actual) throw new Error(`checksum mismatch for ${app.name}: expected ${expected}, got ${actual}`);
  log('checksum verified');
  const file = join(dir, 'photocraft.AppImage');
  writeFileSync(file, bytes);
  const script = `set -e; mkdir -p ~/.psdc && cd ~/.psdc && cp '${process.platform === 'win32' ? toWsl(file) : file}' pc.AppImage && chmod +x pc.AppImage && rm -rf squashfs-root && ./pc.AppImage --appimage-extract >/dev/null && test -x squashfs-root/usr/bin/photocraft-cli && LD_LIBRARY_PATH=squashfs-root/usr/lib squashfs-root/usr/bin/photocraft-cli --version`;
  const r = process.platform === 'win32' ? spawnSync('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-lc', script], { encoding: 'utf8' }) : spawnSync('bash', ['-lc', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`unpacking failed: ${r.stderr || r.stdout}`);
  writeFileSync(stamp, release.tag_name);
  log(`installed ${release.tag_name} (${r.stdout.trim()})`);
}

main().catch((err) => {
  console.error(`[photocraft] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});

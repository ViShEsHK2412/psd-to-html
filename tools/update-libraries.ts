/**
 * Keeps the creative-coding libraries current (run when the lab starts; at most once a day).
 *
 *   node --experimental-strip-types tools/update-libraries.ts [--force] [--major]
 *
 * - Checks npm for newer versions of every library a sketch can use (the devDependencies of
 *   @psdc/code-runtime: three, p5, q5, PixiJS, Babylon.js, …).
 * - Installs minor and patch updates automatically (exact versions, like everything in the repo).
 *   Major updates can change APIs, so they are only listed, unless --major is passed.
 * - After updating, runs every starter template in Chrome (the code-runtime browser tests); if one
 *   fails, the update is rolled back and reported.
 * - Never blocks starting the lab: offline or any failure just skips the check.
 *
 * State: node_modules/.cache/psdc/library-updates.json (last check, pending majors), read by the lab.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = '@psdc/code-runtime';
const stateFile = join(root, 'node_modules', '.cache', 'psdc', 'library-updates.json');
const args = new Set(process.argv.slice(2));
const DAY = 24 * 60 * 60 * 1000;

interface Outdated {
  current: string;
  wanted: string;
  latest: string;
}
export interface UpdateState {
  checked: string;
  updated: { pkg: string; from: string; to: string }[];
  majors: { pkg: string; current: string; latest: string }[];
  rolledBack: { pkg: string; from: string; to: string; reason: string }[];
}

const npm = (cmdArgs: string[], timeout = 300_000) =>
  spawnSync('npm', cmdArgs, { cwd: root, shell: true, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
const clean = (v: string) => v.replace(/^v/, '');
const major = (v: string) => Number(clean(v).split('.')[0]);
const log = (msg: string) => console.log(`[libraries] ${msg}`);

function readState(): UpdateState | undefined {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return undefined;
  }
}

function main(): void {
  const prev = readState();
  if (!args.has('--force') && prev && Date.now() - Date.parse(prev.checked) < DAY) {
    if (prev.majors.length) log(`${prev.majors.length} major update(s) available: ${prev.majors.map((m) => `${m.pkg} ${m.current} → ${m.latest}`).join(', ')} (npm run libs:update -- --major)`);
    return;
  }
  const pkgJson = JSON.parse(readFileSync(join(root, 'packages/code-runtime/package.json'), 'utf8'));
  const tracked = Object.keys(pkgJson.devDependencies ?? {}).filter((p) => !p.startsWith('@psdc/'));

  log('checking npm for newer versions…');
  const out = npm(['outdated', '--json', '-w', WORKSPACE], 60_000);
  if (out.error || (!out.stdout.trim() && out.status !== 0)) {
    log('skipped (offline or npm unavailable)');
    return;
  }
  let outdated: Record<string, Outdated> = {};
  try {
    outdated = JSON.parse(out.stdout || '{}');
  } catch {
    log('skipped (unexpected npm output)');
    return;
  }
  const state: UpdateState = { checked: new Date().toISOString(), updated: [], majors: [], rolledBack: [] };
  const install: { pkg: string; from: string; to: string }[] = [];
  for (const pkg of tracked) {
    const o = outdated[pkg];
    if (!o?.latest || !o.current || clean(o.current) === clean(o.latest)) continue;
    if (major(o.latest) !== major(o.current) && !args.has('--major')) state.majors.push({ pkg, current: o.current, latest: o.latest });
    else install.push({ pkg, from: o.current, to: o.latest });
  }

  if (install.length) {
    log(`updating ${install.map((u) => `${u.pkg} ${u.from} → ${u.to}`).join(', ')}`);
    const res = npm(['install', '-w', WORKSPACE, '-D', '--save-exact', ...install.map((u) => `${u.pkg}@${u.to}`)]);
    if (res.status !== 0) log(`install failed, keeping current versions:\n${res.stderr.slice(-800)}`);
    else if (!args.has('--no-test')) {
      log('running every starter template in Chrome…');
      const test = spawnSync('npx', ['vitest', 'run', 'packages/code-runtime/test/runtime.browser.test.ts', '-t', 'template runs'], { cwd: root, shell: true, encoding: 'utf8', timeout: 600_000 });
      if (test.status === 0) state.updated = install;
      else {
        const failed = [...test.stdout.matchAll(/× the (\w+) template/g)].map((m) => m[1]);
        log(`templates failed after the update (${failed.join(', ') || 'see test output'}): rolling back`);
        npm(['install', '-w', WORKSPACE, '-D', '--save-exact', ...install.map((u) => `${u.pkg}@${u.from}`)]);
        state.rolledBack = install.map((u) => ({ ...u, reason: `template tests failed: ${failed.join(', ') || 'unknown'}` }));
      }
    } else state.updated = install;
  } else log('all libraries are current');
  if (state.majors.length) log(`major update(s) available: ${state.majors.map((m) => `${m.pkg} ${m.current} → ${m.latest}`).join(', ')} (npm run libs:update -- --major)`);

  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

try {
  if (existsSync(join(root, 'node_modules'))) main();
} catch (err) {
  log(`skipped: ${err instanceof Error ? err.message : String(err)}`);
}

// PhotoCraft (the raster backend), when installed: a new nightly at most once a week.
try {
  const stamp = join(root, '.tools', 'photocraft', 'installed.txt');
  if (existsSync(stamp) && Date.now() - statSync(stamp).mtimeMs > 7 * DAY) {
    log('checking for a newer PhotoCraft…');
    spawnSync('node', ['--experimental-strip-types', '--no-warnings', 'tools/install-photocraft.ts'], { cwd: root, stdio: 'inherit', shell: true, timeout: 900_000 });
    utimesSync(stamp, new Date(), new Date());
  }
} catch (err) {
  log(`PhotoCraft update skipped: ${err instanceof Error ? err.message : String(err)}`);
}

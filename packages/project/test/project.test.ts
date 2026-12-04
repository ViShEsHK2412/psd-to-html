import { existsSync, mkdtempSync, rmSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encode } from 'fast-png';
import { appendChild, nodeDefaults, type ImageAsset, type ImageNode } from '@psdc/model';
import { blankDocument, decodePng, encodePng, libraryNameFor, libraryNameProblem, packDocument, unpackDocument, PRESETS } from '../src/index.ts';
import { ProjectStore, slugify } from '../src/store.node.ts';

function noise(w: number, h: number, seed = 1): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  let s = seed;
  for (let i = 0; i < px.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    px[i] = s >> 16;
  }
  return px;
}

describe('png', () => {
  it('round-trips straight alpha exactly (no premultiplication loss)', async () => {
    const px = noise(37, 23);
    px[3] = 1; // nearly transparent pixel with a colour: a canvas round trip would lose it
    px[0] = 200;
    const png = await encodePng(px, 37, 23);
    const back = await decodePng(png);
    expect(back.width).toBe(37);
    expect(back.height).toBe(23);
    expect(Buffer.from(back.rgba).equals(Buffer.from(px))).toBe(true);
  });

  it('reads PNGs written by other encoders (every filter type), and other colour types', async () => {
    const px = noise(64, 40, 7);
    for (let i = 0; i < 64 * 40 * 4; i += 4) px[i + 1] = px[i]!; // some structure so the encoder picks varied filters
    const rgba = await decodePng(encode({ width: 64, height: 40, data: new Uint8Array(px.buffer), channels: 4, depth: 8 }));
    expect(Buffer.from(rgba.rgba).equals(Buffer.from(px))).toBe(true);
    const gray = await decodePng(encode({ width: 2, height: 1, data: new Uint8Array([10, 250]), channels: 1, depth: 8 }));
    expect([...gray.rgba]).toEqual([10, 10, 10, 255, 250, 250, 250, 255]);
  });

  it('rejects non-PNG data', async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).rejects.toThrow('Not a PNG');
  });
});

function docWithImage() {
  const doc = blankDocument({ name: 'Test', width: 40, height: 30, background: 'white' });
  const asset: ImageAsset = { kind: 'image', path: 'assets/images/a.png', mime: 'image/png', width: 4, height: 3, rgba: noise(4, 3) };
  doc.assets['img-a'] = asset;
  const node: ImageNode = { ...nodeDefaults(), id: 'pic', name: 'Picture', parent: null, type: 'image', assetId: 'img-a', width: 4, height: 3 };
  appendChild(doc, doc.root, node);
  return { doc, asset };
}

describe('pack / unpack', () => {
  it('assigns each asset object a file once, and shares files with the baseline', () => {
    const { doc, asset } = docWithImage();
    doc.baseline = { ...doc, baseline: undefined };
    const files = new WeakMap<ImageAsset, string>();
    const first = packDocument(doc, files);
    expect(first.pending).toHaveLength(1);
    expect(first.file.assets['img-a']).toBe(first.file.baselineAssets!['img-a']);
    expect(JSON.stringify(first.file)).not.toContain('"rgba"');
    // saved already: nothing pending; a replaced asset gets a new file
    expect(packDocument(doc, files).pending).toHaveLength(0);
    const replaced = { ...doc, assets: { ...doc.assets, 'img-a': { ...asset } } };
    const third = packDocument(replaced, files);
    expect(third.pending).toHaveLength(1);
    expect(third.file.assets['img-a']).not.toBe(first.file.assets['img-a']);
  });

  it('unpacks to the same document, decoding each file once', () => {
    const { doc } = docWithImage();
    doc.baseline = { ...doc, baseline: undefined };
    const { file } = packDocument(doc, new WeakMap());
    const back = unpackDocument(JSON.stringify(file));
    expect(back.load).toHaveLength(1);
    expect(back.doc.nodes.pic).toEqual(doc.nodes.pic);
    expect(back.doc.assets['img-a']).toBe(back.doc.baseline!.assets['img-a']);
    expect(back.files.get(back.doc.assets['img-a'] as ImageAsset)).toBe(file.assets['img-a']);
  });

  it('keeps the baselines of placed PSDs, sharing files with the placed layers', () => {
    const { doc } = docWithImage();
    const placedBase = { ...doc, baseline: undefined };
    const host = { ...blankDocument({ name: 'Host', width: 10, height: 10, background: 'white' }), assets: { ...doc.assets }, placedBaselines: { 'p1-stage': placedBase } };
    const { file, pending } = packDocument(host, new WeakMap());
    expect(pending).toHaveLength(1); // one file for the layer and its baseline
    expect(file.placedAssets!['p1-stage']!['img-a']).toBe(file.assets['img-a']);
    expect(JSON.stringify(file.document)).not.toContain('placedBaselines');
    const back = unpackDocument(JSON.stringify(file));
    expect(back.load).toHaveLength(1);
    expect(back.doc.placedBaselines!['p1-stage']!.nodes.pic).toEqual(doc.nodes.pic);
    expect(back.doc.placedBaselines!['p1-stage']!.assets['img-a']).toBe(back.doc.assets['img-a']);
  });

  it('builds blank documents with a locked background layer (none when transparent)', () => {
    const white = blankDocument({ name: 'A', width: 100, height: 50, background: 'white' });
    expect(Object.keys(white.nodes)).toEqual(['stage', 'background']);
    expect(white.nodes.background!.locked).toBe(true);
    expect(Object.keys(blankDocument({ name: 'B', width: 1, height: 1, background: 'transparent' }).nodes)).toEqual(['stage']);
    expect(PRESETS.find((p) => p.id === 'a4')).toMatchObject({ width: 2480, height: 3508 });
  });
});

describe('store', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const store = () => new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-projects-'))));

  it('creates, lists, saves and reopens a project', async () => {
    const s = store();
    const a = s.create({ name: 'Charkha Poster!', kind: 'design', width: 40, height: 30 });
    const b = s.create({ name: 'Charkha Poster!', kind: 'sketch', width: 10, height: 10 });
    expect(a.id).toBe('charkha-poster');
    expect(b.id).toBe('charkha-poster-2');
    expect(s.readDocument(a.id)).toBeUndefined();

    const { doc, asset } = docWithImage();
    const { file, pending } = packDocument(doc, new WeakMap());
    // the document can't reference assets that aren't written
    expect(() => s.writeDocument(a.id, JSON.stringify(file))).toThrow('Missing assets');
    for (const p of pending) s.writeAsset(a.id, p.file, await encodePng(p.asset.rgba!, p.asset.width, p.asset.height));
    await new Promise((r) => setTimeout(r, 5));
    s.writeDocument(a.id, JSON.stringify(file));
    expect(s.list()[0]!.id).toBe(a.id); // most recently modified first

    const back = unpackDocument(s.readDocument(a.id)!);
    const png = await decodePng(s.readAsset(a.id, back.load[0]!.file));
    expect(Buffer.from(png.rgba).equals(Buffer.from(asset.rgba!))).toBe(true);
  });

  it('keeps snapshots, restores them, and only collects unreferenced assets', async () => {
    const s = store();
    const { id } = s.create({ name: 'Snap', kind: 'design', width: 40, height: 30 });
    const files = new WeakMap<ImageAsset, string>();
    const { doc } = docWithImage();
    const v1 = packDocument(doc, files);
    for (const p of v1.pending) s.writeAsset(id, p.file, await encodePng(p.asset.rgba!, p.asset.width, p.asset.height));
    s.writeDocument(id, JSON.stringify(v1.file));
    const snap = s.snapshot(id, 'Before recolour');
    expect(s.snapshots(id).map((x) => x.label)).toEqual(['Before recolour']);

    // v2 replaces the image; v1's file must survive because the snapshot uses it
    const v2doc = { ...doc, assets: { ...doc.assets, 'img-a': { ...(doc.assets['img-a'] as ImageAsset), rgba: noise(4, 3, 99) } } };
    const v2 = packDocument(v2doc, files);
    for (const p of v2.pending) s.writeAsset(id, p.file, await encodePng(p.asset.rgba!, p.asset.width, p.asset.height));
    s.writeDocument(id, JSON.stringify(v2.file));
    // make every file old enough to collect
    const ad = join(root, id, 'assets');
    for (const f of readdirSync(ad)) utimesSync(join(ad, f), new Date(0), new Date(0));
    expect(s.gc(id)).toBe(0);
    expect(unpackDocument(s.readSnapshot(id, snap.id)).doc.nodes.pic).toBeTruthy();

    s.deleteSnapshot(id, snap.id);
    expect(s.gc(id)).toBe(1);
    expect(readdirSync(ad)).toEqual([v2.file.assets['img-a']]);
  });

  it('refuses paths outside the project', () => {
    const s = store();
    const { id } = s.create({ name: 'Safe', kind: 'design', width: 1, height: 1 });
    expect(() => s.readAsset(id, '../project.json')).toThrow('Invalid asset name');
    expect(() => s.readDocument('../etc')).toThrow('Invalid project id');
    expect(() => s.readSnapshot(id, '..')).toThrow('Invalid snapshot id');
    expect(slugify('  Ünïcode — Name ')).toBe('unicode-name');
  });
});

describe('sketch files (Phase 8.3)', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const code = (id: string, name: string, runtime: string, src: string, entry = '') =>
    ({ ...nodeDefaults(), id, name, parent: 'stage', type: 'code', runtime, entry, code: src, props: {} }) as never;
  const docWith = (...nodes: ReturnType<typeof code>[]) => {
    const doc = blankDocument({ name: 'S', width: 10, height: 10, background: 'transparent' });
    for (const n of nodes) appendChild(doc, doc.root, n);
    return doc;
  };

  it('mirrors code layers to files with unique names, and removes files of deleted layers', async () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-sketch-'))));
    const { id } = s.create({ name: 'Sk', kind: 'sketch', width: 10, height: 10 });
    const save = (doc: ReturnType<typeof docWith>) => s.writeDocument(id, JSON.stringify(packDocument(doc, new WeakMap()).file));
    save(docWith(code('a', 'Waves', 'p5', 'draw a', 'waves.js'), code('b', 'Waves', 'p5', 'draw b', 'waves.js'), code('c', 'Glow', 'glsl', 'void main(){}', 'glow.frag')));
    const dir = join(root, id, 'sketches');
    expect(readdirSync(dir).sort()).toEqual(['.psdc-sketches.json', 'glow.frag', 'waves-b.js', 'waves.js']);
    expect(readFileSync(join(dir, 'waves-b.js'), 'utf8')).toBe('draw b');
    expect(s.sketches(id).map((x) => [x.file, x.nodeId])).toEqual([['waves.js', 'a'], ['waves-b.js', 'b'], ['glow.frag', 'c']]);
    save(docWith(code('a', 'Waves', 'p5', 'draw a2', 'waves.js')));
    expect(readdirSync(dir).sort()).toEqual(['.psdc-sketches.json', 'waves.js']);
    expect(readFileSync(join(dir, 'waves.js'), 'utf8')).toBe('draw a2');
  });

  it('reports edits made outside, not its own writes', async () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-sketch-'))));
    const { id } = s.create({ name: 'W', kind: 'sketch', width: 10, height: 10 });
    const doc = docWith(code('a', 'Waves', 'p5', 'v1', 'waves.js'));
    s.writeDocument(id, JSON.stringify(packDocument(doc, new WeakMap()).file));
    const seen: { nodeId: string; code: string }[] = [];
    const stop = s.watchSketches(id, (c) => seen.push(c));
    try {
      // the store's own save: not a change
      s.writeDocument(id, JSON.stringify(packDocument(docWith(code('a', 'Waves', 'p5', 'v2', 'waves.js')), new WeakMap()).file));
      await new Promise((r) => setTimeout(r, 400));
      expect(seen).toEqual([]);
      // another editor saves the file
      writeFileSync(join(root, id, 'sketches', 'waves.js'), 'v3 from vs code');
      const end = Date.now() + 3000;
      while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(seen).toEqual([{ nodeId: 'a', file: 'waves.js', code: 'v3 from vs code' }]);
    } finally {
      stop();
    }
  });
});

describe('project files (Phase 8.5)', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('duplicates, trashes, restores and empties the trash', async () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-files-'))));
    const { id } = s.create({ name: 'Poster', kind: 'design', width: 40, height: 30 });
    const { doc } = docWithImage();
    const { file, pending } = packDocument(doc, new WeakMap());
    for (const p of pending) s.writeAsset(id, p.file, await encodePng(p.asset.rgba!, p.asset.width, p.asset.height));
    s.writeDocument(id, JSON.stringify(file));
    s.snapshot(id, 'v1');

    const copy = s.duplicate(id);
    expect(copy).toMatchObject({ id: 'poster-copy', name: 'Poster copy', kind: 'design' });
    expect(unpackDocument(s.readDocument(copy.id)!).doc.nodes.pic).toBeTruthy();
    expect(s.snapshots(copy.id)).toHaveLength(1);
    expect(s.readAsset(copy.id, file.assets['img-a']!).length).toBeGreaterThan(0);

    const t = s.trash(id);
    expect(s.list().map((p) => p.id)).toEqual(['poster-copy']);
    expect(s.trashed().map((p) => p.name)).toEqual(['Poster']);
    // the id is taken again meanwhile: restoring picks a free one
    s.create({ name: 'Poster', kind: 'design', width: 1, height: 1 });
    const back = s.restore(t.trashId);
    expect(back.id).toBe('poster-2');
    expect(unpackDocument(s.readDocument(back.id)!).doc.nodes.pic).toBeTruthy();
    expect(s.trashed()).toEqual([]);

    s.trash(copy.id);
    expect(s.emptyTrash()).toBe(1);
    expect(s.trashed()).toEqual([]);
    expect(() => s.restore('../x')).toThrow('Invalid trash id');
  });
});

describe('multi-file and TypeScript sketches on disk (Phase 6)', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('writes extra files in a folder, by language, and reports edits to them', async () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-multi-'))));
    const { id } = s.create({ name: 'Multi', kind: 'sketch', width: 10, height: 10 });
    const doc = blankDocument({ name: 'M', width: 10, height: 10, background: 'transparent' });
    appendChild(doc, doc.root, { ...nodeDefaults(), id: 'a', name: 'Waves', parent: 'stage', type: 'code', runtime: 'canvas', entry: 'waves.js', language: 'ts', code: 'main', files: { 'lib/noise.ts': 'noise', 'util.js': 'util' }, props: {} } as never);
    s.writeDocument(id, JSON.stringify(packDocument(doc, new WeakMap()).file));
    const dir = join(root, id, 'sketches');
    expect(readFileSync(join(dir, 'waves.ts'), 'utf8')).toBe('main');
    expect(readFileSync(join(dir, 'waves', 'lib', 'noise.ts'), 'utf8')).toBe('noise');
    expect(s.sketches(id).map((f) => [f.file, f.part ?? null])).toEqual([['waves.ts', null], ['waves/lib/noise.ts', 'lib/noise.ts'], ['waves/util.js', 'util.js']]);
    const seen: { part?: string; code: string }[] = [];
    const stop = s.watchSketches(id, (c) => seen.push(c));
    try {
      writeFileSync(join(dir, 'waves', 'lib', 'noise.ts'), 'noise v2');
      const end = Date.now() + 3000;
      while (!seen.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(seen).toEqual([{ nodeId: 'a', file: 'waves/lib/noise.ts', code: 'noise v2', part: 'lib/noise.ts' }]);
    } finally {
      stop();
    }
    // removing a file from the layer removes it from disk
    (doc.nodes.a as { files?: Record<string, string> }).files = { 'util.js': 'util' };
    s.writeDocument(id, JSON.stringify(packDocument(doc, new WeakMap()).file));
    expect(existsSync(join(dir, 'waves', 'lib', 'noise.ts'))).toBe(false);
    expect(existsSync(join(dir, 'waves', 'util.js'))).toBe(true);
  });
});

describe('trash while sketches are watched', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('stops the project watchers first, so the folder can move (Windows locks watched folders)', () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-watch-trash-'))));
    const { id } = s.create({ name: 'Watched', kind: 'sketch', width: 10, height: 10 });
    const stop = s.watchSketches(id, () => undefined);
    s.watchSketches(id, () => undefined); // a second open stream
    const t = s.trash(id);
    expect(s.list()).toEqual([]);
    expect(existsSync(join(root, '.trash', t.trashId, 'project.json'))).toBe(true);
    stop(); // stopping an already-stopped watcher is harmless
    expect(s.restore(t.trashId).id).toBe(id);
  });
});

describe('asset library (Phase 9.4)', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('adds, lists, replaces, renames and deletes files, with a version that follows every change', async () => {
    const s = new ProjectStore((root = mkdtempSync(join(tmpdir(), 'psdc-library-'))));
    const { id } = s.create({ name: 'Models', kind: 'sketch', width: 10, height: 10 });
    expect(s.library(id)).toEqual({ version: '0', files: [] });
    s.writeLibraryFile(id, 'robot.glb', new Uint8Array([1, 2, 3]));
    s.writeLibraryFile(id, 'Studio Sky.hdr', new Uint8Array(10));
    const v1 = s.library(id);
    expect(v1.files.map((f) => [f.name, f.size, f.kind])).toEqual([
      ['robot.glb', 3, 'model'],
      ['Studio Sky.hdr', 10, 'environment'],
    ]);
    expect(s.libraryFile(id, 'robot.glb')).toMatchObject({ size: 3, mime: 'model/gltf-binary' });
    // files put in the folder by hand show up; ones the library can't take don't
    writeFileSync(join(s.libraryDir(id), 'noise.png'), new Uint8Array(4));
    writeFileSync(join(s.libraryDir(id), 'notes.docx'), new Uint8Array(4));
    const v2 = s.library(id);
    expect(v2.files.map((f) => f.name)).toEqual(['noise.png', 'robot.glb', 'Studio Sky.hdr']);
    expect(v2.version).not.toBe(v1.version);
    s.writeLibraryFile(id, 'robot.glb', new Uint8Array([1, 2, 3, 4]));
    const v3 = s.library(id);
    expect(v3.version).not.toBe(v2.version);
    expect(s.renameLibraryFile(id, 'robot.glb', 'Robot.glb').name).toBe('Robot.glb');
    expect(() => s.renameLibraryFile(id, 'Robot.glb', 'noise.png')).toThrow('already has');
    s.deleteLibraryFile(id, 'noise.png');
    expect(s.library(id).files.map((f) => f.name)).toEqual(['Robot.glb', 'Studio Sky.hdr']);
    // names stay inside the folder and to types sketches can load
    for (const bad of ['../x.png', 'a/b.png', '.hidden.png', 'x.exe', 'con.png', 'trail.png ']) expect(() => s.writeLibraryFile(id, bad, new Uint8Array(1)), bad).toThrow();
    expect(() => s.libraryFile(id, 'gone.png')).toThrow('No file gone.png');
    // a duplicate keeps the library; gc leaves it alone
    const copy = s.duplicate(id);
    expect(s.library(copy.id).files.map((f) => f.name)).toEqual(['Robot.glb', 'Studio Sky.hdr']);
    expect(s.gc(id)).toBe(0);
    expect(s.library(id).files.length).toBe(2);
  });

  it('cleans dropped file names into library names', () => {
    expect(libraryNameFor('My Robot (final).GLB')).toBe('My Robot (final).glb'); // extensions lower case
    expect(libraryNameFor('café/sky#1.hdr')).toBe('cafe-sky-1.hdr');
    expect(libraryNameFor('..env.exr')).toBe('env.exr');
    expect(libraryNameFor('con.png')).toBe('file-con.png');
    expect(libraryNameFor('report.docx')).toBeUndefined();
    expect(libraryNameProblem('ok name.png')).toBeUndefined();
    expect(libraryNameProblem('model.blend')).toMatch(/doesn't take \.blend/);
  });
});

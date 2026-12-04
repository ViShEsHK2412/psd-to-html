/**
 * Projects on disk (Node). One folder per project:
 *
 *   <root>/<id>/project.json          name, kind, size, created/modified
 *   <root>/<id>/document.json         the document (see pack.ts); absent until the first save
 *   <root>/<id>/assets/*.png          image assets, written once, never changed
 *   <root>/<id>/snapshots/<sid>/      snapshot.json (label, date) + document.json
 *   <root>/<id>/sketches/*.js|.frag   each code layer's source, two-way: edit it in any editor (8.3)
 *   <root>/<id>/library/<name>        the asset library: files sketches load with psdc.asset() (9.4)
 *
 * Writes are atomic (temp file + rename), so a crash mid-save leaves the previous version intact.
 * Ids and file names are validated, so requests can't reach outside the project folder.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DOCUMENT_FORMAT } from './format.ts';
import type { DocumentFile } from './pack.ts';
import { LIBRARY_MAX_BYTES, libraryNameProblem, libraryType, type LibraryFile, type LibraryListing } from './library.ts';

export const PROJECT_FORMAT = 'psdc-project';

export type ProjectKind = 'design' | 'sketch';

export interface ProjectMeta {
  format: typeof PROJECT_FORMAT;
  version: 1;
  id: string;
  name: string;
  kind: ProjectKind;
  width: number;
  height: number;
  /** ISO dates */
  created: string;
  modified: string;
}

/** A project in the trash (deleted from the lab; restorable until the trash is emptied). */
export interface TrashedProject extends ProjectMeta {
  /** folder name in .trash/ */
  trashId: string;
  deleted: string;
}

export interface SnapshotMeta {
  id: string;
  label: string;
  created: string;
}

/** Where projects live: PSDC_PROJECTS_DIR, else ~/Documents/PSDC Projects. */
export function defaultProjectsRoot(): string {
  return process.env.PSDC_PROJECTS_DIR || join(homedir(), 'Documents', 'PSDC Projects');
}

const ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const ASSET = /^[A-Za-z0-9][\w.-]{0,140}\.png$/;

export class ProjectError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function writeAtomic(path: string, data: string | Uint8Array): void {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/**
 * Renames a folder, retrying for about a second: on Windows a folder can't move while something
 * holds it open for a moment (a file watcher closing, the search indexer, an antivirus scan).
 */
function moveDir(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

export function slugify(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '') // accents NFKD split off
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'untitled'
  );
}

/** A code layer's file in sketches/ (see ProjectStore.writeSketches). */
export interface SketchFile {
  /** path in sketches/ (forward slashes) */
  file: string;
  nodeId: string;
  name: string;
  /** one of the layer's extra files (its name in `files`); absent for the main file */
  part?: string;
}

const SKETCH_INDEX = '.psdc-sketches.json';

export class ProjectStore {
  readonly root: string;
  /** what this process last wrote to (or read from) each sketch file: its own writes aren't changes */
  private known = new Map<string, string>();
  /** live sketch watchers per project (stopped before the folder moves) */
  private watchers = new Map<string, Set<() => void>>();
  constructor(root: string = defaultProjectsRoot()) {
    this.root = root;
  }

  /** The project's folder on disk. */
  path(id: string): string {
    return this.dir(id);
  }

  private dir(id: string): string {
    if (!ID.test(id)) throw new ProjectError(`Invalid project id: ${id}`);
    const d = join(this.root, id);
    if (!existsSync(join(d, 'project.json'))) throw new ProjectError(`No project ${id}`, 404);
    return d;
  }

  /** All projects, most recently modified first. Folders that aren't projects are skipped. */
  list(): ProjectMeta[] {
    if (!existsSync(this.root)) return [];
    const out: ProjectMeta[] = [];
    for (const name of readdirSync(this.root)) {
      if (!ID.test(name)) continue;
      try {
        const meta = JSON.parse(readFileSync(join(this.root, name, 'project.json'), 'utf8')) as ProjectMeta;
        if (meta.format === PROJECT_FORMAT) out.push({ ...meta, id: name });
      } catch {
        /* not a project */
      }
    }
    return out.sort((a, b) => b.modified.localeCompare(a.modified));
  }

  create(opts: { name: string; kind: ProjectKind; width: number; height: number }): ProjectMeta {
    const name = opts.name.trim() || 'Untitled';
    if (!(opts.width >= 1 && opts.height >= 1 && opts.width <= 30000 && opts.height <= 30000)) throw new ProjectError('Width and height must be 1–30000 px');
    mkdirSync(this.root, { recursive: true });
    const base = slugify(name);
    let id = base;
    for (let n = 2; existsSync(join(this.root, id)); n++) id = `${base}-${n}`;
    const now = new Date().toISOString();
    const meta: ProjectMeta = { format: PROJECT_FORMAT, version: 1, id, name, kind: opts.kind, width: Math.round(opts.width), height: Math.round(opts.height), created: now, modified: now };
    const d = join(this.root, id);
    mkdirSync(join(d, 'assets'), { recursive: true });
    mkdirSync(join(d, 'snapshots'), { recursive: true });
    writeAtomic(join(d, 'project.json'), JSON.stringify(meta, null, 2));
    return meta;
  }

  meta(id: string): ProjectMeta {
    return { ...(JSON.parse(readFileSync(join(this.dir(id), 'project.json'), 'utf8')) as ProjectMeta), id };
  }

  private touch(id: string, patch: Partial<ProjectMeta> = {}): ProjectMeta {
    const meta = { ...this.meta(id), ...patch, modified: new Date().toISOString() };
    writeAtomic(join(this.dir(id), 'project.json'), JSON.stringify(meta, null, 2));
    return meta;
  }

  /** A copy of a project (document, assets, sketches and snapshots) under a new name. */
  duplicate(id: string, name?: string): ProjectMeta {
    const src = this.meta(id);
    const copyName = (name ?? `${src.name} copy`).trim() || `${src.name} copy`;
    const created = this.create({ name: copyName, kind: src.kind, width: src.width, height: src.height });
    const from = this.dir(id);
    const to = join(this.root, created.id);
    for (const entry of readdirSync(from)) {
      if (entry === 'project.json') continue;
      cpSync(join(from, entry), join(to, entry), { recursive: true });
    }
    return this.touch(created.id, { name: copyName });
  }

  /** Moves a project to <root>/.trash (restorable). */
  trash(id: string): TrashedProject {
    const meta = this.meta(id);
    const deleted = new Date().toISOString();
    const trashId = `${id}--${deleted.replace(/[^0-9]/g, '').slice(0, 14)}`;
    const td = join(this.root, '.trash');
    mkdirSync(td, { recursive: true });
    this.unwatch(id);
    moveDir(this.dir(id), join(td, trashId));
    writeAtomic(join(td, trashId, 'trashed.json'), JSON.stringify({ deleted }, null, 2));
    return { ...meta, trashId, deleted };
  }

  /** Projects in the trash, most recently deleted first. */
  trashed(): TrashedProject[] {
    const td = join(this.root, '.trash');
    if (!existsSync(td)) return [];
    const out: TrashedProject[] = [];
    for (const trashId of readdirSync(td)) {
      try {
        const meta = JSON.parse(readFileSync(join(td, trashId, 'project.json'), 'utf8')) as ProjectMeta;
        const { deleted } = JSON.parse(readFileSync(join(td, trashId, 'trashed.json'), 'utf8')) as { deleted: string };
        out.push({ ...meta, trashId, deleted });
      } catch {
        /* not a trashed project */
      }
    }
    return out.sort((a, b) => b.deleted.localeCompare(a.deleted));
  }

  /** Puts a trashed project back (under a new id if its old one was reused meanwhile). */
  restore(trashId: string): ProjectMeta {
    if (!/^[a-z0-9][a-z0-9-]{0,130}$/.test(trashId)) throw new ProjectError(`Invalid trash id: ${trashId}`);
    const from = join(this.root, '.trash', trashId);
    if (!existsSync(join(from, 'project.json'))) throw new ProjectError(`Nothing in the trash called ${trashId}`, 404);
    const base = trashId.replace(/--\d+$/, '');
    let id = base;
    for (let n = 2; existsSync(join(this.root, id)); n++) id = `${base}-${n}`;
    rmSync(join(from, 'trashed.json'), { force: true });
    moveDir(from, join(this.root, id));
    return this.touch(id);
  }

  /** Deletes everything in the trash for good. Returns how many projects. */
  emptyTrash(): number {
    const n = this.trashed().length;
    rmSync(join(this.root, '.trash'), { recursive: true, force: true });
    return n;
  }

  rename(id: string, name: string): ProjectMeta {
    if (!name.trim()) throw new ProjectError('A project needs a name');
    return this.touch(id, { name: name.trim() });
  }

  /** document.json, or undefined before the first save. */
  readDocument(id: string): string | undefined {
    const p = join(this.dir(id), 'document.json');
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }

  /** Saves document.json. Every asset it references must already be written. */
  writeDocument(id: string, json: string): ProjectMeta {
    const d = this.dir(id);
    let file: DocumentFile;
    try {
      file = JSON.parse(json) as DocumentFile;
    } catch {
      throw new ProjectError('The document is not valid JSON');
    }
    if (file.format !== DOCUMENT_FORMAT) throw new ProjectError('Not a project document');
    const missing = [...Object.values(file.assets ?? {}), ...Object.values(file.baselineAssets ?? {}), ...Object.values(file.placedAssets ?? {}).flatMap((m) => Object.values(m))].filter((f) => !this.hasAsset(id, f));
    if (missing.length) throw new ProjectError(`Missing assets: ${missing.slice(0, 5).join(', ')}`, 409);
    writeAtomic(join(d, 'document.json'), json);
    this.writeSketches(id, file);
    return this.touch(id, { width: file.document.width, height: file.document.height });
  }

  private assetPath(id: string, file: string): string {
    if (!ASSET.test(file)) throw new ProjectError(`Invalid asset name: ${file}`);
    return join(this.dir(id), 'assets', file);
  }

  hasAsset(id: string, file: string): boolean {
    return existsSync(this.assetPath(id, file));
  }

  writeAsset(id: string, file: string, bytes: Uint8Array): void {
    const p = this.assetPath(id, file);
    if (existsSync(p)) return; // written once, never changed
    writeAtomic(p, bytes);
  }

  readAsset(id: string, file: string): Uint8Array {
    const p = this.assetPath(id, file);
    if (!existsSync(p)) throw new ProjectError(`No asset ${file}`, 404);
    return readFileSync(p);
  }

  // ---- asset library (Phase 9.4): library/<name>, files sketches load with psdc.asset() ----------

  /** The library folder (created on first use). */
  libraryDir(id: string): string {
    const d = join(this.dir(id), 'library');
    mkdirSync(d, { recursive: true });
    return d;
  }

  /** Path of a library file (validated name; it may not exist yet). */
  libraryFilePath(id: string, name: string): string {
    const problem = libraryNameProblem(name);
    if (problem) throw new ProjectError(`${name}: ${problem}`);
    return join(this.libraryDir(id), name);
  }

  /** The library's files by name, and a version that changes with any add, replace or delete. */
  library(id: string): LibraryListing {
    const d = join(this.dir(id), 'library');
    const files: LibraryFile[] = [];
    if (existsSync(d)) {
      for (const name of readdirSync(d)) {
        if (libraryNameProblem(name)) continue; // temp files, folders, types sketches can't use
        const st = statSync(join(d, name), { throwIfNoEntry: false });
        if (!st?.isFile()) continue;
        files.push({ name, size: st.size, modified: Math.round(st.mtimeMs), kind: libraryType(name)!.kind });
      }
    }
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    // names and dates together: a rename, a replacement or a removal all give a new version
    let h = 2166136261;
    for (const f of files) for (const ch of `${f.name}\u0000${f.size}\u0000${f.modified}\u0001`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return { version: files.length ? (h >>> 0).toString(36) : '0', files };
  }

  /** Adds or replaces a library file. */
  writeLibraryFile(id: string, name: string, bytes: Uint8Array): LibraryFile {
    const p = this.libraryFilePath(id, name);
    if (bytes.byteLength > LIBRARY_MAX_BYTES) throw new ProjectError(`${name} is larger than ${LIBRARY_MAX_BYTES / 1024 ** 3} GB`, 413);
    writeAtomic(p, bytes);
    const st = statSync(p);
    return { name, size: st.size, modified: Math.round(st.mtimeMs), kind: libraryType(name)!.kind };
  }

  /** An existing library file's path (404 when it isn't there). */
  libraryFile(id: string, name: string): { path: string; size: number; mime: string } {
    const p = this.libraryFilePath(id, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st?.isFile()) throw new ProjectError(`No file ${name} in the library`, 404);
    return { path: p, size: st.size, mime: libraryType(name)!.mime };
  }

  deleteLibraryFile(id: string, name: string): void {
    const p = this.libraryFilePath(id, name);
    if (!existsSync(p)) throw new ProjectError(`No file ${name} in the library`, 404);
    rmSync(p, { force: true });
  }

  /** Renames a library file (fails when the new name is taken, unless only its case changes). */
  renameLibraryFile(id: string, name: string, to: string): LibraryFile {
    const from = this.libraryFilePath(id, name);
    const dest = this.libraryFilePath(id, to);
    if (!existsSync(from)) throw new ProjectError(`No file ${name} in the library`, 404);
    if (existsSync(dest) && name.toLowerCase() !== to.toLowerCase()) throw new ProjectError(`The library already has ${to}`, 409);
    renameSync(from, dest);
    const st = statSync(dest);
    return { name: to, size: st.size, modified: Math.round(st.mtimeMs), kind: libraryType(to)!.kind };
  }

  /** Saves the current document.json as a snapshot. */
  snapshot(id: string, label: string): SnapshotMeta {
    const d = this.dir(id);
    const doc = join(d, 'document.json');
    if (!existsSync(doc)) throw new ProjectError('Nothing saved yet to snapshot', 409);
    const created = new Date().toISOString();
    const sid = `${created.replace(/[^0-9]/g, '').slice(0, 17)}-${slugify(label || 'snapshot').slice(0, 40)}`;
    const sd = join(d, 'snapshots', sid);
    mkdirSync(sd, { recursive: true });
    writeAtomic(join(sd, 'document.json'), readFileSync(doc));
    const meta: SnapshotMeta = { id: sid, label: label.trim() || 'Snapshot', created };
    writeAtomic(join(sd, 'snapshot.json'), JSON.stringify(meta, null, 2));
    return meta;
  }

  /** Snapshots, newest first. */
  snapshots(id: string): SnapshotMeta[] {
    const sd = join(this.dir(id), 'snapshots');
    if (!existsSync(sd)) return [];
    const out: SnapshotMeta[] = [];
    for (const name of readdirSync(sd)) {
      try {
        out.push({ ...(JSON.parse(readFileSync(join(sd, name, 'snapshot.json'), 'utf8')) as SnapshotMeta), id: name });
      } catch {
        /* incomplete snapshot */
      }
    }
    return out.sort((a, b) => b.created.localeCompare(a.created));
  }

  readSnapshot(id: string, snapshotId: string): string {
    if (!ID.test(snapshotId)) throw new ProjectError(`Invalid snapshot id: ${snapshotId}`);
    const p = join(this.dir(id), 'snapshots', snapshotId, 'document.json');
    if (!existsSync(p)) throw new ProjectError(`No snapshot ${snapshotId}`, 404);
    return readFileSync(p, 'utf8');
  }

  deleteSnapshot(id: string, snapshotId: string): void {
    if (!ID.test(snapshotId)) throw new ProjectError(`Invalid snapshot id: ${snapshotId}`);
    rmSync(join(this.dir(id), 'snapshots', snapshotId), { recursive: true, force: true });
  }

  /**
   * Mirrors every code layer to sketches/<entry> (unique names; a file is only rewritten when its
   * content changed) and removes files of deleted layers. Returns the files.
   */
  writeSketches(id: string, file: DocumentFile): SketchFile[] {
    const sd = join(this.dir(id), 'sketches');
    const codes = Object.values(file.document.nodes)
      .filter((n): n is Extract<typeof n, { type: 'code' }> => n.type === 'code')
      .sort((a, b) => a.id.localeCompare(b.id));
    const out: SketchFile[] = [];
    const taken = new Set<string>();
    for (const n of codes) {
      const ext = n.runtime === 'glsl' ? '.frag' : `.${n.language ?? 'js'}`;
      const stem = (n.entry || slugify(n.name)).replace(/\.[a-z]+$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 80) || 'sketch';
      let name = stem + ext;
      if (taken.has(name.toLowerCase())) name = `${stem}-${n.id.replace(/[^\w-]+/g, '-')}${ext}`;
      taken.add(name.toLowerCase());
      out.push({ file: name, nodeId: n.id, name: n.name });
      const write = (rel: string, code: string) => {
        const p = join(sd, rel);
        mkdirSync(dirname(p), { recursive: true });
        const onDisk = existsSync(p) ? readFileSync(p, 'utf8') : undefined;
        if (onDisk !== code) writeAtomic(p, code);
        this.known.set(p, code);
      };
      write(name, n.code);
      // extra files: sketches/<stem>/<file>, imported by the main file with relative paths
      const folder = name.replace(/\.[a-z]+$/i, '');
      for (const [part, code] of Object.entries(n.files ?? {})) {
        if (!/^[\w][\w.-]*(\/[\w][\w.-]*)*$/.test(part)) continue;
        const rel = `${folder}/${part}`;
        taken.add(rel.toLowerCase());
        out.push({ file: rel, nodeId: n.id, name: n.name, part });
        write(rel, code);
      }
    }
    // files of layers that are gone (only the ones this index wrote)
    const indexPath = join(sd, SKETCH_INDEX);
    if (existsSync(indexPath)) {
      try {
        const before = JSON.parse(readFileSync(indexPath, 'utf8')) as SketchFile[];
        for (const old of before) if (!taken.has(old.file.toLowerCase()) && /^[\w.-]+(\/[\w.-]+)*$/.test(old.file) && !old.file.split('/').includes('..')) rmSync(join(sd, old.file), { force: true });
      } catch {
        /* a broken index: leave the files */
      }
    }
    if (out.length || existsSync(sd)) {
      if (!existsSync(sd)) mkdirSync(sd, { recursive: true });
      writeAtomic(indexPath, JSON.stringify(out, null, 2));
    }
    return out;
  }

  /**
   * The code layers' files, written from the saved document first if they aren't there yet (a
   * project saved before sketch files existed, or files deleted by hand).
   */
  ensureSketches(id: string): SketchFile[] {
    const doc = this.readDocument(id);
    if (!doc) return [];
    const file = JSON.parse(doc) as DocumentFile;
    const codes = Object.values(file.document.nodes).filter((n) => n.type === 'code').length;
    const have = this.sketches(id);
    const sd = join(this.dir(id), 'sketches');
    if (have.length === codes && have.every((x) => existsSync(join(sd, x.file)))) return have;
    return this.writeSketches(id, file);
  }

  /** The code layers' files, as last written. */
  sketches(id: string): SketchFile[] {
    const p = join(this.dir(id), 'sketches', SKETCH_INDEX);
    try {
      return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as SketchFile[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Watches sketches/ for edits made outside (another editor): calls `onChange` with the layer and
   * its new code. This process's own writes are not reported. Returns a function that stops it.
   */
  watchSketches(id: string, onChange: (change: { nodeId: string; file: string; code: string; part?: string }) => void): () => void {
    const sd = join(this.dir(id), 'sketches');
    mkdirSync(sd, { recursive: true });
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const check = (file: string) => {
      const entry = this.sketches(id).find((x) => x.file === file);
      const p = join(sd, file);
      if (!entry || !existsSync(p)) return;
      let code: string;
      try {
        code = readFileSync(p, 'utf8');
      } catch {
        return; // mid-write: the next event reads it
      }
      if (this.known.get(p) === code) return;
      this.known.set(p, code);
      onChange({ nodeId: entry.nodeId, file, code, ...(entry.part ? { part: entry.part } : {}) });
    };
    const watcher = watch(sd, { recursive: true }, (_event, name) => {
      const file = name ? String(name).split('\\').join('/') : '';
      if (!file || file === SKETCH_INDEX || file.includes('.tmp-')) return;
      // editors save in bursts (truncate, write, rename): settle first
      clearTimeout(timers.get(file));
      timers.set(file, setTimeout(() => check(file), 80));
    });
    const stop = () => {
      watcher.close();
      for (const t of timers.values()) clearTimeout(t);
      this.watchers.get(id)?.delete(stop);
    };
    let set = this.watchers.get(id);
    if (!set) this.watchers.set(id, (set = new Set()));
    set.add(stop);
    return stop;
  }

  /** Stops every sketch watcher of a project (Windows can't move or delete a watched folder). */
  private unwatch(id: string): void {
    for (const stop of [...(this.watchers.get(id) ?? [])]) stop();
    this.watchers.delete(id);
  }

  /** Deletes asset files no saved document (current or snapshot) references. Returns how many. */
  gc(id: string): number {
    const d = this.dir(id);
    const used = new Set<string>();
    const collect = (p: string) => {
      if (!existsSync(p)) return;
      const f = JSON.parse(readFileSync(p, 'utf8')) as DocumentFile;
      for (const v of [...Object.values(f.assets ?? {}), ...Object.values(f.baselineAssets ?? {}), ...Object.values(f.placedAssets ?? {}).flatMap((m) => Object.values(m))]) used.add(v);
    };
    collect(join(d, 'document.json'));
    for (const s of this.snapshots(id)) collect(join(d, 'snapshots', s.id, 'document.json'));
    let removed = 0;
    const ad = join(d, 'assets');
    for (const f of existsSync(ad) ? readdirSync(ad) : []) {
      if (used.has(f)) continue;
      // leave files younger than a minute: a save may be writing its assets right now
      if (Date.now() - statSync(join(ad, f)).mtimeMs < 60_000) continue;
      rmSync(join(ad, f), { force: true });
      removed++;
    }
    return removed;
  }
}

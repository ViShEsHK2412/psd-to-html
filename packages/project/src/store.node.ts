/**
 * Projects on disk (Node). One folder per project:
 *
 *   <root>/<id>/project.json          name, kind, size, created/modified
 *   <root>/<id>/document.json         the document (see pack.ts); absent until the first save
 *   <root>/<id>/assets/*.png          image assets, written once, never changed
 *   <root>/<id>/snapshots/<sid>/      snapshot.json (label, date) + document.json
 *
 * Writes are atomic (temp file + rename), so a crash mid-save leaves the previous version intact.
 * Ids and file names are validated, so requests can't reach outside the project folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DOCUMENT_FORMAT } from './format.ts';
import type { DocumentFile } from './pack.ts';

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

export class ProjectStore {
  readonly root: string;
  constructor(root: string = defaultProjectsRoot()) {
    this.root = root;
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

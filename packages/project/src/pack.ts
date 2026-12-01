/**
 * A document on disk: `document.json` (the model without pixels) plus one PNG per image asset in
 * `assets/`. Browser-safe.
 *
 * Asset files are written once and never changed: a file name is assigned to an asset object the
 * first time it is saved (a re-import or effect render makes a new object, so a new file), which
 * keeps snapshots valid without copying pixels — every snapshot's document.json points at files that
 * are still there. Unreferenced files are removed by the store's gc().
 */
import { serializeDocument, type CompositionDocument, type ImageAsset } from '@psdc/model';

import { DOCUMENT_FORMAT, DOCUMENT_VERSION } from './format.ts';

export { DOCUMENT_FORMAT, DOCUMENT_VERSION };

export interface DocumentFile {
  format: typeof DOCUMENT_FORMAT;
  version: number;
  document: CompositionDocument;
  /** the last Photoshop import (merge base for "Update from PSD"), when there is one */
  baseline?: CompositionDocument;
  /** asset id → file name in assets/, for the document and for the baseline */
  assets: Record<string, string>;
  baselineAssets?: Record<string, string>;
  /** baselines of placed PSDs, by group id, and their asset files (Phase 8.2) */
  placedBaselines?: Record<string, CompositionDocument>;
  placedAssets?: Record<string, Record<string, string>>;
}

/** An asset that has no file yet: write `asset`'s pixels to `assets/<file>`. */
export interface PendingAsset {
  asset: ImageAsset;
  file: string;
}

const imageAssets = (doc: CompositionDocument) =>
  Object.entries(doc.assets).filter((e): e is [string, ImageAsset] => e[1].kind !== 'font' && !!(e[1].rgba || e[1].data));

const safe = (id: string) => id.replace(/[^\w-]+/g, '-').replace(/^[-_]+/, '').slice(0, 60) || 'asset';
const randomTag = () => Math.random().toString(36).slice(2, 8);

/**
 * Splits a document for saving. `files` remembers which asset objects already have a file (keep one
 * per open project); assets missing from it get a new name and are returned as pending.
 */
export function packDocument(doc: CompositionDocument, files: WeakMap<ImageAsset, string>): { file: DocumentFile; pending: PendingAsset[] } {
  const pending: PendingAsset[] = [];
  const name = (id: string, asset: ImageAsset) => {
    let f = files.get(asset);
    if (!f) {
      f = `${safe(id)}-${randomTag()}.png`;
      files.set(asset, f);
      pending.push({ asset, file: f });
    }
    return f;
  };
  const assets: Record<string, string> = {};
  for (const [id, a] of imageAssets(doc)) assets[id] = name(id, a);
  const file: DocumentFile = { format: DOCUMENT_FORMAT, version: DOCUMENT_VERSION, document: JSON.parse(serializeDocument(doc)), assets };
  if (doc.baseline) {
    file.baseline = JSON.parse(serializeDocument(doc.baseline));
    file.baselineAssets = {};
    for (const [id, a] of imageAssets(doc.baseline)) file.baselineAssets[id] = name(id, a);
  }
  for (const [gid, b] of Object.entries(doc.placedBaselines ?? {})) {
    (file.placedBaselines ??= {})[gid] = JSON.parse(serializeDocument(b));
    const map: Record<string, string> = ((file.placedAssets ??= {})[gid] = {});
    for (const [id, a] of imageAssets(b)) map[id] = name(id, a);
  }
  return { file, pending };
}

/**
 * Rebuilds a document from its file. Image assets come back without pixels; `load` lists each file
 * once with the asset objects that need its pixels (the document and its baseline share objects
 * where they share files, so a file is decoded once).
 */
export function unpackDocument(raw: string | DocumentFile): { doc: CompositionDocument; load: { file: string; assets: ImageAsset[] }[]; files: WeakMap<ImageAsset, string> } {
  const file: DocumentFile = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (file.format !== DOCUMENT_FORMAT) throw new Error('Not a project document');
  if (file.version > DOCUMENT_VERSION) throw new Error(`This document was saved by a newer version (format ${file.version})`);
  const byFile = new Map<string, ImageAsset>();
  const files = new WeakMap<ImageAsset, string>();
  const attach = (doc: CompositionDocument, map: Record<string, string> | undefined) => {
    for (const [id, f] of Object.entries(map ?? {})) {
      const a = doc.assets[id];
      if (!a || a.kind === 'font') continue;
      const shared = byFile.get(f);
      if (shared) doc.assets[id] = shared;
      else {
        byFile.set(f, a);
        files.set(a, f);
      }
    }
  };
  const doc = file.document;
  attach(doc, file.assets);
  if (file.baseline) {
    attach(file.baseline, file.baselineAssets);
    doc.baseline = file.baseline;
  }
  for (const [gid, b] of Object.entries(file.placedBaselines ?? {})) {
    attach(b, file.placedAssets?.[gid]);
    (doc.placedBaselines ??= {})[gid] = b;
  }
  return { doc, load: [...byFile].map(([f, a]) => ({ file: f, assets: [a] })), files };
}

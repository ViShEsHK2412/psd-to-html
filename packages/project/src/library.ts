/**
 * A project's asset library (Phase 9.4): models, textures, environment maps, images, video, audio,
 * fonts and data files that sketches load with `psdc.asset('name')`. They live as plain files in
 * the project's `library/` folder, so files dropped there from the file manager show up too.
 *
 * Browser-safe: the lab uses these to label and filter files, the store to validate names.
 */

export type LibraryKind = 'model' | 'texture' | 'environment' | 'image' | 'video' | 'audio' | 'font' | 'data';

/** Accepted file types by extension (lower case, with the dot). */
export const LIBRARY_TYPES: Record<string, { kind: LibraryKind; mime: string }> = {
  '.glb': { kind: 'model', mime: 'model/gltf-binary' },
  '.gltf': { kind: 'model', mime: 'model/gltf+json' },
  '.bin': { kind: 'model', mime: 'application/octet-stream' },
  '.obj': { kind: 'model', mime: 'text/plain' },
  '.mtl': { kind: 'model', mime: 'text/plain' },
  '.fbx': { kind: 'model', mime: 'application/octet-stream' },
  '.stl': { kind: 'model', mime: 'model/stl' },
  '.ply': { kind: 'model', mime: 'application/octet-stream' },
  '.usdz': { kind: 'model', mime: 'model/vnd.usdz+zip' },
  '.ktx2': { kind: 'texture', mime: 'image/ktx2' },
  '.hdr': { kind: 'environment', mime: 'image/vnd.radiance' },
  '.exr': { kind: 'environment', mime: 'image/x-exr' },
  '.png': { kind: 'image', mime: 'image/png' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.webp': { kind: 'image', mime: 'image/webp' },
  '.avif': { kind: 'image', mime: 'image/avif' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.svg': { kind: 'image', mime: 'image/svg+xml' },
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.webm': { kind: 'video', mime: 'video/webm' },
  '.mov': { kind: 'video', mime: 'video/quicktime' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4' },
  '.flac': { kind: 'audio', mime: 'audio/flac' },
  '.ttf': { kind: 'font', mime: 'font/ttf' },
  '.otf': { kind: 'font', mime: 'font/otf' },
  '.woff': { kind: 'font', mime: 'font/woff' },
  '.woff2': { kind: 'font', mime: 'font/woff2' },
  '.json': { kind: 'data', mime: 'application/json' },
  '.csv': { kind: 'data', mime: 'text/csv' },
  '.txt': { kind: 'data', mime: 'text/plain' },
};

/** One file in the library. */
export interface LibraryFile {
  name: string;
  /** bytes */
  size: number;
  /** ms since the epoch */
  modified: number;
  kind: LibraryKind;
}

export interface LibraryListing {
  /** changes whenever a file is added, replaced or removed (asset URLs carry it, so caches refresh) */
  version: string;
  files: LibraryFile[];
}

/** The largest file the library takes. */
export const LIBRARY_MAX_BYTES = 1024 * 1024 * 1024;

/** The file's extension, lower case with the dot ('' when none). */
export const extensionOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i).toLowerCase() : '';
};

/** The file's type, or undefined when the library doesn't take it. */
export const libraryType = (name: string) => LIBRARY_TYPES[extensionOf(name)];

const NAME = /^[A-Za-z0-9][\w .()+-]{0,150}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Why `name` can't be a library file name, or undefined when it can. */
export function libraryNameProblem(name: string): string | undefined {
  if (!NAME.test(name) || name.includes('..') || /[ .]$/.test(name) || RESERVED.test(name)) return 'Use letters, digits, spaces, dots, dashes, underscores and brackets, starting with a letter or digit';
  if (!libraryType(name)) return `The library doesn't take ${extensionOf(name) || 'files without an extension'}: use a model (.glb, .gltf, .obj, .fbx, .stl, .ply), a texture (.ktx2, .png, .jpg, .webp, .avif), an environment map (.hdr, .exr), video, audio, a font or data (.json, .csv, .txt)`;
  return undefined;
}

/**
 * A usable library name for a dropped file: unsupported characters become dashes. Returns
 * undefined when the type isn't taken at all.
 */
export function libraryNameFor(fileName: string): string | undefined {
  const ext = extensionOf(fileName);
  if (!LIBRARY_TYPES[ext]) return undefined;
  let base = fileName
    .slice(0, fileName.length - ext.length)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // accents NFKD split off
    .replace(/[^\w .()+-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/[ .]+$/, '')
    .slice(0, 140);
  if (!base || RESERVED.test(base)) base = `file-${base}`.replace(/-$/, '') || 'file';
  return `${base}${ext}`;
}

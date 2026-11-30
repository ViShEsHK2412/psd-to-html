import type { CompositionDocument } from '@psdc/model';
import { normalizePsd, type NormalizeOptions } from './normalize.ts';
import { readPsdBytes, type ReadPsdOptions } from './read.ts';

export { normalizePsd, type NormalizeOptions } from './normalize.ts';
export { readPsdBytes, MAX_DIMENSION, type ReadPsdOptions } from './read.ts';
export { convertColor } from './color.ts';
export { convertBlendMode } from './blend.ts';
export { convertGradient, psAngleToCss } from './paint.ts';
export { bezierPathsToSvg } from './path.ts';
export { parsePostScriptName } from './fonts.ts';
export { toRgba8, type Rgba8 } from './pixels.ts';

/** Reads PSD bytes and returns a composition document in one step. */
export function importPsd(bytes: ArrayBuffer | Uint8Array, opts: NormalizeOptions & ReadPsdOptions = {}): CompositionDocument {
  return normalizePsd(readPsdBytes(bytes, opts), opts);
}

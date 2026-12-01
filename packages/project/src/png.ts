/**
 * Lossless PNG for project assets, on the platform's native zlib (CompressionStream), so saving and
 * opening a large document (hundreds of MB of pixels) takes seconds, not minutes, and never
 * premultiplies alpha the way a canvas round trip does.
 *
 * Writing: 8-bit RGBA, one IDAT, "Sub" filter on every row (cheap, and compresses artwork well).
 * Reading: 8-bit RGBA, non-interlaced PNGs with any filter on the fast path; anything else (other
 * colour types, bit depths, interlacing) through fast-png.
 */
import { decode as decodeSlow } from 'fast-png';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Encodes straight (non-premultiplied) 8-bit RGBA pixels as a PNG. */
export async function encodePng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  if (rgba.length !== width * height * 4) throw new Error(`encodePng: expected ${width * height * 4} bytes, got ${rgba.length}`);
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const src = y * stride;
    const dst = y * (stride + 1);
    raw[dst] = 1; // Sub: each byte minus the same channel of the pixel to its left
    for (let i = 0; i < 4 && i < stride; i++) raw[dst + 1 + i] = rgba[src + i]!;
    for (let i = 4; i < stride; i++) raw[dst + 1 + i] = (rgba[src + i]! - rgba[src + i - 4]!) & 0xff;
  }
  const idat = await pipe(raw, new CompressionStream('deflate'));
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, adaptive filtering, no interlace
  const chunks: [string, Uint8Array][] = [
    ['IHDR', ihdr],
    ['IDAT', idat],
    ['IEND', new Uint8Array()],
  ];
  const out = new Uint8Array(8 + chunks.reduce((n, [, d]) => n + 12 + d.length, 0));
  const ov = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  let at = 8;
  for (const [type, data] of chunks) {
    ov.setUint32(at, data.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
    out.set(data, at + 8);
    ov.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Decodes a PNG to straight 8-bit RGBA. */
export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('Not a PNG');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let fast = false;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = v.getUint32(at + 8);
      height = v.getUint32(at + 12);
      fast = data[8] === 8 && data[9] === 6 && data[12] === 0;
      if (!fast) break;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  if (!fast) return slow(bytes);
  let joined: Uint8Array;
  if (idat.length === 1) joined = idat[0]!;
  else {
    joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
    let o = 0;
    for (const d of idat) {
      joined.set(d, o);
      o += d.length;
    }
  }
  const raw = await pipe(joined, new DecompressionStream('deflate'));
  const stride = width * 4;
  if (raw.length < (stride + 1) * height) throw new Error('PNG data is truncated');
  const out = new Uint8ClampedArray(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const up = dst - stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i]!;
      const a = i >= 4 ? out[dst + i - 4]! : 0;
      const b = y > 0 ? out[up + i]! : 0;
      let value: number;
      switch (f) {
        case 0:
          value = x;
          break;
        case 1:
          value = x + a;
          break;
        case 2:
          value = x + b;
          break;
        case 3:
          value = x + ((a + b) >> 1);
          break;
        case 4: {
          const c = i >= 4 && y > 0 ? out[up + i - 4]! : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(`PNG: unknown filter ${f}`);
      }
      out[dst + i] = value & 0xff;
    }
  }
  return { width, height, rgba: out };
}

function slow(bytes: Uint8Array): DecodedPng {
  const img = decodeSlow(bytes);
  const { width, height, channels } = img;
  const depth = img.depth ?? 8;
  const src = img.data as ArrayLike<number>;
  const out = new Uint8ClampedArray(width * height * 4);
  const scale = depth === 16 ? 1 / 257 : 1;
  const palette = img.palette as number[][] | undefined;
  for (let p = 0; p < width * height; p++) {
    let r: number, g: number, b: number, a: number;
    if (palette) {
      const e = palette[src[p]!] ?? [0, 0, 0, 255];
      [r, g, b, a] = [e[0]!, e[1]!, e[2]!, e[3] ?? 255];
    } else if (channels === 1 || channels === 2) {
      r = g = b = src[p * channels]! * scale;
      a = channels === 2 ? src[p * 2 + 1]! * scale : 255;
    } else {
      r = src[p * channels]! * scale;
      g = src[p * channels + 1]! * scale;
      b = src[p * channels + 2]! * scale;
      a = channels === 4 ? src[p * 4 + 3]! * scale : 255;
    }
    out.set([r, g, b, a], p * 4);
  }
  return { width, height, rgba: out };
}

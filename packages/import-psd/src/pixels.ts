import type { PixelData } from 'ag-psd';

export interface Rgba8 {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Normalizes 8/16/32-bit ag-psd pixel data to 8-bit RGBA. */
export function toRgba8(px: PixelData): Rgba8 {
  const { width, height, data } = px;
  if (data instanceof Uint8ClampedArray) return { width, height, data };
  if (data instanceof Uint8Array) return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) };
  const out = new Uint8ClampedArray(width * height * 4);
  if (data instanceof Uint16Array) {
    for (let i = 0; i < out.length; i++) out[i] = data[i]! / 257;
  } else {
    // Float32 is linear-light in Photoshop 32-bit documents; apply sRGB gamma to color channels.
    for (let i = 0; i < out.length; i++) {
      const v = data[i]!;
      out[i] = (i & 3) === 3 ? v * 255 : srgbEncode(v) * 255;
    }
  }
  return { width, height, data: out };
}

function srgbEncode(u: number): number {
  const c = Math.min(1, Math.max(0, u));
  return c > 0.0031308 ? 1.055 * c ** (1 / 2.4) - 0.055 : 12.92 * c;
}

/**
 * Converts a grayscale layer mask (gray replicated in RGB) to an alpha mask image
 * (white, alpha = mask value), optionally applying Photoshop mask density.
 */
export function maskToAlpha(mask: Rgba8, density = 1): Rgba8 {
  const out = new Uint8ClampedArray(mask.data.length);
  for (let i = 0; i < out.length; i += 4) {
    const v = mask.data[i]!;
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    // density < 1 lifts black toward white: visible = 1 - density * (1 - v)
    out[i + 3] = 255 - density * (255 - v);
  }
  return { width: mask.width, height: mask.height, data: out };
}

/** Returns the bounding box of non-transparent pixels, or undefined if fully transparent. */
export function opaqueBounds(img: Rgba8): { left: number; top: number; right: number; bottom: number } | undefined {
  const { width, height, data } = img;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! > 0) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  return right < 0 ? undefined : { left, top, right: right + 1, bottom: bottom + 1 };
}

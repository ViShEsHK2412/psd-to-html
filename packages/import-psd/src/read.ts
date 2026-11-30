import { initializeCanvas, readPsd as agReadPsd, type Psd, type ReadOptions } from 'ag-psd';

let canvasReady = false;

/**
 * ag-psd allocates pixel buffers through `createImageData`, which needs a DOM canvas.
 * Outside the browser (Node, workers without OffscreenCanvas) we install a plain-array
 * implementation. We always read with `useImageData: true`, so no real canvas is needed.
 */
function ensureCanvas(): void {
  if (canvasReady) return;
  canvasReady = true;
  const hasDom = typeof document !== 'undefined' && typeof document.createElement === 'function';
  const hasOffscreen = typeof OffscreenCanvas !== 'undefined';
  if (hasDom || hasOffscreen) {
    if (!hasDom && hasOffscreen) {
      initializeCanvas(
        (w, h) => new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement,
        (w, h) => new ImageData(w, h),
      );
    }
    return;
  }
  initializeCanvas(
    () => {
      throw new Error('Canvas is not available in this environment');
    },
    (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }) as unknown as ImageData,
  );
}

export interface ReadPsdOptions {
  /** skip all pixel data (structure only — much faster) */
  structureOnly?: boolean;
  /** max decoded bitmap memory in bytes (default 1 GB) */
  memoryLimit?: number;
}

/** Maximum document dimension we accept, to protect against malicious files. */
export const MAX_DIMENSION = 30000;

export function readPsdBytes(bytes: ArrayBuffer | Uint8Array, opts: ReadPsdOptions = {}): Psd {
  ensureCanvas();
  const options: ReadOptions = {
    useImageData: true,
    skipThumbnail: true,
    skipLinkedFilesData: false,
    totalMemoryLimit: opts.memoryLimit ?? 1024 * 1024 * 1024,
    ...(opts.structureOnly ? { skipLayerImageData: true, skipCompositeImageData: true } : {}),
  };
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const psd = agReadPsd(input, options);
  if (psd.width > MAX_DIMENSION || psd.height > MAX_DIMENSION) {
    throw new Error(`PSD is too large (${psd.width}×${psd.height}); max ${MAX_DIMENSION}px per side`);
  }
  return psd;
}

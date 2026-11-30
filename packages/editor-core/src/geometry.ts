/**
 * Pure geometry for direct manipulation: resizing from a handle and snapping a moving rectangle
 * to guide lines (document edges, centers, other layers). All values are in document pixels.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Resize handle: which edges move. */
export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * New rectangle after dragging `handle` by (dx, dy).
 * - Edges never cross: width/height stay ≥ `min`, the opposite edge stays put.
 * - `keepAspect` (Shift on a corner) preserves the starting aspect ratio, driven by the larger change.
 */
export function resizeRect(start: Rect, handle: Handle, dx: number, dy: number, opts: { keepAspect?: boolean; min?: number } = {}): Rect {
  const min = opts.min ?? 1;
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');

  let width = start.width + (east ? dx : west ? -dx : 0);
  let height = start.height + (south ? dy : north ? -dy : 0);

  if (opts.keepAspect && (east || west) && (north || south) && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height;
    if (Math.abs(width / start.width) >= Math.abs(height / start.height)) height = width / ratio;
    else width = height * ratio;
  }

  width = Math.max(min, width);
  height = Math.max(min, height);
  return {
    x: west ? start.x + start.width - width : start.x,
    y: north ? start.y + start.height - height : start.y,
    width,
    height,
  };
}

export interface SnapResult {
  /** correction to add to the proposed position */
  dx: number;
  dy: number;
  /** guide lines to draw (document coordinates) */
  guides: { x: number[]; y: number[] };
}

/**
 * Snaps a rectangle's left/center/right and top/middle/bottom to the nearest target lines within
 * `threshold`. Each axis snaps independently to its single closest target.
 */
export function snapRect(rect: Rect, targets: { x: number[]; y: number[] }, threshold: number): SnapResult {
  const axis = (positions: number[], lines: number[]) => {
    let best: { delta: number; line: number } | undefined;
    for (const p of positions)
      for (const line of lines) {
        const delta = line - p;
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, line };
      }
    return best;
  };
  const sx = axis([rect.x, rect.x + rect.width / 2, rect.x + rect.width], targets.x);
  const sy = axis([rect.y, rect.y + rect.height / 2, rect.y + rect.height], targets.y);

  const dx = sx?.delta ?? 0;
  const dy = sy?.delta ?? 0;
  // Draw every guide the snapped rectangle now touches (e.g. left edge and center both aligned).
  const snapped = { x: rect.x + dx, y: rect.y + dy, width: rect.width, height: rect.height };
  const touching = (positions: number[], lines: number[]) =>
    [...new Set(lines.filter((l) => positions.some((p) => Math.abs(p - l) < 0.01)))];
  return {
    dx,
    dy,
    guides: {
      x: sx ? touching([snapped.x, snapped.x + snapped.width / 2, snapped.x + snapped.width], targets.x) : [],
      y: sy ? touching([snapped.y, snapped.y + snapped.height / 2, snapped.y + snapped.height], targets.y) : [],
    },
  };
}

/** Snap lines for a document and a set of other layer rectangles. */
export function snapTargets(doc: { width: number; height: number }, others: Rect[]): { x: number[]; y: number[] } {
  const x = [0, doc.width / 2, doc.width];
  const y = [0, doc.height / 2, doc.height];
  for (const r of others) {
    x.push(r.x, r.x + r.width / 2, r.x + r.width);
    y.push(r.y, r.y + r.height / 2, r.y + r.height);
  }
  return { x, y };
}

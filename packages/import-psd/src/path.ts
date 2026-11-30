import type { BezierPath } from 'ag-psd';
import { round } from '@psdc/model';

export interface PathConversion {
  /** SVG path data, translated by (-offsetX, -offsetY) */
  d: string;
  fillRule: 'nonzero' | 'evenodd';
  /** true if subpaths use boolean operations other than combine (approximated by fill rule) */
  usesBooleanOps: boolean;
}

const n = (v: number) => round(v, 2);

/**
 * Converts Photoshop bezier paths (document pixel coordinates) to SVG path data.
 *
 * Each knot is [precedingCtrlX, precedingCtrlY, anchorX, anchorY, leavingCtrlX, leavingCtrlY].
 * Boolean operations (subtract/intersect/exclude) are not computed; subtract and exclude are
 * approximated with the even-odd fill rule, which is exact for non-overlapping holes.
 */
export function bezierPathsToSvg(paths: BezierPath[], offsetX = 0, offsetY = 0): PathConversion {
  const parts: string[] = [];
  let usesBooleanOps = false;
  let evenOdd = false;

  for (const path of paths) {
    const knots = path.knots;
    if (!knots.length) continue;
    if (path.fillRule === 'even-odd') evenOdd = true;
    if (path.operation && path.operation !== 'combine') {
      usesBooleanOps = true;
      if (path.operation === 'subtract' || path.operation === 'exclude') evenOdd = true;
    }
    const pt = (k: number, i: number) => [knots[k]!.points[i]! - offsetX, knots[k]!.points[i + 1]! - offsetY] as const;
    const [sx, sy] = pt(0, 2);
    let d = `M${n(sx)} ${n(sy)}`;
    const segs = path.open ? knots.length - 1 : knots.length;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % knots.length;
      const [c1x, c1y] = pt(i, 4);
      const [c2x, c2y] = pt(j, 0);
      const [ax, ay] = pt(j, 2);
      const [px, py] = pt(i, 2);
      const straight = c1x === px && c1y === py && c2x === ax && c2y === ay;
      d += straight ? `L${n(ax)} ${n(ay)}` : `C${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(ax)} ${n(ay)}`;
    }
    if (!path.open) d += 'Z';
    parts.push(d);
  }

  return { d: parts.join(''), fillRule: evenOdd ? 'evenodd' : 'nonzero', usesBooleanOps };
}

/** Bounding box of path anchor + control points (control points make it a slight over-estimate). */
export function pathBounds(paths: BezierPath[]): { left: number; top: number; right: number; bottom: number } | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of paths)
    for (const k of p.knots)
      for (let i = 0; i < 6; i += 2) {
        left = Math.min(left, k.points[i]!);
        right = Math.max(right, k.points[i]!);
        top = Math.min(top, k.points[i + 1]!);
        bottom = Math.max(bottom, k.points[i + 1]!);
      }
  return Number.isFinite(left) ? { left, top, right, bottom } : undefined;
}

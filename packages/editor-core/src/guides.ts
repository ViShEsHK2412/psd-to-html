/**
 * Rulers, guides, grid and smart spacing (Phase 8.6), Photoshop's View → Rulers / Guides / Grid /
 * Snap. Pure geometry in document pixels; the canvas draws and edits them.
 */
import type { Rect } from './geometry.ts';

export type RulerUnit = 'px' | 'mm' | 'in' | '%';

/** Document px → a ruler unit. `length` is the document's size on that axis (for %). */
export function toUnit(px: number, unit: RulerUnit, ppi: number, length: number): number {
  switch (unit) {
    case 'px':
      return px;
    case 'in':
      return px / ppi;
    case 'mm':
      return (px / ppi) * 25.4;
    case '%':
      return (px / length) * 100;
  }
}

/** A ruler unit → document px. */
export function fromUnit(value: number, unit: RulerUnit, ppi: number, length: number): number {
  switch (unit) {
    case 'px':
      return value;
    case 'in':
      return value * ppi;
    case 'mm':
      return (value / 25.4) * ppi;
    case '%':
      return (value / 100) * length;
  }
}

/** A value in a unit, for labels: "120", "12.5 mm", "2.25 in", "50%". */
export function formatUnit(value: number, unit: RulerUnit): string {
  const r = Math.round(value * 100) / 100;
  return unit === 'px' ? String(r) : unit === '%' ? `${r}%` : `${r} ${unit}`;
}

export interface RulerScale {
  /** distance between labelled ticks, in document px */
  major: number;
  /** distance between small ticks, in document px */
  minor: number;
  /** the major step in the ruler's unit (for labels) */
  majorInUnit: number;
}

/**
 * Tick spacing for a ruler: labelled ticks at a 1-2-5 step of the unit at least `minMajor` screen
 * px apart, small ticks at a subdivision of it at least `minMinor` apart.
 */
export function rulerScale(scale: number, unit: RulerUnit, ppi: number, length: number, minMajor = 64, minMinor = 6): RulerScale {
  const unitPx = fromUnit(1, unit, ppi, length); // document px per unit
  let majorInUnit = 1;
  for (let exp = -3; exp < 9; exp++) {
    const found = [1, 2, 5].map((m) => m * 10 ** exp).find((c) => c * unitPx * scale >= minMajor);
    if (found !== undefined) {
      majorInUnit = found;
      break;
    }
  }
  const major = majorInUnit * unitPx;
  const lead = Math.round(majorInUnit / 10 ** Math.floor(Math.log10(majorInUnit) + 1e-9));
  const divisions = (lead === 2 ? [4, 2] : lead === 5 ? [5] : [10, 5, 2]).find((d) => (major / d) * scale >= minMinor) ?? 1;
  return { major, minor: major / divisions, majorInUnit };
}

export interface Guides {
  /** vertical guides: x positions, document px */
  x: number[];
  /** horizontal guides: y positions, document px */
  y: number[];
  locked?: boolean;
}

/** Guides sorted, deduplicated (to 1/100 px). */
export function normalizeGuides(g: Guides): Guides {
  const clean = (v: number[]) => [...new Set(v.filter(Number.isFinite).map((p) => Math.round(p * 100) / 100))].sort((a, b) => a - b);
  return { ...g, x: clean(g.x), y: clean(g.y) };
}

export interface GuideLayoutOptions {
  columns?: { count: number; /** px; omitted: fill */ width?: number; gutter: number };
  rows?: { count: number; /** px; omitted: fill */ height?: number; gutter: number };
  margin?: { top: number; left: number; bottom: number; right: number };
  /** centre fixed-width columns (and rows) in the area inside the margins */
  center?: boolean;
}

/**
 * Photoshop's New Guide Layout: margin guides, then each column's left and right edge (each row's top
 * and bottom). Columns without a width share the area inside the margins.
 */
export function guideLayout(doc: { width: number; height: number }, o: GuideLayoutOptions): Guides {
  const m = o.margin ?? { top: 0, left: 0, bottom: 0, right: 0 };
  // margin edges, then every column's edges (edges on the canvas border are dropped below)
  const axis = (start: number, end: number, spec?: { count: number; size?: number; gutter: number }) => {
    const out = [start, end];
    if (!spec || spec.count < 1) return out;
    const area = end - start;
    const size = spec.size && spec.size > 0 ? spec.size : (area - spec.gutter * (spec.count - 1)) / spec.count;
    const total = size * spec.count + spec.gutter * (spec.count - 1);
    let at = start + (o.center && spec.size ? (area - total) / 2 : 0);
    for (let i = 0; i < spec.count; i++) {
      out.push(at, at + size);
      at += size + spec.gutter;
    }
    return out;
  };
  const inside = (v: number[], len: number) => v.filter((p) => p > 0 && p < len);
  return normalizeGuides({
    x: inside(axis(m.left, doc.width - m.right, o.columns && { count: o.columns.count, size: o.columns.width, gutter: o.columns.gutter }), doc.width),
    y: inside(axis(m.top, doc.height - m.bottom, o.rows && { count: o.rows.count, size: o.rows.height, gutter: o.rows.gutter }), doc.height),
  });
}

export interface GridSettings {
  /** gridline every … document px */
  size: number;
  /** finer lines between gridlines */
  subdivisions: number;
}

export const DEFAULT_GRID: GridSettings = { size: 64, subdivisions: 4 };

/** Grid positions (major and subdivision lines) across [0, length]. */
export function gridLines(length: number, grid: GridSettings): number[] {
  const step = grid.size / Math.max(1, Math.round(grid.subdivisions));
  if (!(step > 0)) return [];
  const out: number[] = [];
  for (let i = 0, p = 0; p <= length + 1e-6 && i < 20000; i++, p = i * step) out.push(Math.round(p * 1000) / 1000);
  return out;
}

export interface SpacingMark {
  axis: 'x' | 'y';
  /** where the gap starts and ends on its axis, document px */
  from: number;
  to: number;
  /** where the mark sits across the axis */
  at: number;
}

/**
 * Smart spacing (Photoshop / Figma): when the moving rectangle sits between two neighbours on an
 * axis, snap it so both gaps are equal. Returns the correction and the two gap marks.
 */
export function equalSpacing(rect: Rect, others: Rect[], threshold: number): { dx: number; dy: number; marks: SpacingMark[] } {
  const marks: SpacingMark[] = [];
  const solve = (axis: 'x' | 'y') => {
    const pos = axis === 'x' ? 'x' : 'y';
    const size = axis === 'x' ? 'width' : 'height';
    const cpos = axis === 'x' ? 'y' : 'x';
    const csize = axis === 'x' ? 'height' : 'width';
    const across = others.filter((o) => o[cpos] < rect[cpos] + rect[csize] && o[cpos] + o[csize] > rect[cpos]);
    const before = across.filter((o) => o[pos] + o[size] <= rect[pos] + threshold).sort((a, b) => b[pos] + b[size] - (a[pos] + a[size]))[0];
    const after = across.filter((o) => o[pos] >= rect[pos] + rect[size] - threshold).sort((a, b) => a[pos] - b[pos])[0];
    if (!before || !after) return 0;
    const g1 = rect[pos] - (before[pos] + before[size]);
    const g2 = after[pos] - (rect[pos] + rect[size]);
    const d = (g2 - g1) / 2;
    if (Math.abs(d) > threshold || g1 + d <= 0) return 0;
    const lo = Math.max(rect[cpos], before[cpos], after[cpos]);
    const hi = Math.min(rect[cpos] + rect[csize], before[cpos] + before[csize], after[cpos] + after[csize]);
    const at = hi > lo ? (lo + hi) / 2 : rect[cpos] + rect[csize] / 2;
    marks.push({ axis, from: before[pos] + before[size], to: rect[pos] + d, at }, { axis, from: rect[pos] + rect[size] + d, to: after[pos], at });
    return d;
  };
  const dx = solve('x');
  const dy = solve('y');
  return { dx, dy, marks };
}

import { describe, expect, it } from 'vitest';
import { equalSpacing, fromUnit, gridLines, guideLayout, normalizeGuides, rulerScale, toUnit } from '../src/index.ts';

describe('units', () => {
  it('converts px to mm, in and % and back', () => {
    expect(toUnit(300, 'in', 300, 1000)).toBe(1);
    expect(toUnit(2480, 'mm', 300, 2480)).toBeCloseTo(209.97, 2); // A4 width at 300 ppi
    expect(toUnit(250, '%', 72, 1000)).toBe(25);
    for (const u of ['px', 'mm', 'in', '%'] as const) expect(fromUnit(toUnit(123.4, u, 150, 800), u, 150, 800)).toBeCloseTo(123.4, 9);
  });
});

describe('rulerScale', () => {
  it('labels at a 1-2-5 step at least 64 screen px apart, with readable small ticks', () => {
    expect(rulerScale(1, 'px', 72, 1000)).toEqual({ major: 100, minor: 10, majorInUnit: 100 });
    expect(rulerScale(0.1, 'px', 72, 1000)).toMatchObject({ major: 1000, majorInUnit: 1000 });
    const z = rulerScale(8, 'px', 72, 1000); // zoomed in: every 10 px
    expect(z.majorInUnit).toBe(10);
    expect(z.minor * 8).toBeGreaterThanOrEqual(6);
    const mm = rulerScale(0.5, 'mm', 300, 2480); // A4 at 50%
    expect(mm.majorInUnit).toBe(20);
    expect(mm.major).toBeCloseTo((20 / 25.4) * 300, 6);
    expect(rulerScale(0.2, '%', 72, 1000).majorInUnit).toBe(50);
  });
});

describe('guides', () => {
  it('normalizes: sorted, unique to 1/100 px', () => {
    expect(normalizeGuides({ x: [30, 10, 10.001, 20], y: [5, Number.NaN] })).toEqual({ x: [10, 20, 30], y: [5] });
  });

  it('builds Photoshop guide layouts: margins, filled columns, fixed centred columns, rows', () => {
    // 12 columns, 20 px gutter, 40 px margins on a 1440 page
    const g = guideLayout({ width: 1440, height: 900 }, { columns: { count: 12, gutter: 20 }, margin: { top: 0, left: 40, bottom: 0, right: 40 } });
    expect(g.x[0]).toBe(40);
    expect(g.x.at(-1)).toBe(1400);
    expect(g.x).toHaveLength(24); // both edges of every column (the outer ones are the margins)
    const col = (1360 - 11 * 20) / 12;
    expect(g.x[1]).toBeCloseTo(40 + col, 2);
    expect(g.x[2]).toBeCloseTo(40 + col + 20, 2);
    expect(g.y).toEqual([]);
    // fixed-width columns, centred
    const c = guideLayout({ width: 1000, height: 500 }, { columns: { count: 2, width: 300, gutter: 100 }, center: true });
    expect(c.x).toEqual([150, 450, 550, 850]);
    // rows with margins
    const r = guideLayout({ width: 100, height: 300 }, { rows: { count: 2, gutter: 20 }, margin: { top: 10, left: 0, bottom: 10, right: 0 } });
    expect(r.y).toEqual([10, 140, 160, 290]);
  });

  it('lists grid lines with subdivisions', () => {
    expect(gridLines(100, { size: 50, subdivisions: 2 })).toEqual([0, 25, 50, 75, 100]);
    expect(gridLines(10, { size: 0, subdivisions: 1 })).toEqual([]);
  });
});

describe('equalSpacing', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };
  const c = { x: 400, y: 0, width: 100, height: 100 };
  it('centres a box between its neighbours and marks both gaps', () => {
    const r = equalSpacing({ x: 197, y: 10, width: 100, height: 50 }, [a, c], 5);
    expect(r.dx).toBe(3); // gaps 97 and 103 → 100 and 100
    expect(r.dy).toBe(0);
    expect(r.marks).toEqual([
      { axis: 'x', from: 100, to: 200, at: 35 },
      { axis: 'x', from: 300, to: 400, at: 35 },
    ]);
  });
  it('does nothing when the gaps are too different, or a side has no neighbour', () => {
    expect(equalSpacing({ x: 150, y: 0, width: 100, height: 100 }, [a, c], 5)).toEqual({ dx: 0, dy: 0, marks: [] });
    expect(equalSpacing({ x: 200, y: 0, width: 100, height: 100 }, [a], 5).marks).toEqual([]);
    expect(equalSpacing({ x: 200, y: 500, width: 100, height: 100 }, [a, c], 5).marks).toEqual([]); // not beside them
  });
});

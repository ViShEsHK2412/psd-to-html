import { describe, expect, it } from 'vitest';
import { resizeRect, snapRect, snapTargets } from '../src/index.ts';

const r = { x: 100, y: 100, width: 200, height: 100 };

describe('resizeRect', () => {
  it('moves only the dragged edges', () => {
    expect(resizeRect(r, 'e', 50, 999)).toEqual({ x: 100, y: 100, width: 250, height: 100 });
    expect(resizeRect(r, 's', 999, 20)).toEqual({ x: 100, y: 100, width: 200, height: 120 });
    expect(resizeRect(r, 'w', 30, 0)).toEqual({ x: 130, y: 100, width: 170, height: 100 });
    expect(resizeRect(r, 'nw', -10, -20)).toEqual({ x: 90, y: 80, width: 210, height: 120 });
  });

  it('never lets edges cross', () => {
    expect(resizeRect(r, 'w', 500, 0)).toEqual({ x: 299, y: 100, width: 1, height: 100 });
    expect(resizeRect(r, 'n', 0, 500, { min: 4 })).toEqual({ x: 100, y: 196, width: 200, height: 4 });
  });

  it('keeps the aspect ratio on corners when asked', () => {
    const out = resizeRect(r, 'se', 100, 0, { keepAspect: true });
    expect(out).toEqual({ x: 100, y: 100, width: 300, height: 150 });
    const nw = resizeRect(r, 'nw', 0, -50, { keepAspect: true });
    expect(nw).toEqual({ x: 0, y: 50, width: 300, height: 150 });
  });
});

describe('snapRect', () => {
  const targets = snapTargets({ width: 1000, height: 800 }, [{ x: 600, y: 0, width: 100, height: 100 }]);

  it('snaps the nearest edge or center within the threshold', () => {
    // left edge at 3px → snaps to 0
    expect(snapRect({ x: 3, y: 300, width: 50, height: 50 }, targets, 5)).toMatchObject({ dx: -3, dy: 0, guides: { x: [0], y: [] } });
    // center at 498 → snaps to document center 500
    const c = snapRect({ x: 448, y: 377, width: 100, height: 50 }, targets, 5);
    expect(c).toMatchObject({ dx: 2, dy: -2 });
    expect(c.guides.x).toContain(500);
    expect(c.guides.y).toContain(400);
  });

  it('snaps to other layers and ignores far targets', () => {
    expect(snapRect({ x: 597, y: 300, width: 50, height: 50 }, targets, 5).dx).toBe(3); // left → other's left (600)
    expect(snapRect({ x: 300, y: 300, width: 50, height: 50 }, targets, 5)).toMatchObject({ dx: 0, dy: 0, guides: { x: [], y: [] } });
  });
});

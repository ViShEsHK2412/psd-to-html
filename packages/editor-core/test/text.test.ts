import { describe, expect, it } from 'vitest';
import type { TextRun } from '@psdc/model';
import { restyleRuns } from '../src/index.ts';

const run = (start: number, end: number, fontSize: number): TextRun => ({ start, end, fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal', fontSize } as TextRun);
const sizes = (r: TextRun[]) => r.map((x) => `${x.start}-${x.end}:${x.fontSize}`).join(' ');

describe('restyleRuns', () => {
  // "Hello world": "Hello " at 10, "world" at 20
  const runs = [run(0, 6, 10), run(6, 11, 20)];
  it('typing inside a run keeps it one run', () => {
    expect(sizes(restyleRuns(runs, 'Hello world', 'Hello brave world'))).toBe('0-12:10 12-17:20');
    expect(sizes(restyleRuns(runs, 'Hello world', 'Hello worlds!'))).toBe('0-6:10 6-13:20');
  });
  it('deleting shrinks and drops runs', () => {
    expect(sizes(restyleRuns(runs, 'Hello world', 'Hello '))).toBe('0-6:10');
    expect(sizes(restyleRuns(runs, 'Hello world', 'world'))).toBe('0-5:20');
  });
  it('replacing a selection takes the style before it; at the start, the style after', () => {
    expect(sizes(restyleRuns(runs, 'Hello world', 'Hey world'))).toBe('0-4:10 4-9:20');
    expect(sizes(restyleRuns(runs, 'Hello world', '>>Hello world'))).toBe('0-8:10 8-13:20');
  });
  it('an empty result keeps one empty run (the style survives)', () => {
    expect(sizes(restyleRuns(runs, 'Hello world', ''))).toBe('0-0:10');
  });
});

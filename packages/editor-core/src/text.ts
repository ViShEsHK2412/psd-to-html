/**
 * Replacing a text layer's characters while keeping its styling.
 *
 * The old and new strings share a prefix and a suffix; everything in them keeps its run (its font,
 * size, colour…). Inserted characters take the style of the character before them (the one after,
 * at the very start), as typing does in any editor. Runs that lose all their characters disappear;
 * neighbouring characters with the same source run stay one run.
 */
import type { TextRun } from '@psdc/model';

export function restyleRuns(runs: readonly TextRun[], before: string, after: string): TextRun[] {
  if (!runs.length) return [];
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p++;
  let s = 0;
  while (s < max - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const runAt = (i: number) => {
    const k = runs.findIndex((r) => i >= r.start && i < r.end);
    return k >= 0 ? k : i < (runs[0]?.start ?? 0) ? 0 : runs.length - 1;
  };
  const insertedFrom = p > 0 ? runAt(p - 1) : runAt(before.length - s); // the character before, else after
  const source = (j: number) => (j < p ? runAt(j) : j >= after.length - s ? runAt(j - after.length + before.length) : insertedFrom);
  const out: TextRun[] = [];
  for (let j = 0; j < after.length; j++) {
    const k = source(j);
    const last = out[out.length - 1];
    if (last && (last as TextRun & { __k?: number }).__k === k && last.end === j) last.end = j + 1;
    else out.push(Object.assign({ ...runs[k]!, start: j, end: j + 1 }, { __k: k }));
  }
  if (!out.length) out.push({ ...runs[0]!, start: 0, end: 0 });
  return out.map(({ __k, ...r }: TextRun & { __k?: number }) => r as TextRun);
}

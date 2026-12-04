/**
 * Loop guard: instruments `for` / `while` / `do…while` loops so an endless loop throws instead of
 * freezing the sketch (CodePen / JS Bin "loop protection", rebuilt on the Lezer parser).
 *
 * Why it matters even with the watchdog: Chromium does not kill a renderer process that is stuck
 * in a loop when its iframe is removed, and reuses that process for the next same-site preview,
 * so a hang would block every later run. Prevention keeps the process healthy.
 *
 * - The check costs one increment per iteration and one clock read per 1,024 iterations.
 * - A loop is stopped once it has run for `limitMs` (default 1 s, well under the host watchdog) in one go; the error names the
 *   loop's line. Add the comment `// psdc-noprotect` anywhere to opt out (long, legitimate loops).
 * - Edits never add line breaks, so error line numbers still match the user's code.
 * - Code that doesn't parse is returned unchanged (the runtime then reports the syntax error).
 */
import { parser } from '@lezer/javascript';
import type { SyntaxNode } from '@lezer/common';

export const NO_PROTECT = 'psdc-noprotect';
const LOOPS = new Set(['ForStatement', 'WhileStatement', 'DoStatement']);

export interface GuardResult {
  code: string;
  loops: number;
  /** false when the code has syntax errors (returned unchanged) or opted out */
  guarded: boolean;
}

export function guardLoops(code: string, limitMs = 1000): GuardResult {
  if (code.includes(NO_PROTECT)) return { code, loops: 0, guarded: false };
  const tree = parser.parse(code);
  let broken = false;
  const loops: SyntaxNode[] = [];
  tree.iterate({
    enter: (n) => {
      if (n.type.isError) broken = true;
      if (LOOPS.has(n.name)) loops.push(n.node);
    },
  });
  if (broken) return { code, loops: 0, guarded: false };
  if (!loops.length) return { code, loops: 0, guarded: true };

  const edits: { at: number; text: string; order: number }[] = [];
  let order = 0;
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) starts.push(i + 1);
  const lineAt = (pos: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  loops.forEach((loop, i) => {
    const body = loopBody(loop);
    if (!body) return;
    const target = loop.parent?.name === 'LabeledStatement' ? loop.parent : loop;
    const g = `__psdcG${i}`;
    const t = `__psdcT${i}`;
    // Real time (the sketch's performance.now() is its virtual clock, which stands still within a frame).
    const now = `(typeof __psdcNow==='function'?__psdcNow():performance.now())`;
    const check = `if((++${g}&1023)===0&&${now}-${t}>${limitMs})__psdcLoop(${lineAt(loop.from)},${limitMs});`;
    edits.push({ at: target.from, text: `{let ${g}=0,${t}=${now};`, order: order++ });
    if (body.name === 'Block') edits.push({ at: body.from + 1, text: check, order: order++ });
    else {
      edits.push({ at: body.from, text: `{${check}`, order: order++ });
      edits.push({ at: body.to, text: '}', order: order++ });
    }
    edits.push({ at: target.to, text: '}', order: order++ });
  });
  // Build the output front to back; at equal positions, closing braces go before openings so
  // that `}` of one statement never lands after `{` of the next.
  edits.sort((a, b) => a.at - b.at || rank(a.text) - rank(b.text) || a.order - b.order);
  let out = '';
  let pos = 0;
  for (const e of edits) {
    out += code.slice(pos, e.at) + e.text;
    pos = e.at;
  }
  out += code.slice(pos);
  return { code: out, loops: loops.length, guarded: true };
}

const rank = (text: string) => (text === '}' ? 0 : 1);

function loopBody(loop: SyntaxNode): SyntaxNode | undefined {
  if (loop.name === 'DoStatement') {
    // do <body> while (…)
    const kw = loop.firstChild;
    return kw?.nextSibling ?? undefined;
  }
  // for (…) <body> / while (…) <body>: the body is the last child
  return loop.lastChild ?? undefined;
}

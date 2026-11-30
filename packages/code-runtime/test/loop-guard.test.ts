import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { parser } from '@lezer/javascript';
import { guardLoops, NO_PROTECT } from '../src/loop-guard.ts';

const parses = (code: string) => {
  let ok = true;
  parser.parse(code).iterate({ enter: (n) => void (n.type.isError && (ok = false)) });
  return ok;
};

/** Runs code with a fake clock that advances 1 ms per read, so a guarded endless loop trips fast. */
function exec(code: string, limitMs = 50): { result: unknown; error?: Error & { psdcLine?: number } } {
  let now = 0;
  const ctx: Record<string, unknown> = {
    performance: { now: () => (now += 1) },
    __psdcLoop: (line: number) => {
      const e = new Error(`loop at ${line}`) as Error & { psdcLine?: number };
      e.psdcLine = line;
      throw e;
    },
    result: undefined,
  };
  try {
    runInNewContext(guardLoops(code, limitMs).code, ctx);
    return { result: ctx.result };
  } catch (error) {
    return { result: ctx.result, error: error as Error };
  }
}

describe('loop guard', () => {
  const samples: Record<string, string> = {
    for: 'let s = 0; for (let i = 0; i < 10; i++) { s += i; } result = s;',
    noBraces: 'let s = 0; for (let i = 0; i < 10; i++) s += i; result = s;',
    while: 'let i = 0; while (i < 5) i++; result = i;',
    doWhile: 'let i = 0; do { i++; } while (i < 7); result = i;',
    doNoBraces: 'let i = 0; do i++; while (i < 3); result = i;',
    forOf: 'let s = 0; for (const v of [1, 2, 3]) s += v; result = s;',
    forIn: 'let k = ""; for (const key in { a: 1, b: 2 }) k += key; result = k;',
    labeled: 'let n = 0; outer: for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) { if (j === 2) continue outer; n++; } } result = n;',
    labeledBreak: 'let n = 0; a: while (true) { n++; if (n > 3) break a; } result = n;',
    nested: 'let n = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) while (false) {} n = 16; result = n;',
    elseFor: 'let n = 0; if (false) n = -1; else for (let i = 0; i < 3; i++) n++; result = n;',
    adjacent: 'let n = 0;for(let i=0;i<2;i++)n++;while(n<5)n++;result=n;',
    inFunctions: 'function f(a) { let s = 0; for (const x of a) s += x; return s; } const g = (n) => { let c = 0; while (c < n) c++; return c; }; result = f([1, 2]) + g(3);',
    stringsAndComments: 'const s = "for (;;) {}"; /* while(true) */ const t = `while ${1}`; result = s.length + t.length; // for(;;)',
    regex: 'const r = /for\\(;;\\)/; result = r.test("for(;;)");',
  };

  for (const [name, code] of Object.entries(samples)) {
    it(`keeps behaviour and validity: ${name}`, () => {
      const out = guardLoops(code);
      expect(parses(out.code)).toBe(true);
      expect(out.code.split('\n').length).toBe(code.split('\n').length);
      expect(exec(code).result).toEqual(runInNewContext(code + '; result', { result: undefined }));
      expect(exec(code).error).toBeUndefined();
    });
  }

  it('stops endless loops and reports the loop line', () => {
    const code = 'let x = 0;\n\nwhile (true) {\n  x++;\n}\n';
    const r = exec(code);
    expect(r.error?.psdcLine).toBe(3);
    expect(exec('for (;;) {}').error?.psdcLine).toBe(1);
    expect(exec('let i = 0;\ndo { i--; } while (i < 1);').error?.psdcLine).toBe(2);
    expect(exec('a: for (;;) b: for (;;) {}').error?.psdcLine).toBe(1);
  });

  it('leaves unparseable code and opted-out code unchanged', () => {
    expect(guardLoops('for (;;) {').guarded).toBe(false);
    expect(guardLoops('for (;;) {').code).toBe('for (;;) {');
    const opt = `// ${NO_PROTECT}\nfor (;;) {}`;
    expect(guardLoops(opt).code).toBe(opt);
  });

  it('handles module syntax, classes and async code', () => {
    const code = `import * as THREE from 'three';\nexport class A { async *gen() { for await (const x of src()) yield x; } }\nfor (let i = 0; i < 3; i++) {}\n`;
    const out = guardLoops(code);
    expect(out.loops).toBe(2);
    expect(parses(out.code)).toBe(true);
  });

  it('fuzz: 300 random loop nests stay valid and compute the same result', () => {
    let seed = 42;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const gen = (depth: number): string => {
      if (depth > 3 || rnd(3) === 0) return 'n++;';
      const v = `v${depth}`;
      const body = gen(depth + 1);
      const braced = rnd(2) === 0;
      const b = braced ? `{ ${body} }` : body;
      switch (rnd(4)) {
        case 0: return `for (let ${v} = 0; ${v} < 3; ${v}++) ${b}`;
        case 1: return `{ let ${v} = 0; while (${v}++ < 2) ${b} }`;
        case 2: return `{ let ${v} = 0; do ${braced ? b : `{ ${body} }`} while (++${v} < 2); }`;
        default: return `for (const ${v} of [1, 2]) ${b}`;
      }
    };
    for (let i = 0; i < 300; i++) {
      const code = `let n = 0;\n${gen(0)}\n${gen(0)}\nresult = n;`;
      const out = guardLoops(code);
      expect(parses(out.code), code).toBe(true);
      expect(exec(code).result, code).toBe(runInNewContext(code + '; result', { result: undefined }));
    }
  });

  it('is fast on large sketches (5,000 loops in ~200 KB)', () => {
    const code = Array.from({ length: 5000 }, (_, i) => `for (let i${i} = 0; i${i} < 2; i${i}++) { x += i${i}; }`).join('\n');
    const t = performance.now();
    const out = guardLoops(`let x = 0;\n${code}`);
    expect(out.loops).toBe(5000);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

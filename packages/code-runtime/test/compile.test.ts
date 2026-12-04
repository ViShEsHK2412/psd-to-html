import { describe, expect, it } from 'vitest';
import { compileSketch, compileSource, languageOf } from '../src/compile.ts';

describe('compileSketch', () => {
  it('strips TypeScript and keeps every line where it was', () => {
    const src = 'interface P { x: number }\nconst a: P = { x: 1 };\nfunction f<T>(v: T): T { return v; }\nthrow new Error(String(f(a.x)));';
    const out = compileSource(src, 'ts');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out.split('\n')[3]).toContain('throw new Error');
    expect(out).not.toContain(': number');
  });

  it('compiles JSX with the automatic React runtime', () => {
    const out = compileSource('const el = <mesh position={[0, 1, 0]}><boxGeometry /></mesh>;', 'jsx');
    expect(out).toMatch(/from ['"]react\/jsx-runtime['"]/);
    expect(out).not.toContain('<mesh');
  });

  it('links relative imports between files (with or without extension, nested, ../)', () => {
    const c = compileSketch({
      code: "import { a } from './a';\nimport b from './lib/b.ts';\nexport * from './a.js';\nconst c = await import('./lib/b');\nimport three from 'three';",
      files: { 'a.js': 'export const a = 1;', 'lib/b.ts': "import { a } from '../a.js';\nconst n: number = a;\nexport default n;" },
    });
    expect(c.code).toContain("from '@psdc-file/a.js'");
    expect(c.code).toContain("from '@psdc-file/lib/b.ts'");
    expect(c.code).toContain("import('@psdc-file/lib/b.ts')");
    expect(c.code).toContain("from 'three'"); // libraries untouched
    expect(c.files['@psdc-file/lib/b.ts']).toContain("from '@psdc-file/a.js'");
    expect(c.files['@psdc-file/lib/b.ts']).not.toContain(': number');
  });

  it('reports syntax errors with their line', () => {
    expect(() => compileSource('const a: number = 1;\nconst = ;', 'ts')).toThrow(/2:/);
    expect(languageOf('x/y.tsx')).toBe('tsx');
    expect(languageOf('noise.glsl')).toBe('js');
  });
});

/**
 * Complexity tests: every stress scenario at a reduced size, checked for correctness.
 * The full-size runs (with timing and memory) are `npm run stress`.
 */
import { describe, expect, it } from 'vitest';
import { importPsd } from '@psdc/import-psd';
import { exportProject, type ReportEntry } from '@psdc/emit-web';
import type { TextNode } from '@psdc/model';
import { writeFixture } from '../fixtures/build.ts';
import { checkOutput } from './checks.ts';
import { SCENARIOS } from './scenarios.ts';

const SMALL: Record<string, number> = {
  'many-layers': 300,
  'deep-nesting': 40,
  'complex-text': 120,
  'effect-heavy': 30,
  'blend-stack': 30,
  'edge-cases': 1,
  'huge-canvas': 600,
};

function run(name: string) {
  const scenario = SCENARIOS.find((s) => s.name === name)!;
  const doc = importPsd(writeFixture(scenario.build(SMALL[name]!)), { fileName: `${name}.psd` });
  const project = exportProject(doc);
  return { doc, project, entry: (layer: string) => project.result.report.entries.find((e: ReportEntry) => e.name === layer)! };
}

// Full-pipeline runs with PNG encoding of large textures: allow realistic time.
describe('complexity scenarios', { timeout: 60_000 }, () => {
  for (const s of SCENARIOS) {
    it(`${s.name}: produces a valid, self-consistent export`, () => {
      const { doc, project } = run(s.name);
      expect(checkOutput(doc, project)).toEqual([]);
    });
  }

  it('many-layers: keeps every layer, in order', () => {
    const { doc, project } = run('many-layers');
    expect(Object.keys(doc.nodes)).toHaveLength(301);
    expect(project.result.report.counts.native + project.result.report.counts.raster).toBe(300);
  });

  it('deep-nesting: preserves the full group hierarchy', () => {
    const { doc } = run('deep-nesting');
    let depth = 0;
    let node = doc.nodes[doc.root]!;
    while (node.type === 'stage' || node.type === 'group') {
      const children = node.children.map((c) => doc.nodes[c]!);
      const group = children.find((c) => c.type === 'group');
      if (!group) break;
      node = group;
      depth++;
    }
    expect(depth).toBe(40);
    // pass-through groups with opacity are flagged (CSS opacity isolates)
    const flagged = Object.values(doc.nodes).filter((n) => n.type === 'group' && n.blendMode === 'pass-through' && n.opacity < 1);
    expect(flagged.length).toBeGreaterThan(0);
  });

  it('complex-text: escapes markup and keeps unicode', () => {
    const { doc, project } = run('complex-text');
    const html = project.files.get('index.html') as string;
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('こんにちは');
    expect(html).toContain('مرحبا');
    expect(html).toContain('😀🎨');
    const box = Object.values(doc.nodes).find((n) => n.name === 'Paragraph Box') as TextNode;
    expect(box.text.runs.length).toBeGreaterThan(20);
    expect(box.text.mode).toBe('box');
    const scaled = Object.values(doc.nodes).find((n) => n.name === 'Scaled 2x') as TextNode;
    expect(scaled.text.runs[0]!.fontSize).toBe(40);
  });

  it('effect-heavy: reports every effect that is not native', () => {
    const { entry } = run('effect-heavy');
    const shape = entry('FX Shape 0');
    expect(shape.reasons).toEqual(expect.arrayContaining(['effect:bevel', 'effect:satin', 'effect:patternOverlay']));
    const pixels = entry('FX Pixels 2');
    expect(pixels.reasons).toEqual(expect.arrayContaining(['fill-opacity-with-effects', 'effect:innerShadow-on-image']));
  });

  it('blend-stack: flags Photoshop-only blend modes and handles masks + clipping', () => {
    const { project, entry } = run('blend-stack');
    expect(entry('Texture 18 (vivid light)').reasons).toContain('blend:vivid-light→overlay');
    expect(entry('Texture 3 (overlay)').reasons).toEqual([]);
    const css = project.files.get('css/composition.css') as string;
    expect(css).toContain('mask-composite: intersect');
  });

  it('edge-cases: survives hostile and degenerate layers', () => {
    const { project, entry } = run('edge-cases');
    expect(entry('Empty Group').category).toBe('native');
    expect(entry('Adjustment').category).toBe('native'); // invert → backdrop-filter: invert(1)
    expect(entry('Pattern Fill').category).toBe('unsupported');
    expect(entry('With Vector Mask').category).toBe('raster');
    const css = project.files.get('css/composition.css') as string;
    expect(css).toContain('clip-path: path(');
    expect(css).not.toContain('</style>');
  });
});

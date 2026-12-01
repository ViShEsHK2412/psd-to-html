import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vendorAll } from '../src/vendor.node.ts';

describe('library vendoring', () => {
  it('bundles every library into one ES module (three stays external)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'psdc-vendor-'));
    const res = await vendorAll(dir);
    console.log(res.map((r) => `${r.specifier}: ${r.error ?? (statSync(r.file!).size / 1024).toFixed(0) + ' KB'}`).join('\n'));
    expect(res.filter((r) => r.error)).toEqual([]);
    const pp = readFileSync(join(dir, 'postprocessing.js'), 'utf8');
    expect(pp).toMatch(/from"three"|from "three"/);
  }, 300_000);
});

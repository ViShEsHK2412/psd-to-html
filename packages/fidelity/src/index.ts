/**
 * Fidelity harness: renders the generated HTML in a real browser and compares it pixel by pixel
 * with Photoshop's own composite stored in the PSD.
 *
 * Uses playwright-core with the locally installed Chrome (channel "chrome") so no browser
 * download is needed. Set PSDC_CHROME to a different executable path if required.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import pixelmatch from 'pixelmatch';
import { decode, encode } from 'fast-png';
import { exportProject, type EmitOptions, type FontMetrics } from '@psdc/emit-web';
import type { Page } from 'playwright-core';
import type { CompositionDocument, ImageAsset } from '@psdc/model';

export interface FidelityOptions {
  /** per-pixel color distance threshold 0–1 (pixelmatch). Default 0.1 */
  threshold?: number;
  emit?: EmitOptions;
  /** wait for web fonts (Google Fonts) before the screenshot. Default true */
  waitForFonts?: boolean;
  /**
   * Emit with each font's real ascent/descent measured in the browser (two passes). Off by default:
   * on the corpus it changes nothing overall (text 96.58% vs 96.62%; the default 0.93/0.24 places
   * Arial within 0.002 em), the remaining text difference being glyph rasterization.
   */
  measureFonts?: boolean;
}

export interface FidelityResult {
  width: number;
  height: number;
  /** pixels that differ beyond the threshold */
  diffPixels: number;
  /** 0–1, share of pixels that match */
  similarity: number;
  /** PNG bytes: the browser render */
  rendered: Uint8Array;
  /** PNG bytes: diff heatmap (red = different) */
  diff: Uint8Array;
}

export async function launchBrowser(): Promise<Browser> {
  const executablePath = process.env.PSDC_CHROME;
  return chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
}

/** Renders the document's HTML in the browser and diffs it against the PSD composite. */
export async function measureFidelity(browser: Browser, doc: CompositionDocument, opts: FidelityOptions = {}): Promise<FidelityResult | undefined> {
  const composite = doc.assets.composite as ImageAsset | undefined;
  if (!composite?.rgba) return undefined;

  const dir = mkdtempSync(join(tmpdir(), 'psdc-fidelity-'));
  const write = (emit: EmitOptions) => {
    const out = exportProject(doc, {
      emit: { ...opts.emit, ...emit, dataAttributes: false },
      page: { head: '<style>html,body{background:transparent!important;display:block!important;min-height:0!important}</style>' },
    });
    for (const [path, content] of out.files) {
      const target = join(dir, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    return out;
  };
  try {
    let { result } = write({});

    const page = await browser.newPage({ viewport: { width: doc.width, height: doc.height }, deviceScaleFactor: 1 });
    try {
      const url = pathToFileURL(join(dir, 'index.html')).href;
      await page.goto(url, { waitUntil: 'load' });
      if (opts.waitForFonts !== false) await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // Text is placed by its baseline, which needs each font's real ascent and descent: measure
      // them in this browser (with the page's web fonts loaded), then emit again with them.
      if (opts.measureFonts === true && Object.keys(result.fonts).length) {
        const metrics = await measureFontMetrics(page, Object.keys(result.fonts));
        ({ result } = write({ fontMetrics: (family) => metrics[family] }));
        await page.goto(url, { waitUntil: 'load' });
        if (opts.waitForFonts !== false) await page.evaluate(() => document.fonts.ready.then(() => undefined));
      }
      const rendered = await page.locator(`.${result.stageClass}`).screenshot({ omitBackground: true, animations: 'disabled' });
      const img = decode(rendered);
      const actual = toRgba8(img.data, img.width, img.height, img.channels);

      const width = Math.min(doc.width, img.width);
      const height = Math.min(doc.height, img.height);
      const expected = crop(composite.rgba, composite.width, width, height);
      const got = crop(actual, img.width, width, height);
      flattenOnWhite(expected);
      flattenOnWhite(got);
      const diff = new Uint8Array(width * height * 4);
      const diffPixels = pixelmatch(expected, got, diff, width, height, { threshold: opts.threshold ?? 0.1, includeAA: false, alpha: 0.2 });
      return {
        width,
        height,
        diffPixels,
        similarity: 1 - diffPixels / (width * height),
        rendered: new Uint8Array(rendered),
        diff: encode({ width, height, data: diff, channels: 4, depth: 8 }),
      };
    } finally {
      await page.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function toRgba8(data: ArrayLike<number>, width: number, height: number, channels: number): Uint8ClampedArray {
  if (channels === 4 && data instanceof Uint8Array) return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    out[i * 4] = data[j]!;
    out[i * 4 + 1] = data[j + (channels >= 3 ? 1 : 0)]!;
    out[i * 4 + 2] = data[j + (channels >= 3 ? 2 : 0)]!;
    out[i * 4 + 3] = channels === 4 || channels === 2 ? data[j + channels - 1]! : 255;
  }
  return out;
}

function crop(src: ArrayLike<number>, srcWidth: number, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * 4; x++) out[y * width * 4 + x] = src[y * srcWidth * 4 + x]!;
  return out;
}

/** Composites onto white so transparent areas compare by visible color, not by hidden RGB. */
function flattenOnWhite(px: Uint8ClampedArray): void {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]! / 255;
    px[i] = px[i]! * a + 255 * (1 - a);
    px[i + 1] = px[i + 1]! * a + 255 * (1 - a);
    px[i + 2] = px[i + 2]! * a + 255 * (1 - a);
    px[i + 3] = 255;
  }
}

/**
 * Each family's ascent and descent (fractions of the font size) as this browser lays text out:
 * the font bounding box of canvas text, which uses the same metrics as CSS line boxes.
 */
export async function measureFontMetrics(page: Page, families: string[]): Promise<Record<string, FontMetrics>> {
  return page.evaluate((list) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const out: Record<string, { ascent: number; descent: number }> = {};
    for (const family of list) {
      ctx.font = `100px "${family.replace(/"/g, '')}"`;
      const m = ctx.measureText('Hg');
      if (m.fontBoundingBoxAscent > 0) out[family] = { ascent: m.fontBoundingBoxAscent / 100, descent: m.fontBoundingBoxDescent / 100 };
    }
    return out;
  }, families);
}

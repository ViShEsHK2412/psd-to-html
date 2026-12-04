/**
 * New-document sizes (Photoshop's New Document presets, trimmed to what this tool is for) and a
 * blank-document builder.
 */
import { appendChild, createDocument, nodeDefaults, type Color, type CompositionDocument, type ShapeNode } from '@psdc/model';

export interface SizePreset {
  id: string;
  label: string;
  group: 'Social' | 'Screen' | 'Print' | 'Device';
  width: number;
  height: number;
  /** print presets: the size they print at */
  detail?: string;
}

export const PRESETS: SizePreset[] = [
  { id: 'square', label: 'Square post', group: 'Social', width: 1080, height: 1080 },
  { id: 'portrait', label: 'Portrait post', group: 'Social', width: 1080, height: 1350 },
  { id: 'story', label: 'Story / Reel', group: 'Social', width: 1080, height: 1920 },
  { id: 'youtube-thumb', label: 'Video thumbnail', group: 'Social', width: 1280, height: 720 },
  { id: 'hd', label: 'Full HD', group: 'Screen', width: 1920, height: 1080 },
  { id: '2k', label: 'QHD', group: 'Screen', width: 2560, height: 1440 },
  { id: '4k', label: '4K UHD', group: 'Screen', width: 3840, height: 2160 },
  { id: 'web', label: 'Web page', group: 'Screen', width: 1440, height: 1024 },
  { id: 'a4', label: 'A4', group: 'Print', width: 2480, height: 3508, detail: '210 × 297 mm · 300 ppi' },
  { id: 'a3', label: 'A3', group: 'Print', width: 3508, height: 4961, detail: '297 × 420 mm · 300 ppi' },
  { id: 'letter', label: 'US Letter', group: 'Print', width: 2550, height: 3300, detail: '8.5 × 11 in · 300 ppi' },
  { id: 'poster', label: 'Poster 18 × 24', group: 'Print', width: 5400, height: 7200, detail: '18 × 24 in · 300 ppi' },
  { id: 'phone', label: 'Phone', group: 'Device', width: 1179, height: 2556, detail: '393 × 852 pt @3×' },
  { id: 'tablet', label: 'Tablet', group: 'Device', width: 2048, height: 2732, detail: '1024 × 1366 pt @2×' },
];

export const PRESET_GROUPS = ['Social', 'Screen', 'Print', 'Device'] as const;

export type Background = 'white' | 'black' | 'transparent' | Color;

/** A blank document; a background other than transparent is a locked full-size "Background" layer. */
export function blankDocument(opts: { name: string; width: number; height: number; background: Background; ppi?: number }): CompositionDocument {
  const doc = createDocument({ name: opts.name, width: opts.width, height: opts.height });
  if (opts.ppi && opts.ppi > 0) doc.ppi = opts.ppi;
  if (opts.background !== 'transparent') {
    const color: Color =
      opts.background === 'white' ? { r: 255, g: 255, b: 255, a: 1 } : opts.background === 'black' ? { r: 0, g: 0, b: 0, a: 1 } : opts.background;
    const bg: ShapeNode = {
      ...nodeDefaults(),
      id: 'background',
      name: 'Background',
      parent: null,
      type: 'shape',
      primitive: 'rect',
      width: opts.width,
      height: opts.height,
      fill: { type: 'solid', color },
      locked: true,
      source: { kind: 'user' },
    };
    appendChild(doc, doc.root, bg);
  }
  return doc;
}

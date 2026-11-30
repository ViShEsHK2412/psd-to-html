import type { LayerTextData, ParagraphStyle, TextStyle } from 'ag-psd';
import type { TextContent, TextParagraph, TextRun } from '@psdc/model';
import { convertColor } from './color.ts';
import { parsePostScriptName } from './fonts.ts';

export interface TextGeometry {
  /** rotation of the text, degrees clockwise */
  rotation: number;
  /** horizontal and vertical scale encoded in the transform */
  scaleX: number;
  scaleY: number;
  /** baseline origin of the first line in document coordinates */
  originX: number;
  originY: number;
  /** box text bounds in text-local coordinates (relative to origin, before rotation), already scaled */
  box?: { left: number; top: number; right: number; bottom: number };
}

/** Decomposes the PSD text transform [xx, xy, yx, yy, tx, ty]. */
export function textGeometry(text: LayerTextData): TextGeometry {
  const [xx = 1, xy = 0, yx = 0, yy = 1, tx = 0, ty = 0] = text.transform ?? [];
  const scaleX = Math.hypot(xx, xy) || 1;
  const scaleY = Math.hypot(yx, yy) || 1;
  const rotation = (Math.atan2(xy, xx) * 180) / Math.PI;
  const geom: TextGeometry = { rotation, scaleX, scaleY, originX: tx, originY: ty };
  if (text.shapeType === 'box' && text.boxBounds && text.boxBounds.length === 4) {
    const [l, t, r, b] = text.boxBounds as [number, number, number, number];
    geom.box = { left: l * scaleX, top: t * scaleY, right: r * scaleX, bottom: b * scaleY };
  }
  return geom;
}

const JUSTIFY: Record<string, TextParagraph['align']> = {
  left: 'left',
  right: 'right',
  center: 'center',
  'justify-left': 'justify',
  'justify-right': 'justify',
  'justify-center': 'justify',
  'justify-all': 'justify',
};

function convertParagraph(p: ParagraphStyle | undefined, scale: number): TextParagraph {
  const out: TextParagraph = { align: JUSTIFY[p?.justification ?? 'left'] ?? 'left' };
  if (p?.firstLineIndent) out.firstLineIndent = p.firstLineIndent * scale;
  if (p?.startIndent) out.startIndent = p.startIndent * scale;
  if (p?.endIndent) out.endIndent = p.endIndent * scale;
  if (p?.spaceBefore) out.spaceBefore = p.spaceBefore * scale;
  if (p?.spaceAfter) out.spaceAfter = p.spaceAfter * scale;
  return out;
}

function convertRun(style: TextStyle, start: number, end: number, scale: number): TextRun {
  const psName = style.font?.name ?? 'sans-serif';
  const parsed = parsePostScriptName(psName);
  const fontSize = (style.fontSize ?? 12) * scale;
  const run: TextRun = {
    start,
    end,
    fontPostScriptName: psName,
    fontFamily: parsed.family,
    fontWeight: parsed.weight,
    fontStyle: style.fauxItalic ? 'italic' : parsed.style,
    fontSize,
    letterSpacing: (style.tracking ?? 0) / 1000,
    color: convertColor(style.fillColor),
  };
  if (style.autoLeading === false && style.leading) run.lineHeight = style.leading * scale;
  if (style.underline) run.underline = true;
  if (style.strikethrough) run.strikethrough = true;
  if (style.fontCaps === 2) run.textTransform = 'uppercase';
  if (style.fontCaps === 1) run.fontVariantCaps = 'small-caps';
  if (style.baselineShift) run.baselineShift = style.baselineShift * scale;
  if (style.fauxBold) run.fauxBold = true;
  if (style.fauxItalic) run.fauxItalic = true;
  return run;
}

/** Converts ag-psd text data to the model's TextContent. Font sizes include the transform's vertical scale. */
export function convertText(text: LayerTextData, geom: TextGeometry): TextContent {
  // Photoshop uses \r as the paragraph separator.
  const content = text.text.replace(/\r\n?/g, '\n');
  const scale = geom.scaleY;
  const base = text.style ?? {};

  const runs: TextRun[] = [];
  if (text.styleRuns?.length) {
    let pos = 0;
    for (const r of text.styleRuns) {
      const start = pos;
      const end = Math.min(content.length, pos + r.length);
      pos += r.length;
      if (end <= start) continue;
      runs.push(convertRun({ ...base, ...r.style }, start, end, scale));
    }
  }
  if (!runs.length) runs.push(convertRun(base, 0, content.length, scale));
  // Make sure runs cover the whole string even if run lengths were short.
  const last = runs[runs.length - 1]!;
  if (last.end < content.length) last.end = content.length;

  const paragraph = convertParagraph({ ...text.paragraphStyle, ...text.paragraphStyleRuns?.[0]?.style }, scale);
  const warped = !!(text.warp?.style && text.warp.style !== 'none') || isOnPath(text);

  return {
    content,
    mode: text.shapeType === 'box' ? 'box' : 'point',
    runs: mergeAdjacentRuns(runs),
    paragraph,
    orientation: text.orientation ?? 'horizontal',
    baseline: { x: geom.originX, y: geom.originY },
    ...(warped ? { warped } : {}),
  };
}

/** Photoshop writes an empty text-path record (textRange [-1, -1]) for ordinary text. */
function isOnPath(text: LayerTextData): boolean {
  const tp = text.textPath;
  if (!tp) return false;
  if (tp.bezierCurve?.controlPoints?.length) return true;
  const range = tp.data?.textRange;
  return !!range && range[0] !== undefined && range[0] >= 0;
}

function mergeAdjacentRuns(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const r of runs) {
    const prev = out[out.length - 1];
    if (prev && sameStyle(prev, r) && prev.end === r.start) prev.end = r.end;
    else out.push({ ...r });
  }
  return out;
}

function sameStyle(a: TextRun, b: TextRun): boolean {
  const strip = ({ start, end, ...rest }: TextRun) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

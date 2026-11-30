import type {
  Color as PsdColor,
  EffectNoiseGradient,
  EffectSolidGradient,
  ExtraGradientInfo,
  GradientStyle,
  VectorContent,
} from 'ag-psd';
import { round, type Color, type GradientPaint, type GradientStop, type Paint } from '@psdc/model';
import { convertColor } from './color.ts';

/** Photoshop angle (CCW from 3 o'clock) → CSS gradient angle (CW from 12 o'clock), normalized to [0, 360). */
export function psAngleToCss(psAngle: number): number {
  const a = (90 - psAngle) % 360;
  return a < 0 ? a + 360 : a;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Opacity at `location` given Photoshop opacity stops (with midpoints). */
function opacityAt(stops: { opacity: number; location: number; midpoint: number }[], location: number): number {
  if (!stops.length) return 1;
  const sorted = [...stops].sort((a, b) => a.location - b.location);
  if (location <= sorted[0]!.location) return sorted[0]!.opacity;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (location <= b.location) {
      const span = b.location - a.location || 1;
      let t = (location - a.location) / span;
      t = applyMidpoint(t, a.midpoint ?? 0.5);
      return lerp(a.opacity, b.opacity, t);
    }
  }
  return sorted[sorted.length - 1]!.opacity;
}

/** Remaps t so that 0.5 output happens at `midpoint` (piecewise linear, matches CSS color hints closely enough). */
function applyMidpoint(t: number, midpoint: number): number {
  const m = Math.min(0.99, Math.max(0.01, midpoint));
  return t <= m ? (t / m) * 0.5 : 0.5 + ((t - m) / (1 - m)) * 0.5;
}

export function convertGradient(
  grad: (EffectSolidGradient | EffectNoiseGradient) & ExtraGradientInfo,
  extra: { style?: GradientStyle; angle?: number; scale?: number; reverse?: boolean } = {},
): GradientPaint {
  const style = extra.style ?? grad.style ?? 'linear';
  const angle = extra.angle ?? grad.angle ?? 90;
  const scale = (extra.scale ?? grad.scale ?? 100) / 100;
  const reverse = extra.reverse ?? grad.reverse ?? false;

  let stops: GradientStop[];
  let approximated = false;

  if (grad.type === 'noise') {
    // Noise gradients are random; approximate with a neutral 2-stop gradient and flag it.
    stops = [
      { offset: 0, color: { r: 128, g: 128, b: 128, a: 1 } },
      { offset: 1, color: { r: 128, g: 128, b: 128, a: 1 } },
    ];
    approximated = true;
  } else {
    const colorStops = [...grad.colorStops].sort((a, b) => a.location - b.location);
    const opacityStops = grad.opacityStops ?? [];
    // Union of all stop locations so opacity transitions are preserved.
    const locations = new Set<number>(colorStops.map((s) => s.location));
    for (const o of opacityStops) locations.add(o.location);
    const sortedLocations = [...locations].sort((a, b) => a - b);

    stops = sortedLocations.map((loc) => {
      const color = colorAt(colorStops, loc);
      const colorStop = colorStops.find((s) => s.location === loc);
      const stop: GradientStop = { offset: round(loc, 4), color: { ...color, a: opacityAt(opacityStops, loc) } };
      if (colorStop && Math.abs((colorStop.midpoint ?? 0.5) - 0.5) > 0.005) stop.midpoint = colorStop.midpoint;
      return stop;
    });
    if (grad.smoothness !== undefined && grad.smoothness < 0.99) approximated = true;
    if (opacityStops.some((o) => Math.abs((o.midpoint ?? 0.5) - 0.5) > 0.005)) approximated = true;
  }

  if (reverse) {
    stops = stops
      .map((s, i, arr) => {
        // midpoints belong to the segment *after* a stop; reversing moves them to the previous stop
        const prev = arr[i - 1];
        const out: GradientStop = { offset: 1 - s.offset, color: s.color };
        if (prev?.midpoint !== undefined) out.midpoint = 1 - prev.midpoint;
        return out;
      })
      .reverse();
  }

  return {
    type: 'gradient',
    kind: style,
    angle: psAngleToCss(angle),
    stops,
    scale,
    reverse,
    ...(approximated ? { approximated } : {}),
  };
}

function colorAt(stops: { color: PsdColor; location: number; midpoint: number }[], location: number): Color {
  if (!stops.length) return { r: 0, g: 0, b: 0, a: 1 };
  if (location <= stops[0]!.location) return convertColor(stops[0]!.color);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (location <= b.location) {
      const span = b.location - a.location || 1;
      const t = applyMidpoint((location - a.location) / span, a.midpoint ?? 0.5);
      const ca = convertColor(a.color);
      const cb = convertColor(b.color);
      return { r: lerp(ca.r, cb.r, t), g: lerp(ca.g, cb.g, t), b: lerp(ca.b, cb.b, t), a: 1 };
    }
  }
  return convertColor(stops[stops.length - 1]!.color);
}

/** Converts a shape/fill-layer fill (`vectorFill`) or stroke content to a model Paint. */
export function convertVectorContent(content: VectorContent | undefined): Paint | undefined {
  if (!content) return undefined;
  if (content.type === 'color') return { type: 'solid', color: convertColor(content.color) };
  if (content.type === 'pattern') {
    return { type: 'pattern', patternName: content.name, patternId: content.id, scale: (content.scale ?? 100) / 100 };
  }
  return convertGradient(content);
}

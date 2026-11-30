import type { LayerEffectsInfo, LayerEffectShadow, UnitsValue } from 'ag-psd';
import type { Effect, GlowEffect, ShadowEffect } from '@psdc/model';
import { convertBlendMode } from './blend.ts';
import { convertColor } from './color.ts';
import { convertGradient, convertVectorContent } from './paint.ts';

const units = (u: UnitsValue | number | undefined, fallback = 0): number =>
  u === undefined ? fallback : typeof u === 'number' ? u : u.value;

/**
 * Converts ag-psd layer effects to model effects in Photoshop's stacking order
 * (bottom → top): drop shadow, outer glow, [content], inner shadow, inner glow, satin,
 * color overlay, gradient overlay, pattern overlay, bevel, stroke.
 * Disabled effects are kept (enabled=false) so they can be toggled in the editor.
 */
export function convertEffects(fx: LayerEffectsInfo | undefined, globalAngle = 120): Effect[] {
  if (!fx) return [];
  const allDisabled = !!fx.disabled;
  const out: Effect[] = [];
  const on = (e: { enabled?: boolean; present?: boolean }) => !allDisabled && e.enabled !== false && e.present !== false;

  const shadow = (type: ShadowEffect['type'], s: LayerEffectShadow): ShadowEffect => ({
    type,
    enabled: on(s),
    blendMode: convertBlendMode(s.blendMode ?? 'multiply'),
    opacity: s.opacity ?? 0.75,
    color: convertColor(s.color),
    angle: s.useGlobalLight ? globalAngle : (s.angle ?? globalAngle),
    distance: units(s.distance, 5),
    size: units(s.size, 5),
    spread: units(s.choke, 0),
  });

  for (const s of fx.dropShadow ?? []) out.push(shadow('dropShadow', s));
  if (fx.outerGlow) {
    const g = fx.outerGlow;
    const glow: GlowEffect = {
      type: 'outerGlow',
      enabled: on(g),
      blendMode: convertBlendMode(g.blendMode ?? 'screen'),
      opacity: g.opacity ?? 0.75,
      size: units(g.size, 5),
      spread: units(g.choke, 0),
      technique: g.technique ?? 'softer',
    };
    if (g.color) glow.color = convertColor(g.color);
    if (g.gradient) glow.gradient = convertGradient(g.gradient);
    out.push(glow);
  }
  for (const s of fx.innerShadow ?? []) out.push(shadow('innerShadow', s));
  if (fx.innerGlow) {
    const g = fx.innerGlow;
    const glow: GlowEffect = {
      type: 'innerGlow',
      enabled: on(g),
      blendMode: convertBlendMode(g.blendMode ?? 'screen'),
      opacity: g.opacity ?? 0.75,
      size: units(g.size, 5),
      spread: units(g.choke, 0),
      source: g.source ?? 'edge',
      technique: g.technique ?? 'softer',
    };
    if (g.color) glow.color = convertColor(g.color);
    if (g.gradient) glow.gradient = convertGradient(g.gradient);
    out.push(glow);
  }
  if (fx.satin) {
    const { enabled, present, showInDialog, ...params } = fx.satin;
    out.push({ type: 'satin', enabled: on(fx.satin), blendMode: convertBlendMode(fx.satin.blendMode), opacity: fx.satin.opacity ?? 0.5, params });
  }
  for (const f of fx.solidFill ?? []) {
    out.push({
      type: 'colorOverlay',
      enabled: on(f),
      blendMode: convertBlendMode(f.blendMode),
      opacity: f.opacity ?? 1,
      paint: { type: 'solid', color: convertColor(f.color) },
    });
  }
  for (const g of fx.gradientOverlay ?? []) {
    if (!g.gradient) continue;
    out.push({
      type: 'gradientOverlay',
      enabled: on(g),
      blendMode: convertBlendMode(g.blendMode),
      opacity: g.opacity ?? 1,
      paint: convertGradient(g.gradient, {
        ...(g.type ? { style: g.type } : {}),
        ...(g.angle !== undefined ? { angle: g.angle } : {}),
        ...(g.scale !== undefined ? { scale: g.scale } : {}),
        ...(g.reverse !== undefined ? { reverse: g.reverse } : {}),
      }),
    });
  }
  if (fx.patternOverlay) {
    const p = fx.patternOverlay;
    out.push({
      type: 'patternOverlay',
      enabled: on(p),
      blendMode: convertBlendMode(p.blendMode),
      opacity: p.opacity ?? 1,
      paint: {
        type: 'pattern',
        ...(p.pattern?.name ? { patternName: p.pattern.name } : {}),
        ...(p.pattern?.id ? { patternId: p.pattern.id } : {}),
        scale: (p.scale ?? 100) / 100,
      },
    });
  }
  if (fx.bevel) {
    const { enabled, present, showInDialog, ...params } = fx.bevel;
    out.push({ type: 'bevel', enabled: on(fx.bevel), blendMode: 'normal', opacity: 1, params });
  }
  for (const s of fx.stroke ?? []) {
    const paint =
      s.fillType === 'gradient' && s.gradient
        ? convertGradient(s.gradient)
        : s.fillType === 'pattern' && s.pattern
          ? convertVectorContent({ type: 'pattern', ...s.pattern })!
          : ({ type: 'solid', color: convertColor(s.color) } as const);
    out.push({
      type: 'stroke',
      enabled: on(s),
      blendMode: convertBlendMode(s.blendMode),
      opacity: s.opacity ?? 1,
      size: units(s.size, 3),
      position: s.position ?? 'outside',
      paint,
    });
  }
  return out;
}

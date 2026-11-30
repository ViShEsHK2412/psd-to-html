import type { BlendMode as PsdBlendMode } from 'ag-psd';
import type { BlendMode } from '@psdc/model';

const MAP: Record<string, BlendMode> = {
  'pass through': 'pass-through',
  normal: 'normal',
  dissolve: 'dissolve',
  darken: 'darken',
  multiply: 'multiply',
  'color burn': 'color-burn',
  'linear burn': 'linear-burn',
  'darker color': 'darker-color',
  lighten: 'lighten',
  screen: 'screen',
  'color dodge': 'color-dodge',
  'linear dodge': 'plus-lighter',
  'lighter color': 'lighter-color',
  overlay: 'overlay',
  'soft light': 'soft-light',
  'hard light': 'hard-light',
  'vivid light': 'vivid-light',
  'linear light': 'linear-light',
  'pin light': 'pin-light',
  'hard mix': 'hard-mix',
  difference: 'difference',
  exclusion: 'exclusion',
  subtract: 'subtract',
  subtraction: 'subtract',
  divide: 'divide',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

export function convertBlendMode(mode: PsdBlendMode | string | undefined): BlendMode {
  if (!mode) return 'normal';
  return MAP[mode] ?? 'normal';
}

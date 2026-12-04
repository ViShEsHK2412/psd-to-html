/**
 * Creative-coding libraries a sketch can import (bare specifiers resolved by an import map).
 *
 * Each library is pre-bundled once into a single ES module (see vendor.node.ts), so it loads the
 * same way in the editor, in tests and inlined in exports, whatever its package format (ESM, CJS
 * or UMD). three.js is special: it ships as real modules with addons that must share one instance,
 * so it is served from its own files, and bundles that use it (postprocessing) keep it external.
 *
 * Every module sketch can import every library here: a three.js scene can use cannon-es physics,
 * simplex-noise and gsap together.
 */

import { psdcThreeUrl } from './three-assets.ts';

export type LibraryKind = '2d' | '3d' | 'webgl' | 'physics' | 'audio' | 'animation' | 'data' | 'utility';

export interface LibraryInfo {
  /** import specifier used in sketches */
  specifier: string;
  /** npm package (installed with npm, pinned in @psdc/code-runtime) */
  pkg: string;
  label: string;
  kind: LibraryKind;
  docs: string;
  /** file in the package to bundle, when not its default entry */
  entry?: string;
  /** a classic (non-module) script that defines globals, e.g. q5's global mode */
  classic?: boolean;
  /**
   * Libraries that must share one instance are bundled together (`<group>-stack.js`), and each
   * specifier is a small module re-exporting its part: React, React DOM and React Three Fiber.
   */
  group?: string;
}

export const LIBRARIES: LibraryInfo[] = [
  { specifier: 'pixi.js', pkg: 'pixi.js', label: 'PixiJS', kind: '2d', docs: 'https://pixijs.com/8.x/guides' },
  { specifier: 'two.js', pkg: 'two.js', label: 'Two.js', kind: '2d', docs: 'https://two.js.org/docs/' },
  { specifier: 'paper', pkg: 'paper', label: 'Paper.js', kind: '2d', docs: 'http://paperjs.org/reference/global/', entry: 'dist/paper-core.js' },
  { specifier: 'zdog', pkg: 'zdog', label: 'Zdog', kind: '3d', docs: 'https://zzz.dog/api' },
  { specifier: 'd3', pkg: 'd3', label: 'D3', kind: 'data', docs: 'https://d3js.org/' },
  { specifier: 'ogl', pkg: 'ogl', label: 'OGL', kind: 'webgl', docs: 'https://github.com/oframe/ogl' },
  { specifier: 'regl', pkg: 'regl', label: 'regl', kind: 'webgl', docs: 'https://github.com/regl-project/regl/blob/main/API.md' },
  { specifier: 'hydra-synth', pkg: 'hydra-synth', label: 'Hydra', kind: 'webgl', docs: 'https://hydra.ojack.xyz/api/' },
  { specifier: 'babylonjs', pkg: 'babylonjs', label: 'Babylon.js', kind: '3d', docs: 'https://doc.babylonjs.com/' },
  { specifier: 'postprocessing', pkg: 'postprocessing', label: 'postprocessing (three.js)', kind: '3d', docs: 'https://pmndrs.github.io/postprocessing/public/docs/' },
  { specifier: 'matter-js', pkg: 'matter-js', label: 'Matter.js', kind: 'physics', docs: 'https://brm.io/matter-js/docs/' },
  { specifier: 'cannon-es', pkg: 'cannon-es', label: 'cannon-es', kind: 'physics', docs: 'https://pmndrs.github.io/cannon-es/docs/' },
  { specifier: '@dimforge/rapier3d-compat', pkg: '@dimforge/rapier3d-compat', label: 'Rapier 3D', kind: 'physics', docs: 'https://rapier.rs/docs/user_guides/javascript/getting_started_js' },
  { specifier: 'tone', pkg: 'tone', label: 'Tone.js', kind: 'audio', docs: 'https://tonejs.github.io/docs/' },
  { specifier: 'gsap', pkg: 'gsap', label: 'GSAP', kind: 'animation', docs: 'https://gsap.com/docs/v3/' },
  { specifier: 'animejs', pkg: 'animejs', label: 'Anime.js', kind: 'animation', docs: 'https://animejs.com/documentation/' },
  { specifier: 'simplex-noise', pkg: 'simplex-noise', label: 'simplex-noise', kind: 'utility', docs: 'https://github.com/jwagner/simplex-noise.js' },
  { specifier: 'react', pkg: 'react', label: 'React', kind: 'utility', docs: 'https://react.dev/reference/react', group: 'react' },
  { specifier: 'react/jsx-runtime', pkg: 'react', label: 'React JSX runtime', kind: 'utility', docs: 'https://react.dev/', group: 'react' },
  { specifier: 'react-dom/client', pkg: 'react-dom', label: 'React DOM', kind: 'utility', docs: 'https://react.dev/reference/react-dom/client', group: 'react' },
  { specifier: '@react-three/fiber', pkg: '@react-three/fiber', label: 'React Three Fiber', kind: '3d', docs: 'https://r3f.docs.pmnd.rs/', group: 'react' },
];

/** File name of a group's shared bundle. */
export const groupFile = (group: string) => `${group}-stack.js`;

/** File name of a library's bundle (`vendor/<file>`). */
export const vendorFile = (specifier: string) => `${specifier.replace(/^@/, '').replace(/[^a-zA-Z0-9.-]+/g, '_')}.js`;

/** Import map for module sketches: three.js files plus every vendored library. */
export function importMapFor(libs: { three: string; threeAddons: string; vendor?: string }): Record<string, string> {
  // three's WebGPU build and TSL sit next to three.module.js and share its core (one three)
  const map: Record<string, string> = {
    three: libs.three,
    'three/webgpu': libs.three.replace(/three\.module\.js$/, 'three.webgpu.js'),
    'three/tsl': libs.three.replace(/three\.module\.js$/, 'three.tsl.js'),
    'three/addons/': libs.threeAddons,
    // three.js loaders for the asset library (Phase 9.4)
    'psdc/three': psdcThreeUrl(),
  };
  if (libs.vendor) for (const l of LIBRARIES) map[l.specifier] = `${libs.vendor}${vendorFile(l.specifier)}`;
  return map;
}

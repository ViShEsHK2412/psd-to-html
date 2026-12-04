/**
 * Small asset-library files for the Phase 9.4 tests, made in code: a one-triangle glTF (binary, and
 * as .gltf with its buffer in a separate .bin), a 2×2 Radiance HDR, a 4×4 red PNG and some JSON.
 */
import { encodePng } from '../../project/src/png.ts';

const TRIANGLE = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);

const gltfJson = (uri?: string, extensionsUsed?: string[]) => ({
  asset: { version: '2.0' },
  ...(extensionsUsed ? { extensionsUsed } : {}),
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'tri' }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: TRIANGLE.byteLength }],
  buffers: [{ byteLength: TRIANGLE.byteLength, ...(uri ? { uri } : {}) }],
});

const pad4 = (b: Uint8Array, fill: number) => {
  const out = new Uint8Array(Math.ceil(b.length / 4) * 4).fill(fill);
  out.set(b);
  return out;
};

/** A binary glTF holding one triangle (optionally declaring extensions it uses). */
export function glb(extensionsUsed?: string[]): Uint8Array {
  const json = pad4(new TextEncoder().encode(JSON.stringify(gltfJson(undefined, extensionsUsed))), 0x20);
  const bin = pad4(new Uint8Array(TRIANGLE.buffer.slice(0)), 0);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(json, 20);
  dv.setUint32(20 + json.length, bin.length, true);
  dv.setUint32(24 + json.length, 0x004e4942, true); // BIN
  out.set(bin, 28 + json.length);
  return out;
}

/** The same triangle as .gltf + .bin; the .gltf refers to the .bin through a folder, as exporters often do. */
export function gltfWithBin(binPath = 'buffers/tri.bin'): { gltf: Uint8Array; bin: Uint8Array } {
  return { gltf: new TextEncoder().encode(JSON.stringify(gltfJson(binPath))), bin: new Uint8Array(TRIANGLE.buffer.slice(0)) };
}

/** A 2×2 Radiance HDR (flat RGBE pixels), every pixel 1.0. */
export function hdr(): Uint8Array {
  const head = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 2\n');
  const px = new Uint8Array(16);
  for (let i = 0; i < 4; i++) px.set([128, 128, 128, 129], i * 4);
  const out = new Uint8Array(head.length + px.length);
  out.set(head);
  out.set(px, head.length);
  return out;
}

/** A 4×4 opaque red PNG. */
export function redPng(): Promise<Uint8Array> {
  const rgba = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) rgba.set([255, 0, 0, 255], i * 4);
  return encodePng(rgba, 4, 4);
}

/** Every fixture by library name. */
export async function library(): Promise<Record<string, Uint8Array>> {
  const { gltf, bin } = gltfWithBin();
  return {
    'tri.glb': glb(),
    'tri.gltf': gltf,
    'tri.bin': bin,
    'sky.hdr': hdr(),
    'red.png': await redPng(),
    'data.json': new TextEncoder().encode(JSON.stringify({ n: 42 })),
  };
}

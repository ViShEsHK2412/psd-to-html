/**
 * `psdc/three` (Phase 9.4): ready-made three.js loaders for the project's asset library.
 *
 *   import { load, loadEnvironment } from 'psdc/three';
 *   const gltf = await load('robot.glb', renderer);       // Draco, meshopt and KTX2 work out of the box
 *   scene.add(gltf.scene);
 *   scene.environment = await loadEnvironment('studio.hdr');
 *
 * The module is plain JavaScript kept as a string: the editor maps it as a data: URL in the import
 * map, the background thread fetches it like any module, and exports inline it like a library
 * file — with only the loaders the exported assets need (see `psdcThreeSource`).
 *
 * Every loader is imported on first use, so a sketch pays only for the formats it loads. Files a
 * model refers to by relative path (a .gltf's .bin and textures) come from the library by name.
 */

/** Loader modules by key; one per line (exports drop the lines they don't need). */
const LOADER_LINES: Record<string, string> = {
  gltf: `  gltf: () => import('three/addons/loaders/GLTFLoader.js'),`,
  draco: `  draco: () => import('three/addons/loaders/DRACOLoader.js'),`,
  meshopt: `  meshopt: () => import('three/addons/libs/meshopt_decoder.module.js'),`,
  ktx2: `  ktx2: () => import('three/addons/loaders/KTX2Loader.js'),`,
  hdr: `  hdr: () => import('three/addons/loaders/HDRLoader.js'),`,
  exr: `  exr: () => import('three/addons/loaders/EXRLoader.js'),`,
  obj: `  obj: () => import('three/addons/loaders/OBJLoader.js'),`,
  mtl: `  mtl: () => import('three/addons/loaders/MTLLoader.js'),`,
  fbx: `  fbx: () => import('three/addons/loaders/FBXLoader.js'),`,
  stl: `  stl: () => import('three/addons/loaders/STLLoader.js'),`,
  ply: `  ply: () => import('three/addons/loaders/PLYLoader.js'),`,
  usdz: `  usdz: () => import('three/addons/loaders/USDZLoader.js'),`,
};

export const THREE_LOADER_KEYS = Object.keys(LOADER_LINES);

/** Loader keys a file needs, by extension (a glTF's compression is checked separately). */
export function loadersFor(name: string): string[] {
  const ext = /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? '';
  switch (ext) {
    case '.glb':
    case '.gltf':
      return ['gltf'];
    case '.ktx2':
      return ['ktx2'];
    case '.hdr':
      return ['hdr'];
    case '.exr':
      return ['exr'];
    case '.obj':
      return ['obj', 'mtl'];
    case '.fbx':
      return ['fbx'];
    case '.stl':
      return ['stl'];
    case '.ply':
      return ['ply'];
    case '.usdz':
      return ['usdz'];
    default:
      return [];
  }
}

const BODY = String.raw`
import * as THREE from 'three';

const psdc = () => {
  if (!globalThis.psdc) throw new Error('psdc/three runs inside a sketch');
  return globalThis.psdc;
};

const LOADERS = {
/*LOADERS*/
};

const need = (key, what) => {
  if (!LOADERS[key]) return Promise.reject(new Error(what + ' is not included in this export: no exported asset needs it'));
  return LOADERS[key]();
};

const extOf = (name) => {
  const m = /\.[a-z0-9]+$/i.exec(String(name).split(/[?#]/)[0]);
  return m ? m[0].toLowerCase() : '';
};

let shared = null;
/**
 * The LoadingManager every loader here uses: a file a model refers to by relative path (a .gltf's
 * .bin and textures, an .obj's .mtl) is taken from the asset library by its file name.
 */
export function manager() {
  if (shared) return shared;
  shared = new THREE.LoadingManager();
  shared.setURLModifier((url) => {
    if (/^(data:|psdc-lib:)/.test(url)) return url;
    let name = String(url).split(/[?#]/)[0].split('/').pop() || '';
    try {
      name = decodeURIComponent(name);
    } catch (e) {
      /* not encoded */
    }
    return name && psdc().hasAsset(name) ? psdc().asset(name) : url;
  });
  return shared;
}

const ktx2ByRenderer = new WeakMap();
/** A KTX2Loader set up for the renderer (WebGL or WebGPU): Basis textures transcode to what the GPU supports. */
export async function ktx2Loader(renderer) {
  if (!renderer) throw new Error('KTX2 textures need the renderer: load(name, renderer)');
  let loader = ktx2ByRenderer.get(renderer);
  if (!loader) {
    const { KTX2Loader } = await need('ktx2', 'The KTX2 loader');
    if (renderer.isWebGPURenderer && typeof renderer.init === 'function') await renderer.init();
    loader = new KTX2Loader(manager()).detectSupport(renderer);
    ktx2ByRenderer.set(renderer, loader);
  }
  return loader;
}

/** A GLTFLoader with Draco and meshopt decoding, and KTX2 textures when given the renderer. */
export async function gltfLoader(renderer) {
  const { GLTFLoader } = await need('gltf', 'The glTF loader');
  const loader = new GLTFLoader(manager());
  if (LOADERS.draco) {
    const { DRACOLoader, DRACO_GLTF_CONFIG } = await LOADERS.draco();
    const draco = new DRACOLoader(manager());
    if (DRACO_GLTF_CONFIG) draco.setDecoderPath(DRACO_GLTF_CONFIG); // the glTF-only decoder: smaller
    loader.setDRACOLoader(draco);
  }
  if (LOADERS.meshopt) loader.setMeshoptDecoder((await LOADERS.meshopt()).MeshoptDecoder);
  if (renderer && LOADERS.ktx2) loader.setKTX2Loader(await ktx2Loader(renderer));
  return loader;
}

const fail = (name, err, hint) => {
  const e = new Error('Could not load ' + name + ': ' + ((err && err.message) || err) + (hint ? ' (' + hint + ')' : ''));
  e.cause = err;
  return e;
};

/** An image file as a texture (sRGB), decoded off the main thread; works in the background thread too. */
async function imageTexture(name, url) {
  if (extOf(name) === '.svg' && typeof document !== 'undefined' && document.createElementNS && !globalThis.WorkerGlobalScope) {
    const t = await new THREE.TextureLoader(manager()).loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const bitmap = await createImageBitmap(await res.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bitmap);
  t.flipY = false; // already flipped, as TextureLoader's textures are
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const meshOf = (geometry) => {
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: !!geometry.attributes.color, roughness: 0.6 });
  return new THREE.Mesh(geometry, material);
};

/**
 * Loads a file from the asset library, by its extension:
 * - .glb / .gltf -> the glTF result ({ scene, animations, cameras }); pass the renderer for KTX2 textures
 * - .obj (with its .mtl when the library has one), .fbx, .stl, .ply, .usdz -> an Object3D
 * - .hdr / .exr -> an equirectangular environment texture (scene.environment / scene.background)
 * - .ktx2 -> a compressed texture (needs the renderer); .png / .jpg / .webp / .avif / .gif / .svg -> a texture
 * - .mp4 / .webm / .mov -> a VideoTexture (playing, muted, looping); audio -> an AudioBuffer
 * - .json -> the parsed value; .txt / .csv -> the text; fonts -> a FontFace, added to the page
 */
export async function load(name, renderer) {
  const url = psdc().asset(name);
  const ext = extOf(name);
  try {
    switch (ext) {
      case '.glb':
      case '.gltf':
        return await (await gltfLoader(renderer)).loadAsync(url);
      case '.hdr':
      case '.exr':
        return await loadEnvironment(name, renderer);
      case '.ktx2':
        return await (await ktx2Loader(renderer)).loadAsync(url);
      case '.png':
      case '.jpg':
      case '.jpeg':
      case '.webp':
      case '.avif':
      case '.gif':
      case '.svg':
        return await imageTexture(name, url);
      case '.obj': {
        const { OBJLoader } = await need('obj', 'The OBJ loader');
        const loader = new OBJLoader(manager());
        const mtl = name.replace(/\.obj$/i, '.mtl');
        if (psdc().hasAsset(mtl) && LOADERS.mtl) {
          const { MTLLoader } = await LOADERS.mtl();
          const materials = await new MTLLoader(manager()).loadAsync(psdc().asset(mtl));
          materials.preload();
          loader.setMaterials(materials);
        }
        return await loader.loadAsync(url);
      }
      case '.fbx': {
        const { FBXLoader } = await need('fbx', 'The FBX loader');
        return await new FBXLoader(manager()).loadAsync(url);
      }
      case '.stl': {
        const { STLLoader } = await need('stl', 'The STL loader');
        return meshOf(await new STLLoader(manager()).loadAsync(url));
      }
      case '.ply': {
        const { PLYLoader } = await need('ply', 'The PLY loader');
        return meshOf(await new PLYLoader(manager()).loadAsync(url));
      }
      case '.usdz': {
        const { USDZLoader } = await need('usdz', 'The USDZ loader');
        return await new USDZLoader(manager()).loadAsync(url);
      }
      case '.mp4':
      case '.webm':
      case '.mov': {
        if (typeof document === 'undefined' || globalThis.WorkerGlobalScope) throw new Error('video plays on the page only: turn the background thread off');
        const video = document.createElement('video');
        Object.assign(video, { src: url, crossOrigin: 'anonymous', muted: true, loop: true, playsInline: true });
        await video.play().catch(() => undefined);
        const t = new THREE.VideoTexture(video);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      }
      case '.mp3':
      case '.wav':
      case '.ogg':
      case '.m4a':
      case '.flac':
        return await new THREE.AudioLoader(manager()).loadAsync(url);
      case '.json':
        return await (await fetch(url)).json();
      case '.txt':
      case '.csv':
        return await (await fetch(url)).text();
      case '.ttf':
      case '.otf':
      case '.woff':
      case '.woff2': {
        const face = new FontFace(name.replace(/\.[a-z0-9]+$/i, ''), 'url("' + url + '")');
        await face.load();
        (globalThis.document ? document.fonts : globalThis.fonts)?.add(face);
        return face;
      }
      default:
        throw new Error('no loader for ' + (ext || 'files without an extension') + ': fetch(psdc.asset(name)) gives the raw file');
    }
  } catch (err) {
    if (err && /^Could not load /.test(err.message)) throw err;
    const hint = /setKTX2Loader|KTX2/.test(String(err && err.message)) && !renderer ? 'it has KTX2 textures: pass the renderer, load(name, renderer)' : '';
    throw fail(name, err, hint);
  }
}

/** A glTF model ({ scene, animations, cameras }); the renderer enables KTX2 textures. */
export async function loadGLTF(name, renderer) {
  if (!/\.(glb|gltf)$/i.test(name)) throw new Error(name + ' is not a glTF file (.glb or .gltf)');
  return load(name, renderer);
}

/** A texture: an image (sRGB) or a KTX2 file (needs the renderer). */
export async function loadTexture(name, renderer) {
  return load(name, renderer);
}

/**
 * An environment map for image-based lighting and backgrounds: .hdr, .exr, or an ordinary image,
 * mapped as an equirectangular panorama (three filters it for lighting itself).
 */
export async function loadEnvironment(name, renderer) {
  const url = psdc().asset(name);
  const ext = extOf(name);
  let texture;
  try {
    if (ext === '.hdr') {
      const { HDRLoader } = await need('hdr', 'The HDR loader');
      texture = await new HDRLoader(manager()).loadAsync(url);
    } else if (ext === '.exr') {
      const { EXRLoader } = await need('exr', 'The EXR loader');
      texture = await new EXRLoader(manager()).loadAsync(url);
    } else texture = ext === '.ktx2' ? await (await ktx2Loader(renderer)).loadAsync(url) : await imageTexture(name, url);
  } catch (err) {
    throw fail(name, err);
  }
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}
`;

/**
 * The `psdc/three` module's source. `only`: the loader keys to keep (exports); all by default.
 * ASCII only (it travels as a data: URL).
 */
export function psdcThreeSource(only?: Iterable<string>): string {
  const keep = only ? new Set(only) : undefined;
  const lines = Object.entries(LOADER_LINES)
    .filter(([k]) => !keep || keep.has(k))
    .map(([, line]) => line)
    .join('\n');
  return `// psdc/three: three.js loaders for the asset library (Phase 9.4)${BODY.replace('/*LOADERS*/', lines)}`;
}

/** The module as a data: URL (the editor's import map). */
export const psdcThreeUrl = (only?: Iterable<string>) => `data:text/javascript;charset=utf-8,${encodeURIComponent(psdcThreeSource(only))}`;

/**
 * The glTF extensions a .glb or .gltf file uses (to export only the decoders it needs). Returns
 * undefined when the file can't be read as glTF.
 */
export function gltfExtensions(bytes: Uint8Array): string[] | undefined {
  try {
    let json: string;
    const magic = bytes.length >= 12 ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) : 0;
    if (magic === 0x46546c67) {
      // GLB: header (12 bytes), then the JSON chunk (length, type, data)
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const len = dv.getUint32(12, true);
      json = new TextDecoder().decode(bytes.subarray(20, 20 + len));
    } else json = new TextDecoder().decode(bytes);
    const doc = JSON.parse(json) as { extensionsUsed?: string[] };
    return doc.extensionsUsed ?? [];
  } catch {
    return undefined;
  }
}

/** Files a .gltf refers to by relative path (buffers and images), by file name. */
export function gltfFiles(bytes: Uint8Array): string[] {
  try {
    const doc = JSON.parse(new TextDecoder().decode(bytes)) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
    return [...(doc.buffers ?? []), ...(doc.images ?? [])]
      .map((b) => b.uri)
      .filter((u): u is string => !!u && !/^data:/.test(u))
      .map((u) => {
        const n = u.split(/[?#]/)[0]!.split('/').pop()!;
        try {
          return decodeURIComponent(n);
        } catch {
          return n;
        }
      });
  } catch {
    return [];
  }
}

import type { SketchRuntime } from './protocol.ts';
import { MORE_TEMPLATES, type Template, type TemplateGroup } from './templates-more.ts';
import { STARTERS } from './starters.ts';

export type { Template, TemplateGroup };

/**
 * Starter sketches. Each fills the layer's box, keeps a transparent background (so it composites
 * with the layers below), respects the devicePixelRatio cap and reads tweakable `psdc.props`.
 */
const BASE = {
  three: {
    label: 'Three.js scene',
    props: { speed: 1, color: '#3d9bff' },
    code: `import * as THREE from 'three';

const { props } = psdc;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(devicePixelRatio); // already capped by the runtime
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4;

const material = new THREE.MeshStandardMaterial({ color: props.color, roughness: 0.35, metalness: 0.2 });
const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.8, 0.28, 256, 48), material);
scene.add(knot);
scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.2));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(3, 4, 5);
scene.add(light);

psdc.onProps((p) => material.color.set(p.color));

// resize also fires when the render resolution changes (adaptive quality): re-read devicePixelRatio
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  const t = psdc.time * psdc.props.speed; // the sketch clock: pause, step and seek follow it
  knot.rotation.set(t * 0.4, t * 0.6, 0);
  renderer.render(scene, camera);
});
`,
  },
  p5: {
    label: 'p5.js sketch',
    props: { count: 400 },
    code: `// p5.js global mode: setup() and draw() run automatically.
let particles = [];

function setup() {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(Math.min(2, displayDensity()));
  for (let i = 0; i < psdc.props.count; i++) {
    particles.push({ x: random(width), y: random(height), r: random(2, 6), s: random(0.2, 1.2) });
  }
}

function draw() {
  clear(); // transparent background: layers below show through
  noStroke();
  for (const p of particles) {
    p.y -= p.s;
    if (p.y < -10) p.y = height + 10;
    fill(255, 200, 80, 180);
    circle(p.x + sin(frameCount * 0.02 + p.y * 0.01) * 12, p.y, p.r);
  }
}

function windowResized() {
  pixelDensity(Math.min(2, displayDensity())); // the render resolution can change too
  resizeCanvas(windowWidth, windowHeight);
}
`,
  },
  glsl: {
    label: 'GLSL shader',
    props: { speed: 1 },
    code: `// Fragment shader. Provided: u_time, u_resolution, u_mouse, fragColor,
// plus one float uniform per numeric prop (props.speed → u_speed).
uniform float u_speed;

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float t = u_time * u_speed;
  vec3 col = 0.5 + 0.5 * cos(t + uv.xyx * 3.0 + vec3(0.0, 2.0, 4.0));
  float vignette = smoothstep(0.9, 0.3, length(uv - 0.5));
  fragColor = vec4(col * vignette, vignette);
}
`,
  },
  canvas: {
    label: 'Canvas 2D',
    props: { rings: 12 },
    code: `const canvas = document.createElement('canvas');
document.body.append(canvas);
const ctx = canvas.getContext('2d');

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}
resize();
addEventListener('resize', resize);

function frame(t) {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const n = psdc.props.rings;
  for (let i = 0; i < n; i++) {
    const r = ((i + 1) / n) * Math.min(innerWidth, innerHeight) * 0.45;
    ctx.strokeStyle = \`hsl(\${(t / 20 + i * 24) % 360} 80% 60%)\`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // arc() throws on a negative radius: the wobble must never take a small ring below 0
    ctx.arc(innerWidth / 2, innerHeight / 2, Math.max(0, r + Math.sin(t / 400 + i) * 6), 0, Math.PI * 2);
    ctx.stroke();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`,
  },
  html: {
    label: 'HTML + JS',
    props: {},
    code: `document.body.innerHTML = '<p style="font: 600 24px system-ui; color: white; margin: 16px">Hello from a code layer</p>';
`,
  },
} satisfies Record<string, Omit<Template, 'group'>>;

const GROUPS: Record<keyof typeof BASE, TemplateGroup> = { three: '3D', p5: 'Processing', glsl: 'Shaders & WebGL', canvas: 'Built-in', html: 'Built-in' };
const DOCS: Record<keyof typeof BASE, string> = {
  three: 'https://threejs.org/docs/',
  p5: 'https://p5js.org/reference/',
  glsl: 'https://thebookofshaders.com/',
  canvas: 'https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API',
  html: 'https://developer.mozilla.org/en-US/docs/Web/HTML',
};

/** The bigger demos, by runtime (the examples below are made from them). */
const DEMOS: Record<SketchRuntime, Template> = {
  ...(Object.fromEntries(Object.entries(BASE).map(([k, t]) => [k, { ...t, group: GROUPS[k as keyof typeof BASE], docs: DOCS[k as keyof typeof BASE] }])) as Record<keyof typeof BASE, Template>),
  ...MORE_TEMPLATES,
};

/**
 * What a new code layer starts with: one short Blank starter per library (see starters.ts), keyed by
 * runtime, in menu order within each group.
 */
export const TEMPLATES: Record<SketchRuntime, Template> = STARTERS;

/** A bigger example for a library (Examples menu): replaces the layer's code, files and parameters. */
export interface Example {
  id: string;
  label: string;
  code: string;
  props: Record<string, unknown>;
  language?: Template['language'];
}

/** name and controls (psdc.params ranges) per demo; demos that declare their own params have none */
const EXAMPLE_INFO: Record<SketchRuntime, { id: string; label: string; params?: Record<string, unknown> }> = {
  p5: { id: 'particles', label: 'Falling particles', params: { count: { value: 400, min: 50, max: 2000, step: 10, label: 'Particles' } } },
  q5: { id: 'orbits', label: 'Orbiting dots', params: { count: { value: 600, min: 50, max: 3000, step: 10, label: 'Dots' } } },
  p5webgpu: { id: 'sphere-grid', label: 'Lit sphere grid' },
  three: { id: 'torus-knot', label: 'Lit torus knot', params: { speed: { value: 1, min: 0, max: 4, step: 0.1 }, color: '#3d9bff' } },
  webgpu: { id: 'tsl-knot', label: 'TSL wobbling knot' },
  r3f: { id: 'spinning-box', label: 'Spinning box' },
  babylon: { id: 'torus-knot', label: 'Torus knot, orbit camera', params: { color: '#3d9bff' } },
  zdog: { id: 'box-ring', label: 'Box and ring', params: { speed: { value: 1, min: 0, max: 4, step: 0.1 } } },
  canvas: { id: 'rings', label: 'Rainbow rings', params: { rings: { value: 12, min: 1, max: 40, step: 1 } } },
  webgl: { id: 'shader', label: 'Full-screen shader', params: { speed: { value: 1, min: 0, max: 4, step: 0.1 } } },
  svg: { id: 'circles', label: 'Moving circles', params: { count: { value: 24, min: 3, max: 120, step: 1 } } },
  html: { id: 'hello', label: 'Hello text' },
  glsl: { id: 'vignette', label: 'Colour field with vignette' },
  ogl: { id: 'cube', label: 'Shaded cube', params: { speed: { value: 1, min: 0, max: 4, step: 0.1 } } },
  regl: { id: 'pattern', label: 'Animated pattern', params: { scale: { value: 6, min: 1, max: 20, step: 0.5 } } },
  hydra: { id: 'kaleidoscope', label: 'Kaleidoscope', params: { frequency: { value: 10, min: 1, max: 60 } } },
  pixi: { id: 'dots', label: 'Orbiting dots', params: { count: { value: 300, min: 20, max: 3000, step: 10 } } },
  two: { id: 'polygons', label: 'Nested polygons', params: { sides: { value: 6, min: 3, max: 12, step: 1 } } },
  paper: { id: 'blob', label: 'Wobbling blob', params: { points: { value: 12, min: 3, max: 40, step: 1 } } },
  d3: { id: 'swarm', label: 'Colour swarm', params: { count: { value: 60, min: 5, max: 300, step: 1 } } },
  matter: { id: 'pile', label: 'Pile of shapes (drag them)', params: { bodies: { value: 40, min: 5, max: 200, step: 1 } } },
  tone: { id: 'sequence', label: 'Sequence and waveform', params: { bpm: { value: 110, min: 40, max: 200 } } },
};

/** A value as hand-written JavaScript: bare keys, single quotes. */
const js = (v: unknown): string =>
  typeof v === 'string'
    ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    : Array.isArray(v)
      ? `[${v.map(js).join(', ')}]`
      : v && typeof v === 'object'
        ? `{ ${Object.entries(v)
            .map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : js(k)}: ${js(x)}`)
            .join(', ')} }`
        : String(v);

/**
 * Declares the demo's parameters after its imports, or after its opening comment (psdc.params
 * returns the same live props object the demo already reads).
 */
function withParams(code: string, params: Record<string, unknown> | undefined): string {
  if (!params) return code;
  const lines = code.split('\n');
  let at = 0;
  lines.forEach((l, i) => {
    if (/^import\b/.test(l)) at = i + 1;
  });
  if (!at) while (at < lines.length && /^\s*\/\//.test(lines[at]!)) at++;
  lines.splice(at, 0, ...(at ? [''] : []), `psdc.params(${js(params)});`, ...(lines[at]?.trim() ? [''] : []));
  return lines.join('\n');
}

/** Examples per library (one each for now: the earlier starters, with proper controls). */
export const EXAMPLES: Record<SketchRuntime, Example[]> = Object.fromEntries(
  (Object.keys(STARTERS) as SketchRuntime[]).map((rt) => {
    const demo = DEMOS[rt];
    const info = EXAMPLE_INFO[rt];
    const code =
      rt === 'glsl'
        ? demo.code.replace('uniform float u_speed;', 'uniform float u_speed; // value=1 min=0 max=4 label=Speed')
        : withParams(demo.code, info.params);
    return [rt, [{ id: info.id, label: info.label, code, props: demo.props, ...(demo.language ? { language: demo.language } : {}) }]];
  }),
) as Record<SketchRuntime, Example[]>;

export const TEMPLATE_GROUPS: TemplateGroup[] = ['Built-in', 'Processing', '2D', '3D', 'Shaders & WebGL', 'Physics', 'Audio', 'Data'];

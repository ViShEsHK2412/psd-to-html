import type { SketchRuntime } from './protocol.ts';
import { MORE_TEMPLATES, type Template, type TemplateGroup } from './templates-more.ts';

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

/** Every starter sketch, keyed by runtime, in menu order within each group. */
export const TEMPLATES: Record<SketchRuntime, Template> = {
  ...(Object.fromEntries(Object.entries(BASE).map(([k, t]) => [k, { ...t, group: GROUPS[k as keyof typeof BASE], docs: DOCS[k as keyof typeof BASE] }])) as Record<keyof typeof BASE, Template>),
  ...MORE_TEMPLATES,
};

export const TEMPLATE_GROUPS: TemplateGroup[] = ['Built-in', 'Processing', '2D', '3D', 'Shaders & WebGL', 'Physics', 'Audio', 'Data'];

/**
 * Starter sketches for the other runtimes and libraries (see templates.ts for the conventions:
 * fill the layer's box, transparent background, devicePixelRatio already capped, `psdc.props`).
 */
export interface Template {
  label: string;
  /** menu group */
  group: TemplateGroup;
  code: string;
  props: Record<string, unknown>;
  /** library documentation */
  docs?: string;
  /** the starter's language (default JavaScript) */
  language?: 'js' | 'ts' | 'jsx' | 'tsx';
}

export type TemplateGroup = 'Built-in' | 'Processing' | '2D' | '3D' | 'Shaders & WebGL' | 'Physics' | 'Audio' | 'Data';

export const MORE_TEMPLATES = {
  webgpu: {
    label: 'Three.js WebGPU (TSL)',
    group: '3D',
    docs: 'https://threejs.org/docs/#manual/en/introduction/WebGPURenderer',
    props: { colorA: '#3d9bff', colorB: '#ff5fa2', speed: 1, wobble: 0.08 },
    code: `// three.js with its WebGPU renderer. Materials are written in TSL (three.js shading language), which
// compiles to WGSL for WebGPU, or to GLSL when the renderer falls back to WebGL 2 by itself.
import * as THREE from 'three/webgpu';
import { mix, normalLocal, normalWorld, positionLocal, sin, time, uniform } from 'three/tsl';

const p = psdc.params({
  colorA: '#3d9bff',
  colorB: '#ff5fa2',
  speed: { value: 1, min: 0, max: 4, step: 0.1 },
  wobble: { value: 0.08, min: 0, max: 0.3, step: 0.01 },
});

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();
console.info(renderer.backend.isWebGPUBackend ? 'Rendering with WebGPU' : 'WebGPU is not available here: rendering with WebGL 2');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4;

// uniforms: values the shader reads, updated from the parameters without recompiling
const colorA = uniform(new THREE.Color(p.colorA));
const colorB = uniform(new THREE.Color(p.colorB));
const speed = uniform(p.speed);
const wobble = uniform(p.wobble);
psdc.onProps((v) => {
  colorA.value.set(v.colorA);
  colorB.value.set(v.colorB);
  speed.value = v.speed;
  wobble.value = v.wobble;
});

const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0.1 });
material.colorNode = mix(colorA, colorB, normalWorld.y.mul(0.5).add(0.5));
material.positionNode = positionLocal.add(normalLocal.mul(sin(positionLocal.y.mul(6).add(time.mul(speed).mul(2))).mul(wobble)));

const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.8, 0.28, 256, 48), material);
scene.add(knot);
scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.2));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(3, 4, 5);
scene.add(light);

// resize also fires when the render resolution changes (adaptive quality): re-read devicePixelRatio
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  const t = psdc.time * p.speed; // the sketch clock: pause, step and seek follow it
  knot.rotation.set(t * 0.4, t * 0.6, 0);
  renderer.render(scene, camera);
});
`,
  },
  p5webgpu: {
    label: 'p5.js WebGPU',
    group: 'Processing',
    docs: 'https://beta.p5js.org/reference/p5/createcanvas/',
    props: { count: 7, color: '#3d9bff', speed: 1 },
    code: `// p5.js in WEBGPU mode (experimental in p5 2.x). The editor loads p5's WebGPU add-on for any p5 sketch
// that uses WEBGPU, and runs it in WEBGL mode where WebGPU isn't available. setup() is async here.
const p = psdc.params({
  count: { value: 7, min: 2, max: 16, step: 1 },
  color: '#3d9bff',
  speed: { value: 1, min: 0, max: 4, step: 0.1 },
});

async function setup() {
  await createCanvas(windowWidth, windowHeight, WEBGPU);
  pixelDensity(Math.min(2, displayDensity())); // p5 rounds the density up; follow the render resolution
}

function draw() {
  clear();
  noStroke();
  ambientLight(90);
  directionalLight(255, 255, 255, 0.3, 0.6, -1);
  fill(p.color);
  const t = (millis() / 1000) * p.speed;
  const n = p.count;
  const s = min(width, height) / (n + 1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      push();
      translate((i - (n - 1) / 2) * s, (j - (n - 1) / 2) * s, sin(t + i * 0.5 + j * 0.3) * s);
      rotateY(t);
      sphere(s * 0.32);
      pop();
    }
  }
}

function windowResized() {
  pixelDensity(Math.min(2, displayDensity())); // the render resolution can change too
  resizeCanvas(windowWidth, windowHeight);
}
`,
  },
  r3f: {
    label: 'React Three Fiber',
    group: '3D',
    docs: 'https://r3f.docs.pmnd.rs/',
    language: 'jsx',
    props: { color: '#ff7a1a', speed: 1 },
    code: `// React Three Fiber: three.js as React components (JSX compiles in the editor).
import { useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame } from '@react-three/fiber';

const p = psdc.params({
  color: '#ff7a1a',
  speed: { value: 1, min: 0, max: 4, step: 0.1 },
});

function Box(props) {
  const mesh = useRef();
  useFrame((_, delta) => {
    mesh.current.rotation.x += delta * 0.6 * p.speed;
    mesh.current.rotation.y += delta * p.speed;
  });
  return (
    <mesh {...props} ref={mesh}>
      <boxGeometry args={[1.6, 1.6, 1.6]} />
      <meshStandardMaterial color={p.color} />
    </mesh>
  );
}

const root = document.createElement('div');
root.style.cssText = 'position:fixed;inset:0';
document.body.append(root);
createRoot(root).render(
  <Canvas dpr={Math.min(devicePixelRatio, 2)} gl={{ alpha: true }} camera={{ position: [0, 0, 4] }}>
    <ambientLight intensity={0.6} />
    <directionalLight position={[3, 4, 5]} intensity={2} />
    <Box />
  </Canvas>,
);
`,
  },

  webgl: {
    label: 'WebGL 2 (no library)',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API',
    props: { speed: 1 },
    code: `// Raw WebGL 2: one full-screen triangle and a fragment shader.
const canvas = document.createElement('canvas');
document.body.append(canvas);
const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true });

const vs = \`#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }\`;
const fs = \`#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
out vec4 color;
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * resolution) / resolution.y;
  float r = length(uv);
  float rings = 0.5 + 0.5 * sin(24.0 * r - time * 3.0);
  float a = smoothstep(0.5, 0.0, r) * rings;
  color = vec4(vec3(0.24, 0.6, 1.0) * a, a); // premultiplied
}\`;

function shader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const program = gl.createProgram();
gl.attachShader(program, shader(gl.VERTEX_SHADER, vs));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fs));
gl.linkProgram(program);
gl.useProgram(program);

const buffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
const loc = gl.getAttribLocation(program, 'position');
gl.enableVertexAttribArray(loc);
gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
const uRes = gl.getUniformLocation(program, 'resolution');
const uTime = gl.getUniformLocation(program, 'time');

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
  gl.viewport(0, 0, canvas.width, canvas.height);
}
resize();
addEventListener('resize', resize);

function frame(t) {
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform2f(uRes, canvas.width, canvas.height);
  gl.uniform1f(uTime, (t / 1000) * psdc.props.speed);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`,
  },
  svg: {
    label: 'SVG (no library)',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/SVG',
    props: { count: 24 },
    code: `// Plain SVG DOM, animated with requestAnimationFrame.
const NS = 'http://www.w3.org/2000/svg';
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('width', '100%');
svg.setAttribute('height', '100%');
document.body.append(svg);

const dots = [];
for (let i = 0; i < psdc.props.count; i++) {
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('r', 6 + (i % 5) * 3);
  c.setAttribute('fill', \`hsl(\${(i * 360) / psdc.props.count} 80% 60%)\`);
  svg.append(c);
  dots.push(c);
}

function frame(t) {
  const w = innerWidth, h = innerHeight;
  dots.forEach((c, i) => {
    const a = (i / dots.length) * Math.PI * 2 + t / 1500;
    const r = Math.min(w, h) * (0.25 + 0.1 * Math.sin(t / 700 + i));
    c.setAttribute('cx', w / 2 + Math.cos(a) * r);
    c.setAttribute('cy', h / 2 + Math.sin(a) * r);
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`,
  },
  q5: {
    label: 'q5.js sketch',
    group: 'Processing',
    docs: 'https://q5js.org/learn/',
    props: { count: 600 },
    code: `// q5.js: p5-compatible API, faster. Global mode: setup() and draw() run automatically.
let pts = [];

function setup() {
  createCanvas(windowWidth, windowHeight);
  noStroke();
  for (let i = 0; i < psdc.props.count; i++) pts.push({ a: random(TWO_PI), r: random(0.05, 0.45), s: random(0.002, 0.01) });
}

function draw() {
  clear(); // transparent background
  const m = min(width, height);
  for (const p of pts) {
    p.a += p.s;
    fill(120, 200, 255, 170);
    circle(width / 2 + cos(p.a) * p.r * m, height / 2 + sin(p.a * 1.3) * p.r * m, 4);
  }
}

function windowResized() {
  pixelDensity(Math.min(2, displayDensity())); // the render resolution can change too
  resizeCanvas(windowWidth, windowHeight);
}
`,
  },
  pixi: {
    label: 'PixiJS scene',
    group: '2D',
    docs: 'https://pixijs.com/8.x/guides',
    props: { count: 300 },
    code: `import { Application, Graphics } from 'pixi.js';

const app = new Application();
await app.init({ resizeTo: window, backgroundAlpha: 0, antialias: true, resolution: devicePixelRatio, autoDensity: true });
document.body.append(app.canvas);
addEventListener('resize', () => (app.renderer.resolution = devicePixelRatio)); // render resolution changes

const dots = [];
for (let i = 0; i < psdc.props.count; i++) {
  const g = new Graphics().circle(0, 0, 3 + Math.random() * 8).fill({ color: 0x3d9bff, alpha: 0.75 });
  app.stage.addChild(g);
  dots.push({ g, a: Math.random() * Math.PI * 2, r: 0.1 + Math.random() * 0.4, s: 0.2 + Math.random() });
}

app.ticker.add((ticker) => {
  const t = performance.now() / 1000;
  const w = app.screen.width, h = app.screen.height, m = Math.min(w, h);
  for (const d of dots) {
    d.a += 0.004 * d.s * ticker.deltaTime;
    d.g.position.set(w / 2 + Math.cos(d.a) * d.r * m, h / 2 + Math.sin(d.a * 2 + t * 0.3) * d.r * m * 0.6);
  }
});
`,
  },
  two: {
    label: 'Two.js drawing',
    group: '2D',
    docs: 'https://two.js.org/docs/',
    props: { sides: 6 },
    code: `import Two from 'two.js';

const two = new Two({ fitted: true, autostart: true }).appendTo(document.body);
const shapes = [];
for (let i = 0; i < 12; i++) {
  const p = two.makePolygon(0, 0, 40 + i * 18, psdc.props.sides);
  p.noFill();
  p.stroke = \`hsl(\${200 + i * 8} 80% 60%)\`;
  p.linewidth = 2;
  shapes.push(p);
}

two.bind('update', (frame) => {
  shapes.forEach((p, i) => {
    p.translation.set(two.width / 2, two.height / 2);
    p.rotation = frame * 0.004 * (i % 2 ? 1 : -1) * (1 + i * 0.1);
  });
});
`,
  },
  paper: {
    label: 'Paper.js vectors',
    group: '2D',
    docs: 'http://paperjs.org/reference/global/',
    props: { points: 12 },
    code: `import paper from 'paper';

const canvas = document.createElement('canvas');
canvas.setAttribute('resize', ''); // paper.js resizes it with the window
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
paper.setup(canvas);

const path = new paper.Path({ strokeColor: '#3d9bff', strokeWidth: 3, closed: true });
const n = psdc.props.points;
for (let i = 0; i < n; i++) path.add(new paper.Point(0, 0));

paper.view.onFrame = (event) => {
  const c = paper.view.center;
  const r = Math.min(paper.view.size.width, paper.view.size.height) * 0.3;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const wobble = 1 + 0.15 * Math.sin(event.time * 2 + i * 1.7);
    path.segments[i].point = c.add(new paper.Point(Math.cos(a), Math.sin(a)).multiply(r * wobble));
  }
  path.smooth({ type: 'continuous' });
};
`,
  },
  zdog: {
    label: 'Zdog pseudo-3D',
    group: '3D',
    docs: 'https://zzz.dog/api',
    props: { speed: 1 },
    code: `import Zdog from 'zdog';

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);

const illo = new Zdog.Illustration({ element: canvas, resize: true, dragRotate: true, zoom: Math.min(innerWidth, innerHeight) / 240 });
new Zdog.Box({ addTo: illo, width: 80, height: 80, depth: 80, stroke: false, color: '#3d9bff', leftFace: '#2a6fbf', rightFace: '#5fb0ff', topFace: '#9fd0ff', bottomFace: '#1c4f8a' });
new Zdog.Ellipse({ addTo: illo, diameter: 150, stroke: 6, color: '#ffd25a', rotate: { x: Zdog.TAU / 4 } });

function animate() {
  illo.rotate.y += 0.01 * psdc.props.speed;
  illo.rotate.x += 0.004 * psdc.props.speed;
  illo.updateRenderGraph();
  requestAnimationFrame(animate);
}
animate();
`,
  },
  d3: {
    label: 'D3 generative',
    group: 'Data',
    docs: 'https://d3js.org/',
    props: { count: 60 },
    code: `import * as d3 from 'd3';

const svg = d3.select('body').append('svg').attr('width', '100%').attr('height', '100%');
const color = d3.scaleSequential(d3.interpolateTurbo).domain([0, psdc.props.count]);
const data = d3.range(psdc.props.count);
const circles = svg.selectAll('circle').data(data).join('circle').attr('fill', (d) => color(d)).attr('fill-opacity', 0.7);

d3.timer((elapsed) => {
  const w = innerWidth, h = innerHeight;
  circles
    .attr('cx', (d) => w / 2 + Math.cos(d * 0.4 + elapsed / 900) * (w * 0.35) * Math.sin(d * 0.07))
    .attr('cy', (d) => h / 2 + Math.sin(d * 0.3 + elapsed / 1100) * (h * 0.35))
    .attr('r', (d) => 4 + 6 * (1 + Math.sin(d + elapsed / 400)));
});
`,
  },
  ogl: {
    label: 'OGL scene',
    group: 'Shaders & WebGL',
    docs: 'https://github.com/oframe/ogl',
    props: { speed: 1 },
    code: `import { Renderer, Camera, Transform, Box, Program, Mesh } from 'ogl';

const renderer = new Renderer({ dpr: devicePixelRatio, alpha: true, premultipliedAlpha: true });
const gl = renderer.gl;
document.body.append(gl.canvas);
gl.clearColor(0, 0, 0, 0);

const camera = new Camera(gl, { fov: 35 });
camera.position.set(0, 1, 7);
camera.lookAt([0, 0, 0]);
const scene = new Transform();

const program = new Program(gl, {
  vertex: \`
    attribute vec3 position;
    attribute vec3 normal;
    uniform mat4 modelViewMatrix;
    uniform mat4 projectionMatrix;
    uniform mat3 normalMatrix;
    varying vec3 vNormal;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }\`,
  fragment: \`
    precision highp float;
    varying vec3 vNormal;
    void main() {
      float light = 0.4 + 0.6 * dot(vNormal, normalize(vec3(0.4, 0.8, 0.6)));
      gl_FragColor = vec4(vec3(0.24, 0.6, 1.0) * light, 1.0);
    }\`,
});
const mesh = new Mesh(gl, { geometry: new Box(gl, { width: 2, height: 2, depth: 2 }), program });
mesh.setParent(scene);

function resize() {
  renderer.dpr = devicePixelRatio; // the render resolution can change (adaptive quality)
  renderer.setSize(innerWidth, innerHeight);
  camera.perspective({ aspect: gl.canvas.width / gl.canvas.height });
}
addEventListener('resize', resize);
resize();

requestAnimationFrame(function update(t) {
  mesh.rotation.y = (t / 1000) * psdc.props.speed;
  mesh.rotation.x = (t / 1700) * psdc.props.speed;
  renderer.render({ scene, camera });
  requestAnimationFrame(update);
});
`,
  },
  regl: {
    label: 'regl shader',
    group: 'Shaders & WebGL',
    docs: 'https://github.com/regl-project/regl/blob/main/API.md',
    props: { scale: 6 },
    code: `import createREGL from 'regl';

// Creates a full-window canvas and keeps it sized.
const regl = createREGL({ pixelRatio: devicePixelRatio, attributes: { alpha: true, premultipliedAlpha: true } });

const draw = regl({
  vert: \`
    precision mediump float;
    attribute vec2 position;
    void main() { gl_Position = vec4(position, 0.0, 1.0); }\`,
  frag: \`
    precision mediump float;
    uniform vec2 resolution;
    uniform float time, scale;
    void main() {
      vec2 uv = gl_FragCoord.xy / resolution.y * scale;
      float v = sin(uv.x + time) + sin(uv.y + time * 1.3) + sin(length(uv - scale * 0.5) * 2.0 - time);
      vec3 c = 0.5 + 0.5 * cos(v + vec3(0.0, 2.0, 4.0));
      gl_FragColor = vec4(c, 1.0);
    }\`,
  attributes: { position: [-1, -1, 3, -1, -1, 3] },
  uniforms: {
    resolution: ({ viewportWidth, viewportHeight }) => [viewportWidth, viewportHeight],
    time: regl.prop('time'),
    scale: () => psdc.props.scale,
  },
  count: 3,
});

regl.frame(({ time }) => {
  regl.clear({ color: [0, 0, 0, 0] });
  draw({ time });
});
`,
  },
  hydra: {
    label: 'Hydra visuals',
    group: 'Shaders & WebGL',
    docs: 'https://hydra.ojack.xyz/api/',
    props: { frequency: 10 },
    code: `import Hydra from 'hydra-synth';

const canvas = document.createElement('canvas');
canvas.width = innerWidth * devicePixelRatio;
canvas.height = innerHeight * devicePixelRatio;
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);

const h = new Hydra({ canvas, detectAudio: false, makeGlobal: false, width: canvas.width, height: canvas.height }).synth;
h.osc(psdc.props.frequency, 0.08, 1.2).kaleid(5).color(0.4, 0.7, 1).rotate(0, 0.1).out();

addEventListener('resize', () => h.setResolution(innerWidth * devicePixelRatio, innerHeight * devicePixelRatio));
`,
  },
  babylon: {
    label: 'Babylon.js scene',
    group: '3D',
    docs: 'https://doc.babylonjs.com/',
    props: { color: '#3d9bff' },
    code: `import BABYLON from 'babylonjs';

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block;outline:none';
document.body.append(canvas);

const engine = new BABYLON.Engine(canvas, true, { alpha: true, premultipliedAlpha: true }, true);
const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);

const camera = new BABYLON.ArcRotateCamera('camera', 0.8, 1.1, 6, BABYLON.Vector3.Zero(), scene);
camera.attachControl(canvas, true);
new BABYLON.HemisphericLight('light', new BABYLON.Vector3(0.3, 1, 0.2), scene);

const knot = BABYLON.MeshBuilder.CreateTorusKnot('knot', { radius: 1, tube: 0.3, radialSegments: 128, tubularSegments: 32 }, scene);
const material = new BABYLON.StandardMaterial('material', scene);
material.diffuseColor = BABYLON.Color3.FromHexString(psdc.props.color);
knot.material = material;
psdc.onProps((p) => (material.diffuseColor = BABYLON.Color3.FromHexString(p.color)));

engine.runRenderLoop(() => {
  knot.rotation.y += 0.01;
  scene.render();
});
addEventListener('resize', () => {
  engine.setHardwareScalingLevel(1 / devicePixelRatio); // the render resolution can change
  engine.resize();
});
`,
  },
  matter: {
    label: 'Matter.js physics',
    group: 'Physics',
    docs: 'https://brm.io/matter-js/docs/',
    props: { bodies: 40 },
    code: `import Matter from 'matter-js';

const { Engine, Render, Runner, Bodies, Composite, Mouse, MouseConstraint } = Matter;
const engine = Engine.create();
const w = innerWidth, h = innerHeight;
const render = Render.create({
  element: document.body,
  engine,
  options: { width: w, height: h, wireframes: false, background: 'transparent', pixelRatio: devicePixelRatio },
});

const wall = { isStatic: true, render: { fillStyle: '#2a2a2a' } };
Composite.add(engine.world, [
  Bodies.rectangle(w / 2, h + 20, w * 2, 40, wall),
  Bodies.rectangle(-20, h / 2, 40, h * 2, wall),
  Bodies.rectangle(w + 20, h / 2, 40, h * 2, wall),
]);
for (let i = 0; i < psdc.props.bodies; i++) {
  const x = Math.random() * w, y = -Math.random() * h;
  const style = { render: { fillStyle: \`hsl(\${200 + Math.random() * 60} 80% 60%)\` }, restitution: 0.4 };
  Composite.add(engine.world, i % 2 ? Bodies.circle(x, y, 8 + Math.random() * 16, style) : Bodies.rectangle(x, y, 16 + Math.random() * 30, 16 + Math.random() * 30, style));
}
// Drag bodies in Interact mode.
Composite.add(engine.world, MouseConstraint.create(engine, { mouse: Mouse.create(render.canvas) }));

Render.run(render);
Runner.run(Runner.create(), engine);
`,
  },
  tone: {
    label: 'Tone.js sound + visual',
    group: 'Audio',
    docs: 'https://tonejs.github.io/docs/',
    props: { bpm: 110 },
    code: `import * as Tone from 'tone';

// Browsers start audio only after a click: turn on Interact mode, then click the layer.
const canvas = document.createElement('canvas');
document.body.append(canvas);
const ctx = canvas.getContext('2d');

const synth = new Tone.PolySynth(Tone.Synth).toDestination();
const wave = new Tone.Waveform(512);
synth.connect(wave);
const seq = new Tone.Sequence((time, note) => synth.triggerAttackRelease(note, '8n', time), ['C4', 'E4', 'G4', 'B4', 'C5', 'B4', 'G4', 'E4'], '8n');
let started = false;
addEventListener('pointerdown', async () => {
  if (started) return;
  await Tone.start();
  Tone.getTransport().bpm.value = psdc.props.bpm;
  seq.start(0);
  Tone.getTransport().start();
  started = true;
});

function frame() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (!started) {
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = '600 16px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('Click to start the sound', innerWidth / 2, innerHeight / 2);
  } else {
    const values = wave.getValue();
    ctx.strokeStyle = '#3d9bff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, i) => ctx.lineTo((i / (values.length - 1)) * innerWidth, innerHeight / 2 + v * innerHeight * 0.4));
    ctx.stroke();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
`,
  },
} satisfies Record<string, Template>;

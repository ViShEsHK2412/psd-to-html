/**
 * Blank starters: what a new code layer starts with (one per library).
 *
 * Modelled on how each library's own editor or docs start a sketch (p5 editor's setup/draw,
 * Shadertoy's mainImage, three's "Creating a scene", the PixiJS and Babylon playgrounds, Hydra's
 * one-liner…), adapted to code layers:
 * - fills the layer's box (innerWidth × innerHeight), with a transparent background;
 * - moves within a second, on the sketch clock (psdc.time: pause, step and export follow it);
 * - one or two parameters (psdc.params), so the controls are never empty;
 * - about one short comment per block.
 * The bigger demos are the examples (examples.ts).
 */
import type { SketchRuntime } from './protocol.ts';
import type { Template } from './templates-more.ts';

export const STARTERS: Record<SketchRuntime, Template> = {
  p5: {
    label: 'p5.js',
    group: 'Processing',
    docs: 'https://p5js.org/reference/',
    props: { size: 80, color: '#3d9bff' },
    code: `// p5.js: setup() runs once, draw() every frame. psdc.params adds controls; psdc.time is seconds.
const p = psdc.params({ size: { value: 80, min: 10, max: 300 }, color: '#3d9bff' });

function setup() {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(Math.min(2, displayDensity()));
  describe('A circle orbiting the middle of the layer.');
}

function draw() {
  clear(); // transparent: the layers below show through
  noStroke();
  fill(p.color);
  const t = psdc.time;
  circle(width / 2 + (cos(t) * width) / 4, height / 2 + (sin(t) * height) / 4, p.size);
}

function windowResized() {
  pixelDensity(Math.min(2, displayDensity())); // the render resolution can change too
  resizeCanvas(windowWidth, windowHeight);
}
`,
  },
  q5: {
    label: 'q5.js',
    group: 'Processing',
    docs: 'https://q5js.org/learn',
    props: { size: 80, color: '#ff5fa2' },
    code: `// q5.js in its own style: await Canvas() at the top, then q5.draw runs every frame.
const p = psdc.params({ size: { value: 80, min: 10, max: 300 }, color: '#ff5fa2' });

await Canvas(innerWidth, innerHeight);
addEventListener('resize', () => resizeCanvas(innerWidth, innerHeight));

q5.draw = function () {
  clear(); // transparent: the layers below show through
  noStroke();
  fill(p.color);
  const t = psdc.time;
  circle(width / 2 + (cos(t) * width) / 4, height / 2 + (sin(t * 2) * height) / 4, p.size);
};
`,
  },
  p5webgpu: {
    label: 'p5.js WebGPU',
    group: 'Processing',
    docs: 'https://beta.p5js.org/reference/p5/createcanvas/',
    props: { color: '#3d9bff', speed: 1 },
    code: `// p5.js in WEBGPU mode (experimental in p5 2.x): setup() is async because the GPU starts first.
// Where WebGPU isn't available the editor runs the sketch in WEBGL mode instead.
const p = psdc.params({ color: '#3d9bff', speed: { value: 1, min: 0, max: 4, step: 0.1 } });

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
  const t = psdc.time * p.speed;
  rotateX(t * 0.5);
  rotateY(t * 0.8);
  box(min(width, height) * 0.3);
}

function windowResized() {
  pixelDensity(Math.min(2, displayDensity()));
  resizeCanvas(windowWidth, windowHeight);
}
`,
  },
  three: {
    label: 'three.js',
    group: '3D',
    docs: 'https://threejs.org/manual/#en/creating-a-scene',
    props: { color: '#3d9bff', speed: 1 },
    code: `// three.js: a scene, a camera and a renderer; setAnimationLoop draws every frame.
import * as THREE from 'three';

const p = psdc.params({ color: '#3d9bff', speed: { value: 1, min: 0, max: 4, step: 0.1 } });

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // alpha: the layers below show through
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4;
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.5));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(2, 3, 4);
scene.add(light);

const material = new THREE.MeshStandardMaterial({ color: p.color });
const cube = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), material);
scene.add(cube);
psdc.onProps((v) => material.color.set(v.color));

// resize also fires when the render resolution changes (adaptive quality)
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  const t = psdc.time * p.speed;
  cube.rotation.set(t * 0.5, t * 0.8, 0);
  renderer.render(scene, camera);
});
`,
  },
  webgpu: {
    label: 'three.js WebGPU (TSL)',
    group: '3D',
    docs: 'https://threejs.org/docs/#manual/en/introduction/WebGPURenderer',
    props: { color: '#3d9bff', wobble: 0.1 },
    code: `// three.js on WebGPU, with a material written in TSL. It falls back to WebGL 2 by itself.
import * as THREE from 'three/webgpu';
import { positionLocal, sin, time, uniform } from 'three/tsl';

const p = psdc.params({ color: '#3d9bff', wobble: { value: 0.1, min: 0, max: 0.4, step: 0.01 } });

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4;
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2));

// uniforms: the shader reads them; changing a parameter updates them without recompiling
const tint = uniform(new THREE.Color(p.color));
const wobble = uniform(p.wobble);
psdc.onProps((v) => {
  tint.value.set(v.color);
  wobble.value = v.wobble;
});

const material = new THREE.MeshStandardNodeMaterial();
material.colorNode = tint.mul(sin(time).mul(0.25).add(0.75));
material.positionNode = positionLocal.add(sin(time.add(positionLocal.y.mul(4))).mul(wobble));
const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 12), material);
scene.add(mesh);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
});

renderer.setAnimationLoop(() => {
  mesh.rotation.y = psdc.time * 0.5;
  renderer.render(scene, camera);
});
`,
  },
  r3f: {
    label: 'React Three Fiber',
    group: '3D',
    docs: 'https://r3f.docs.pmnd.rs/',
    language: 'jsx',
    props: { color: '#ff7a1a', hover: '#ff5fa2' },
    code: `// React Three Fiber: three.js as React components. Turn on Interact, then hover and click the boxes.
import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame } from '@react-three/fiber';

const p = psdc.params({ color: '#ff7a1a', hover: '#ff5fa2' });

function Box(props) {
  const ref = useRef();
  const [hovered, setHovered] = useState(false);
  const [clicked, setClicked] = useState(false);
  useFrame((_, delta) => (ref.current.rotation.x += delta));
  return (
    <mesh {...props} ref={ref} scale={clicked ? 1.5 : 1} onClick={() => setClicked(!clicked)} onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={hovered ? p.hover : p.color} />
    </mesh>
  );
}

const el = document.createElement('div');
el.style.cssText = 'position:fixed;inset:0';
document.body.append(el);
const root = createRoot(el);
const render = () =>
  root.render(
    <Canvas dpr={devicePixelRatio} gl={{ alpha: true }}>
      <ambientLight intensity={Math.PI / 2} />
      <spotLight position={[10, 10, 10]} angle={0.15} penumbra={1} decay={0} intensity={Math.PI} />
      <pointLight position={[-10, -10, -10]} decay={0} intensity={Math.PI} />
      <Box position={[-1.2, 0, 0]} />
      <Box position={[1.2, 0, 0]} />
    </Canvas>,
  );
render();
psdc.onProps(render); // new colours
`,
  },
  babylon: {
    label: 'Babylon.js',
    group: '3D',
    docs: 'https://doc.babylonjs.com/',
    props: { color: '#3d9bff' },
    code: `// Babylon.js playground scene: a camera, a light, a sphere and a ground. Drag to look around (Interact).
import BABYLON from 'babylonjs';

const p = psdc.params({ color: '#3d9bff' });

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block;outline:none';
document.body.append(canvas);
const engine = new BABYLON.Engine(canvas, true, { alpha: true, premultipliedAlpha: true }, true);
const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0, 0, 0, 0); // transparent

const camera = new BABYLON.FreeCamera('camera', new BABYLON.Vector3(0, 5, -10), scene);
camera.setTarget(BABYLON.Vector3.Zero());
camera.attachControl(canvas, true);
const light = new BABYLON.HemisphericLight('light', new BABYLON.Vector3(0, 1, 0), scene);
light.intensity = 0.7;

const sphere = BABYLON.MeshBuilder.CreateSphere('sphere', { diameter: 2, segments: 32 }, scene);
const material = new BABYLON.StandardMaterial('material', scene);
material.diffuseColor = BABYLON.Color3.FromHexString(p.color);
sphere.material = material;
BABYLON.MeshBuilder.CreateGround('ground', { width: 6, height: 6 }, scene);
psdc.onProps((v) => (material.diffuseColor = BABYLON.Color3.FromHexString(v.color)));

engine.runRenderLoop(() => {
  sphere.position.y = 1 + Math.abs(Math.sin(psdc.time * 2)) * 0.8;
  scene.render();
});
addEventListener('resize', () => {
  engine.setHardwareScalingLevel(1 / devicePixelRatio); // the render resolution can change
  engine.resize();
});
`,
  },
  zdog: {
    label: 'Zdog',
    group: '3D',
    docs: 'https://zzz.dog/api',
    props: { color: '#3d9bff', speed: 1 },
    code: `// Zdog: flat shapes in pseudo-3D. Drag to rotate (Interact).
import Zdog from 'zdog';

const p = psdc.params({ color: '#3d9bff', speed: { value: 1, min: 0, max: 4, step: 0.1 } });

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);

const illo = new Zdog.Illustration({ element: canvas, resize: true, dragRotate: true, zoom: Math.min(innerWidth, innerHeight) / 200 });
const box = new Zdog.Box({ addTo: illo, width: 60, height: 60, depth: 60, stroke: false, color: p.color });
psdc.onProps((v) => box.children.forEach((face) => (face.color = v.color)));

requestAnimationFrame(function animate() {
  illo.rotate.y += psdc.deltaTime * 0.8 * p.speed; // added up, so dragging still works
  illo.rotate.x += psdc.deltaTime * 0.3 * p.speed;
  illo.updateRenderGraph();
  requestAnimationFrame(animate);
});
`,
  },
  canvas: {
    label: 'Canvas 2D',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API',
    props: { size: 120, color: '#3d9bff' },
    code: `// Canvas 2D: draw with the canvas API; frame() runs every frame.
const p = psdc.params({ size: { value: 120, min: 20, max: 400 }, color: '#3d9bff' });

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
const ctx = canvas.getContext('2d');

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); // draw in CSS pixels
}
resize();
addEventListener('resize', resize);

requestAnimationFrame(function frame() {
  ctx.clearRect(0, 0, innerWidth, innerHeight); // transparent: the layers below show through
  ctx.save();
  ctx.translate(innerWidth / 2, innerHeight / 2);
  ctx.rotate(psdc.time);
  ctx.fillStyle = p.color;
  ctx.beginPath();
  ctx.roundRect(-p.size / 2, -p.size / 2, p.size, p.size, p.size / 6);
  ctx.fill();
  ctx.restore();
  requestAnimationFrame(frame);
});
`,
  },
  webgl: {
    label: 'WebGL 2 (no library)',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API',
    props: { speed: 1 },
    code: `// WebGL 2 with no library: one triangle covers the canvas and a fragment shader colours each pixel.
const p = psdc.params({ speed: { value: 1, min: 0, max: 4, step: 0.1 } });

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
const gl = canvas.getContext('webgl2', { premultipliedAlpha: true });

const vertex = \`#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }\`;
const fragment = \`#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  vec3 c = 0.5 + 0.5 * cos(time + uv.xyx + vec3(0, 2, 4));
  float a = 1.0 - smoothstep(0.34, 0.35, length((gl_FragCoord.xy - 0.5 * resolution) / resolution.y));
  color = vec4(c * a, a); // premultiplied alpha: transparent around the disc
}\`;

function compile(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}
const program = gl.createProgram();
gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
gl.linkProgram(program);
gl.useProgram(program);

gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
const position = gl.getAttribLocation(program, 'position');
gl.enableVertexAttribArray(position);
gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
const uResolution = gl.getUniformLocation(program, 'resolution');
const uTime = gl.getUniformLocation(program, 'time');

requestAnimationFrame(function frame() {
  const w = Math.round(innerWidth * devicePixelRatio);
  const h = Math.round(innerHeight * devicePixelRatio);
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  gl.viewport(0, 0, w, h);
  gl.uniform2f(uResolution, w, h);
  gl.uniform1f(uTime, psdc.time * p.speed);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  requestAnimationFrame(frame);
});
`,
  },
  svg: {
    label: 'SVG (no library)',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/SVG',
    props: { color: '#3d9bff', size: 0.3 },
    code: `// SVG: shapes are elements, so the DOM and CSS work on them. The circle breathes with the clock.
const p = psdc.params({ color: '#3d9bff', size: { value: 0.3, min: 0.05, max: 0.5, step: 0.01 } });

const NS = 'http://www.w3.org/2000/svg';
const svg = document.createElementNS(NS, 'svg');
svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
document.body.append(svg);
const circle = document.createElementNS(NS, 'circle');
svg.append(circle);

requestAnimationFrame(function frame() {
  const s = Math.min(innerWidth, innerHeight);
  circle.setAttribute('cx', innerWidth / 2);
  circle.setAttribute('cy', innerHeight / 2);
  circle.setAttribute('r', s * p.size * (0.8 + 0.2 * Math.sin(psdc.time * 2)));
  circle.setAttribute('fill', p.color);
  requestAnimationFrame(frame);
});
`,
  },
  html: {
    label: 'HTML + JS',
    group: 'Built-in',
    docs: 'https://developer.mozilla.org/en-US/docs/Web/HTML',
    props: { text: 'Hello from a code layer', color: '#ffffff' },
    code: `// HTML + JS: the layer is a page, so any HTML, CSS and DOM code works.
const p = psdc.params({ text: 'Hello from a code layer', color: '#ffffff' });

const title = document.createElement('h1');
title.style.cssText = 'position:fixed;left:50%;top:50%;margin:0;font:700 clamp(24px, 8vw, 96px)/1.1 system-ui;white-space:nowrap';
document.body.append(title);

requestAnimationFrame(function frame() {
  title.textContent = p.text;
  title.style.color = p.color;
  title.style.transform = \`translate(-50%, -50%) translateY(\${Math.sin(psdc.time * 2) * 12}px)\`;
  requestAnimationFrame(frame);
});
`,
  },
  glsl: {
    label: 'GLSL shader',
    group: 'Shaders & WebGL',
    docs: 'https://thebookofshaders.com/',
    props: { speed: 1, size: 0.35 },
    code: `// Shadertoy style: mainImage runs for every pixel; iTime, iResolution and iMouse are built in,
// so shaders pasted from Shadertoy work. A uniform with a comment becomes a control.
uniform float u_speed; // value=1 min=0 max=4 label=Speed
uniform float u_size; // value=0.35 min=0.05 max=0.5 label=Size

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = 0.5 + 0.5 * cos(iTime * u_speed + uv.xyx + vec3(0, 2, 4)); // Shadertoy's default colours
  // a soft disc, transparent around it so the layers below show through
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float a = 1.0 - smoothstep(u_size - 0.01, u_size, length(p));
  fragColor = vec4(col * a, a); // premultiplied alpha
}
`,
  },
  ogl: {
    label: 'OGL',
    group: 'Shaders & WebGL',
    docs: 'https://github.com/oframe/ogl',
    props: { speed: 1 },
    code: `// OGL: a small WebGL library. A Triangle covers the canvas; the Program's shaders colour it.
import { Renderer, Program, Mesh, Triangle } from 'ogl';

const p = psdc.params({ speed: { value: 1, min: 0, max: 4, step: 0.1 } });

const renderer = new Renderer({ dpr: devicePixelRatio, alpha: true, premultipliedAlpha: true });
const gl = renderer.gl;
document.body.append(gl.canvas);
gl.clearColor(0, 0, 0, 0);

const program = new Program(gl, {
  vertex: \`
    attribute vec2 uv;
    attribute vec2 position;
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position, 0.0, 1.0); }\`,
  fragment: \`
    precision highp float;
    uniform float uTime;
    varying vec2 vUv;
    void main() {
      vec3 c = 0.5 + 0.5 * cos(uTime + vUv.xyx + vec3(0, 2, 4));
      float a = 1.0 - smoothstep(0.34, 0.35, length(vUv - 0.5));
      gl_FragColor = vec4(c * a, a);
    }\`,
  uniforms: { uTime: { value: 0 } },
});
const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

function resize() {
  renderer.dpr = devicePixelRatio;
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
resize();

requestAnimationFrame(function update() {
  program.uniforms.uTime.value = psdc.time * p.speed;
  renderer.render({ scene: mesh });
  requestAnimationFrame(update);
});
`,
  },
  regl: {
    label: 'regl',
    group: 'Shaders & WebGL',
    docs: 'https://github.com/regl-project/regl/blob/main/API.md',
    props: { color: '#3d9bff' },
    code: `// regl: describe a draw command (shaders, attributes, uniforms) once, then call it every frame.
import createREGL from 'regl';

const p = psdc.params({ color: '#3d9bff' });
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const regl = createREGL({ pixelRatio: devicePixelRatio, attributes: { alpha: true, premultipliedAlpha: true } });
const drawTriangle = regl({
  vert: \`
    precision mediump float;
    attribute vec2 position;
    uniform float angle, aspect;
    void main() {
      vec2 p = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * position * 0.6;
      gl_Position = vec4(p.x / aspect, p.y, 0.0, 1.0);
    }\`,
  frag: \`
    precision mediump float;
    uniform vec3 color;
    void main() { gl_FragColor = vec4(color, 1.0); }\`,
  attributes: { position: [[0, 1], [-0.87, -0.5], [0.87, -0.5]] },
  uniforms: {
    color: () => rgb(p.color),
    angle: () => psdc.time,
    aspect: ({ viewportWidth, viewportHeight }) => viewportWidth / viewportHeight,
  },
  count: 3,
});

regl.frame(() => {
  regl.clear({ color: [0, 0, 0, 0] }); // transparent
  drawTriangle();
});
`,
  },
  hydra: {
    label: 'Hydra',
    group: 'Shaders & WebGL',
    docs: 'https://hydra.ojack.xyz/api/',
    props: { frequency: 20, speed: 0.1 },
    code: `// Hydra: live-coded video synthesis. Chain a source and effects, end with .out().
import Hydra from 'hydra-synth';

const p = psdc.params({ frequency: { value: 20, min: 1, max: 60 }, speed: { value: 0.1, min: 0, max: 1, step: 0.01 } });

const canvas = document.createElement('canvas');
canvas.width = innerWidth * devicePixelRatio;
canvas.height = innerHeight * devicePixelRatio;
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
const h = new Hydra({ canvas, detectAudio: false, makeGlobal: false, width: canvas.width, height: canvas.height }).synth;
addEventListener('resize', () => h.setResolution(innerWidth * devicePixelRatio, innerHeight * devicePixelRatio));

h.osc(() => p.frequency, () => p.speed, 0.8).out();
`,
  },
  pixi: {
    label: 'PixiJS',
    group: '2D',
    docs: 'https://pixijs.com/8.x/guides',
    props: { color: '#3d9bff', size: 120 },
    code: `// PixiJS: an Application with a stage of display objects; the ticker runs every frame.
import { Application, Graphics } from 'pixi.js';

const p = psdc.params({ color: '#3d9bff', size: { value: 120, min: 20, max: 400 } });

const app = new Application();
await app.init({ resizeTo: window, backgroundAlpha: 0, antialias: true, resolution: devicePixelRatio, autoDensity: true });
document.body.append(app.canvas);
addEventListener('resize', () => (app.renderer.resolution = devicePixelRatio)); // render resolution changes

const shape = new Graphics().roundRect(-50, -50, 100, 100, 18).fill(0xffffff);
app.stage.addChild(shape);

app.ticker.add(() => {
  shape.position.set(app.screen.width / 2, app.screen.height / 2);
  shape.rotation = psdc.time;
  shape.scale.set(p.size / 100);
  shape.tint = p.color;
});
`,
  },
  two: {
    label: 'Two.js',
    group: '2D',
    docs: 'https://two.js.org/docs/',
    props: { color: '#3d9bff', radius: 60 },
    code: `// Two.js: make shapes once, then change them on every 'update'.
import Two from 'two.js';

const p = psdc.params({ color: '#3d9bff', radius: { value: 60, min: 10, max: 300 } });

const two = new Two({ fitted: true, autostart: true }).appendTo(document.body);
const circle = two.makeCircle(0, 0, 1);
circle.noStroke();

two.bind('update', () => {
  const t = psdc.time;
  circle.translation.set(two.width / 2 + (Math.cos(t) * two.width) / 4, two.height / 2 + (Math.sin(t) * two.height) / 4);
  circle.radius = p.radius;
  circle.fill = p.color;
});
`,
  },
  paper: {
    label: 'Paper.js',
    group: '2D',
    docs: 'http://paperjs.org/reference/global/',
    props: { color: '#3d9bff', radius: 60 },
    code: `// Paper.js: vector paths in a scene graph; view.onFrame runs every frame.
import paper from 'paper';

const p = psdc.params({ color: '#3d9bff', radius: { value: 60, min: 10, max: 300 } });

const canvas = document.createElement('canvas');
canvas.setAttribute('resize', ''); // paper.js resizes it with the window
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
paper.setup(canvas);

const circle = new paper.Path.Circle({ center: paper.view.center, radius: 50 });

paper.view.onFrame = () => {
  const t = psdc.time;
  const { width, height } = paper.view.size;
  circle.position = paper.view.center.add(new paper.Point((Math.cos(t) * width) / 4, (Math.sin(t) * height) / 4));
  circle.scale(p.radius / (circle.bounds.width / 2));
  circle.fillColor = p.color;
};
`,
  },
  d3: {
    label: 'D3',
    group: 'Data',
    docs: 'https://d3js.org/',
    props: { count: 12, color: '#3d9bff' },
    code: `// D3: join data to elements, then set their attributes from the data.
import * as d3 from 'd3';

const p = psdc.params({ count: { value: 12, min: 1, max: 60, step: 1 }, color: '#3d9bff' });

const svg = d3.select('body').append('svg').style('position', 'fixed').style('inset', '0').attr('width', '100%').attr('height', '100%');

d3.timer(() => {
  const w = innerWidth, h = innerHeight, t = psdc.time;
  svg
    .selectAll('circle')
    .data(d3.range(p.count))
    .join('circle')
    .attr('cx', (d) => ((d + 0.5) / p.count) * w)
    .attr('cy', (d) => h / 2 + Math.sin(t * 2 + d * 0.6) * h * 0.25)
    .attr('r', Math.min(w / p.count, h) * 0.3)
    .attr('fill', p.color);
});
`,
  },
  matter: {
    label: 'Matter.js',
    group: 'Physics',
    docs: 'https://brm.io/matter-js/docs/',
    props: { gravity: 1 },
    code: `// Matter.js: an engine simulates bodies, a renderer draws them and a runner steps both.
import Matter from 'matter-js';

const { Engine, Render, Runner, Bodies, Composite } = Matter;
const p = psdc.params({ gravity: { value: 1, min: -1, max: 3, step: 0.1 } });

const engine = Engine.create();
engine.gravity.y = p.gravity;
psdc.onProps((v) => (engine.gravity.y = v.gravity));
const w = innerWidth, h = innerHeight;
const render = Render.create({
  element: document.body,
  engine,
  options: { width: w, height: h, wireframes: false, background: 'transparent', pixelRatio: devicePixelRatio },
});

Composite.add(engine.world, [
  Bodies.rectangle(w * 0.45, h * 0.2, 80, 80),
  Bodies.rectangle(w * 0.55, h * 0.02, 80, 80),
  Bodies.rectangle(w / 2, h - 20, w * 0.8, 40, { isStatic: true }),
]);

Render.run(render);
Runner.run(Runner.create(), engine);
`,
  },
  tone: {
    label: 'Tone.js',
    group: 'Audio',
    docs: 'https://tonejs.github.io/docs/',
    props: { note: 'C4', bpm: 100 },
    code: `// Tone.js: a synth plays a note on every beat. Browsers start sound only after a click:
// turn on Interact, then click the layer.
import * as Tone from 'tone';

const p = psdc.params({ note: { value: 'C4', options: ['C3', 'E3', 'G3', 'C4', 'E4', 'G4', 'C5'] }, bpm: { value: 100, min: 40, max: 200 } });

const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block';
document.body.append(canvas);
const ctx = canvas.getContext('2d');

const synth = new Tone.Synth().toDestination();
let pulse = 0;
const loop = new Tone.Loop((time) => {
  synth.triggerAttackRelease(p.note, '8n', time);
  Tone.getDraw().schedule(() => (pulse = 1), time);
}, '4n');
addEventListener(
  'pointerdown',
  async () => {
    await Tone.start();
    Tone.getTransport().bpm.value = p.bpm;
    loop.start(0);
    Tone.getTransport().start();
  },
  { once: true },
);
psdc.onProps((v) => (Tone.getTransport().bpm.value = v.bpm));

requestAnimationFrame(function frame() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const playing = Tone.getContext().state === 'running';
  pulse *= 0.9;
  ctx.fillStyle = playing ? '#3d9bff' : 'rgba(255, 255, 255, 0.5)';
  ctx.beginPath();
  ctx.arc(innerWidth / 2, innerHeight / 2, Math.min(innerWidth, innerHeight) * (0.15 + 0.1 * pulse), 0, Math.PI * 2);
  ctx.fill();
  if (!playing) {
    ctx.font = '600 14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('Click to start the sound', innerWidth / 2, innerHeight * 0.85);
  }
  requestAnimationFrame(frame);
});
`,
  },
};

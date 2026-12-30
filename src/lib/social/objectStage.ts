import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { boundsOf, type BuiltObject } from '@/lib/social/objectScene';

/**
 * Draws every 3D object on the page with one WebGL context: browsers allow only a few, and a feed may
 * hold many objects. Each view keeps a plain canvas of its own, and a frame is copied into it. Only
 * views on the screen are drawn, and only while something in them changes.
 */
const FOV = 32;
const DISTANCE = 1 / Math.sin(THREE.MathUtils.degToRad(FOV / 2));
/** One slow round. */
const ROUND = 16;

interface View {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  built: BuiltObject;
  still: boolean;
  seen: boolean;
  dirty: boolean;
  /** Seconds of turning left. */
  turning: number;
  onDrawn?: () => void;
}
export interface ObjectView {
  spin: (on: boolean) => void;
  /** Turns it by hand, in radians. */
  turn: (across: number, up: number) => void;
  zoom: (by: number) => void;
  dispose: () => void;
}
export interface ViewOptions {
  /** Every touch turns it and the wheel zooms. Otherwise the page still scrolls through it. */
  whole?: boolean;
  /** No movement of its own. */
  still?: boolean;
  /** Seconds it turns by itself. */
  turning: number;
  onDrawn?: () => void;
  onGrab?: () => void;
}

const views = new Set<View>();
let renderer: THREE.WebGLRenderer | undefined;
let frame = 0;
let last = 0;
let closing: ReturnType<typeof setTimeout> | undefined;

function wake() {
  if (!frame) { last = performance.now(); frame = requestAnimationFrame(draw); }
}

function draw(now: number) {
  frame = 0;
  const passed = Math.min(0.1, Math.max(0, now - last) / 1000);
  last = now;
  let busy = false;
  for (const view of views) {
    if (!view.seen || !renderer) continue;
    const moves = view.built.moves && !view.still;
    view.controls.autoRotate = view.turning > 0;
    if (view.turning > 0) view.turning -= passed;
    const turned = view.controls.update(passed);
    if (moves) view.built.pose(Date.now() / 1000);
    if (turned || moves || view.dirty) { view.dirty = false; paint(view); }
    busy ||= turned || moves || view.turning > 0;
  }
  if (busy) wake();
}

function paint({ canvas, context, scene, camera, built, onDrawn }: View) {
  const { width, height } = canvas;
  if (!renderer || !width || !height) return;
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x < width || size.y < height) renderer.setSize(Math.max(size.x, width), Math.max(size.y, height), false);
  // three measures a point as if the view were 90 degrees tall and as tall as the whole canvas.
  const scale = scene.userData.scale as number;
  for (const { material, size: own } of built.group.userData.sizes as { material: THREE.PointsMaterial; size: number }[]) {
    material.size = own * scale * camera.projectionMatrix.elements[5] * height / renderer.domElement.height;
  }
  renderer.setViewport(0, 0, width, height);
  renderer.setScissor(0, 0, width, height);
  renderer.render(scene, camera);
  context.clearRect(0, 0, width, height);
  context.drawImage(renderer.domElement, 0, renderer.domElement.height - height, width, height, 0, 0, width, height);
  onDrawn?.();
}

function open(): THREE.WebGLRenderer {
  clearTimeout(closing);
  if (renderer) return renderer;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(1);
  renderer.setScissorTest(true);
  renderer.domElement.addEventListener('webglcontextrestored', () => { for (const view of views) view.dirty = true; wake(); });
  return renderer;
}

/** Shows an object in a canvas. Throws where 3D can't be drawn. */
export function showObject(canvas: HTMLCanvasElement, built: BuiltObject, { whole, still = false, turning, onDrawn, onGrab }: ViewOptions): ObjectView {
  open();
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 60);
  const sphere = boundsOf(built);
  built.pose(Date.now() / 1000);
  if (still && built.moves) rest(built);
  // Every object fills the same room, whatever its own measure.
  const middle = new THREE.Group();
  const scale = 1 / sphere.radius;
  middle.scale.setScalar(scale);
  middle.position.copy(sphere.center).multiplyScalar(-scale);
  middle.add(built.group);
  scene.userData.scale = scale;
  scene.add(middle, camera, new THREE.HemisphereLight(0xffffff, 0xb0b0b8, 2.3));
  // The light comes with the viewer, so no side is ever lost in the dark.
  const lamp = new THREE.DirectionalLight(0xffffff, 1.5);
  lamp.position.set(-1.5, 2, 1);
  camera.add(lamp, lamp.target);
  lamp.target.position.set(0, 0, -4);
  camera.position.set(0.55, 0.32, 1).setLength(DISTANCE);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.enableZoom = !!whole;
  controls.autoRotateSpeed = 60 / ROUND;
  canvas.style.touchAction = whole ? 'none' : 'pan-y';
  const view: View = { canvas, context, scene, camera, controls, built, still, seen: false, dirty: true, turning: still ? 0 : turning, onDrawn };
  controls.addEventListener('start', () => { view.turning = 0; onGrab?.(); wake(); });
  controls.addEventListener('change', () => { view.dirty = true; wake(); });

  const fit = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (!width || !height || (canvas.width === width && canvas.height === height && !view.dirty)) return;
    canvas.width = width;
    canvas.height = height;
    camera.aspect = width / height;
    // A tall view is narrower than the object: step back until its width fits.
    camera.zoom = Math.min(1, camera.aspect);
    camera.updateProjectionMatrix();
    view.dirty = true;
    wake();
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(canvas);
  const sight = new IntersectionObserver((entries) => {
    view.seen = entries[entries.length - 1].isIntersecting;
    if (view.seen) wake();
  });
  sight.observe(canvas);
  controls.minDistance = DISTANCE * 0.25;
  controls.maxDistance = DISTANCE * 2.5;
  views.add(view);

  return {
    spin: (on) => { view.turning = on ? Infinity : 0; wake(); },
    turn: (across, up) => {
      const at = new THREE.Spherical().setFromVector3(camera.position);
      at.theta += across;
      at.phi = Math.min(Math.PI - 0.05, Math.max(0.05, at.phi + up));
      camera.position.setFromSpherical(at);
      view.turning = 0;
      view.dirty = true;
      wake();
    },
    zoom: (by) => {
      camera.position.setLength(Math.min(controls.maxDistance, Math.max(controls.minDistance, camera.position.length() * by)));
      view.dirty = true;
      wake();
    },
    dispose: () => {
      views.delete(view);
      sizes.disconnect();
      sight.disconnect();
      controls.dispose();
      if (!views.size) {
        // The next page often has one too.
        clearTimeout(closing);
        closing = setTimeout(() => { if (!views.size) { renderer?.dispose(); renderer?.forceContextLoss(); renderer = undefined; } }, 5000);
      }
    },
  };
}

/** As it was written, for a reader who asked for less movement. */
function rest(built: BuiltObject) {
  built.group.traverse((item) => { if (item.userData.moves) { item.matrix.identity(); item.matrixWorldNeedsUpdate = true; } });
}

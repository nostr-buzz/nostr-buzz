import * as THREE from 'three';

import { BUZZ_EVENT } from '@/contexts/BuzzContext';

import { BEE_LAYOUT, bakeStudio, createBeeModel, disposeTree, flapWings } from './beeModel';

/**
 * The nostr.buzz bee (see beeModel.ts) rendered like a glossy vinyl toy in a soft photo studio.
 *
 * Animations: fluttering wings, hover + sway, blinking eye, head that glances
 * around / follows the pointer, wobbling antennae and an excited "buzz" mode.
 */

export interface BeeSceneOptions {
  /** Follow the pointer with the head and buzz on click. */
  interactive?: boolean;
  /** Render a single still frame (prefers-reduced-motion). */
  reducedMotion?: boolean;
  /** Called after the first frame has been drawn. */
  onReady?: () => void;
  /** Draw the soft floor shadow (default true). Turned off for logo/icon renders. */
  shadow?: boolean;
}

function canvas2d(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

function shadowTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = canvas2d(256, 256);
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(0,0,0,0.55)');
  gradient.addColorStop(0.5, 'rgba(0,0,0,0.2)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

export class BeeScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(16, 1, 0.1, 200);
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envTarget: THREE.WebGLRenderTarget;

  private readonly hover = new THREE.Group();
  private readonly model = createBeeModel();
  private readonly bee = this.model.root;
  private readonly head = this.model.head;
  private readonly antennae = this.model.antennae;
  /** Near eye (always visible) and far eye (shows when the head turns towards the viewer). */
  private readonly eyes = this.model.eyes;
  private readonly wings = this.model.wings;
  private readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly frameCenter = new THREE.Vector3();
  private frameRadius = 2.5;

  private readonly pointer = new THREE.Vector2();
  private readonly look = new THREE.Vector2();
  private readonly glance = new THREE.Vector2();
  private pointerActiveUntil = 0;
  private nextGlance = 0;
  private nextBlink = 0;
  private blinkStart = -1;
  private doubleBlink = false;
  private excitedUntil = 0;

  private frame = 0;
  private running = false;
  private readyFired = false;
  /** When the entrance ("pop in") animation started: the first rendered frame. */
  private introStart = -1;
  private readonly start = performance.now();
  private readonly options: BeeSceneOptions;

  constructor(canvas: HTMLCanvasElement, options: BeeSceneOptions = {}) {
    this.options = options;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const studio = bakeStudio(this.renderer);
    this.pmrem = studio.pmrem;
    this.envTarget = studio.target;
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 1.15;

    this.addLights();
    this.scene.add(this.hover);
    this.hover.add(this.bee);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 3),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.5 }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.visible = options.shadow ?? true;
    this.scene.add(this.shadow);

    this.frameModel();

    this.nextBlink = 1500 + Math.random() * 1500;
    this.nextGlance = 1600;

    window.addEventListener(BUZZ_EVENT, this.buzz);
    if (options.interactive) {
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
      canvas.addEventListener('click', this.buzz);
    }
  }

  /* ------------------------------------------------------------------ */
  /*                               model                                */
  /* ------------------------------------------------------------------ */

  private addLights() {
    // Soft key from the top-left, like the logo, casting gentle self-shadows.
    const key = new THREE.DirectionalLight('#fffaf0', 1.5);
    key.position.set(-3.5, 5.5, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -3;
    key.shadow.camera.right = 3;
    key.shadow.camera.top = 3.2;
    key.shadow.camera.bottom = -3;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 20;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.04;
    key.shadow.radius = 6;

    const fill = new THREE.DirectionalLight('#ffffff', 0.7);
    fill.position.set(5, 0, 5);
    const rim = new THREE.DirectionalLight('#ffd27a', 1.4);
    rim.position.set(4, 3, -6);
    const ambient = new THREE.HemisphereLight('#ffffff', '#4a3a1c', 0.6);
    this.scene.add(key, fill, rim, ambient);
  }

  /** Centre the camera on the model and fit it (plus hover room) in view. */
  private frameModel() {
    this.hover.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.bee);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.frameCenter.copy(sphere.center);
    this.frameRadius = sphere.radius * 0.98 + 0.1;
    this.shadow.position.set(sphere.center.x - 0.1, box.min.y - 0.3, 0);
    this.updateCamera();
  }

  private updateCamera() {
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const fitHeight = this.frameRadius / Math.sin(vFov / 2);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const fitWidth = this.frameRadius / Math.sin(hFov / 2);
    const distance = Math.max(fitHeight, fitWidth);
    this.camera.position.set(this.frameCenter.x, this.frameCenter.y, this.frameCenter.z + distance);
    this.camera.lookAt(this.frameCenter);
    this.camera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------------ */
  /*                             lifecycle                              */
  /* ------------------------------------------------------------------ */

  setSize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.updateCamera();
    if (!this.running) this.renderFrame(performance.now());
  }

  play() {
    if (this.running || this.options.reducedMotion) {
      this.renderFrame(performance.now());
      return;
    }
    this.running = true;
    const loop = (now: number) => {
      if (!this.running) return;
      this.renderFrame(now);
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  pause() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  /** Get excited: faster wings, wide eye and a little shake. */
  buzz = () => {
    this.excitedUntil = performance.now() - this.start + 1500;
    if (!this.running) this.play();
  };

  private onPointerMove = (event: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0) return;
    const x = (event.clientX - (rect.left + rect.width / 2)) / Math.max(rect.width, 320);
    const y = (event.clientY - (rect.top + rect.height / 2)) / Math.max(rect.height, 320);
    this.pointer.set(THREE.MathUtils.clamp(x, -1.5, 1.5), THREE.MathUtils.clamp(y, -1.5, 1.5));
    this.pointerActiveUntil = performance.now() - this.start + 2500;
  };

  private renderFrame(now: number) {
    const t = (now - this.start) / 1000;
    const ms = now - this.start;
    const still = !!this.options.reducedMotion;
    const excitement = still ? 0 : THREE.MathUtils.clamp((this.excitedUntil - ms) / 1500, 0, 1);

    // Entrance: the bee pops in with a little overshoot and spins into its pose.
    // It starts on the first frame the bee is actually on screen and playing.
    if (this.introStart < 0 && this.running) this.introStart = ms;
    const intro = still ? 1 : this.introStart < 0 ? 0 : THREE.MathUtils.clamp((ms - this.introStart) / 750, 0, 1);
    const overshoot = 1.7;
    const eased = intro >= 1 ? 1 : 1 + (overshoot + 1) * Math.pow(intro - 1, 3) + overshoot * Math.pow(intro - 1, 2);
    this.hover.scale.setScalar(Math.max(0.001, eased));
    const spin = (1 - THREE.MathUtils.smootherstep(intro, 0, 1)) * -0.9;

    if (!still) {
      // Gentle hover, sway and a hint of squash & stretch.
      const bob = Math.sin(t * 1.8) * 0.09;
      this.hover.position.y = bob;
      this.hover.rotation.z = Math.sin(t * 1.2) * 0.04;
      this.hover.rotation.y = Math.sin(t * 0.7) * 0.12 + spin;
      this.hover.position.x = excitement > 0 ? Math.sin(t * 68) * 0.07 * excitement : 0;
      const stretch = 1 + Math.cos(t * 1.8) * 0.01;
      this.bee.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
      this.shadow.scale.setScalar((1 - bob) * Math.max(0.001, eased));
      this.shadow.material.opacity = 0.45 - bob;

      // Wings: a fast in-plane beat plus a twist that catches the light.
      flapWings(this.wings, t, 40 + excitement * 40, 0.2 + excitement * 0.12);

      // Antennae wobble behind the hover, each a little out of step with the other.
      this.antennae.forEach((antenna, i) => {
        antenna.rotation.z = Math.sin(t * 2.4 - 0.8 - i * 0.6) * 0.09 + excitement * Math.sin(t * 42 + i * 1.3) * 0.12;
      });

      // Look at the pointer while it moves, otherwise glance around now and then —
      // including turning to face the viewer, which shows both eyes.
      if (ms < this.pointerActiveUntil) {
        this.glance.copy(this.pointer);
      } else if (ms > this.nextGlance) {
        const roll = Math.random();
        if (roll < 0.35) this.glance.set(0.15, 0);
        else if (roll < 0.6) this.glance.set(-1.1, -0.05);
        else this.glance.set(-1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 0.9);
        this.nextGlance = ms + 1300 + Math.random() * 2400;
      }
      this.look.lerp(this.glance, 0.06);

      if (ms > this.nextBlink && this.blinkStart < 0) {
        this.blinkStart = ms;
        this.doubleBlink = Math.random() < 0.25;
      }
    }

    // The bee faces right: looking right turns the face slightly away, looking left turns it
    // all the way round towards the viewer (up to ~75°), revealing the second eye.
    const yaw = this.look.x >= 0 ? this.look.x * 0.35 : this.look.x * 0.9;
    this.head.rotation.y = BEE_LAYOUT.headYaw + THREE.MathUtils.clamp(yaw, -1.0, 0.45);
    this.head.rotation.x = this.look.y * 0.3;
    this.head.rotation.z = -this.look.y * 0.12;

    let lid = 1;
    if (this.blinkStart >= 0) {
      const duration = this.doubleBlink ? 400 : 170;
      const p = (ms - this.blinkStart) / duration;
      if (p >= 1) {
        this.blinkStart = -1;
        this.nextBlink = ms + 2000 + Math.random() * 3200;
      } else {
        const phase = this.doubleBlink ? (p * 2) % 1 : p;
        lid = 1 - Math.sin(phase * Math.PI) * 0.92;
      }
    }
    const wide = excitement > 0.2 ? 1.25 : 1;
    for (const eye of this.eyes) eye.scale.set(wide, lid * wide, 1);

    this.renderer.render(this.scene, this.camera);

    if (!this.readyFired) {
      this.readyFired = true;
      this.options.onReady?.();
    }
  }

  dispose() {
    this.pause();
    window.removeEventListener(BUZZ_EVENT, this.buzz);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('click', this.buzz);
    disposeTree(this.scene);
    this.envTarget.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}

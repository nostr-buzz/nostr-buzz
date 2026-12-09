import * as THREE from 'three';

/**
 * The nostr.buzz bee, rebuilt in three.js from the brand logo's proportions (side view: round
 * striped body, head top-right with one white eye, curled antennae, two wings top-left,
 * chat-bubble stinger bottom-left). Shared by the animated logo bee and the buzz effects, so
 * every 3D bee in the app is the same bee.
 */

export const BEE_COLORS = {
  black: '#36363b',
  yellow: '#f6b10a',
  wing: '#eeeef0',
  eye: '#ffffff',
};

/**
 * Logo layout in "body units" (body radius = 1, x right, y up, z towards the viewer),
 * measured from the brand artwork.
 */
export const BEE_LAYOUT = {
  head: { center: new THREE.Vector3(0.69, 1.17, 0.32), radius: 0.56 },
  eye: { spread: 42, lift: 0.36, size: new THREE.Vector3(0.1, 0.122, 0.04) },
  /** Resting head turn towards the viewer, so the near eye lands where it is in the logo. */
  headYaw: -0.42,
  /** Antennae: distance from the head's centre plane at the base and at the curl. */
  antenna: { base: 0.21, tip: 0.33 },
  stingerDirection: new THREE.Vector2(-0.58, -0.82),
  /** Stripes are slices perpendicular to this axis (tilted 32° towards the head, like the logo). */
  stripeAxis: new THREE.Vector3(0.53, 0.85, 0).normalize(),
  /** [yellow band 1 from, to, yellow band 2 from, to] along the stripe axis, measured from the logo. */
  bands: new THREE.Vector4(0.19, 0.6, -0.66, -0.26),
};

export interface BeeWing {
  pivot: THREE.Group;
  twist: THREE.Group;
  baseZ: number;
  phase: number;
}

export interface BeeModel {
  /** The whole bee, body centre at the origin, facing +x. */
  root: THREE.Group;
  head: THREE.Group;
  /** Near eye (always visible) and far eye (shows when the head turns towards the viewer). */
  eyes: THREE.Group[];
  antennae: THREE.Group[];
  wings: BeeWing[];
}

/** A small HDR photo studio (gradient dome + softboxes), used only for reflections. */
export function studioEnvironment(): THREE.Scene {
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(20, 64, 32);
  const colors: number[] = [];
  const bottom = new THREE.Color('#151517');
  const horizon = new THREE.Color('#5a5754');
  const top = new THREE.Color('#c9c7c3');
  const position = dome.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i) / 20;
    const color = t < 0 ? bottom.clone().lerp(horizon, 1 + t) : horizon.clone().lerp(top, t);
    colors.push(color.r, color.g, color.b);
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  env.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  const softbox = (w: number, h: number, color: string, intensity: number, pos: [number, number, number]) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    panel.position.set(...pos);
    panel.lookAt(0, 0, 0);
    env.add(panel);
  };
  softbox(10, 7, '#ffffff', 5, [-7, 8, 9]); // key, top-front-left (like the logo)
  softbox(6, 8, '#ffffff', 1.6, [11, 1, 6]); // fill, right
  softbox(12, 2.5, '#ffffff', 2.4, [0, 13, 0]); // top strip
  softbox(3, 10, '#ffc34d', 2.2, [8, 2, -9]); // warm rim, back-right
  return env;
}

/** Bakes the studio into a reflection map for `renderer`, freeing the studio scene. */
export function bakeStudio(renderer: THREE.WebGLRenderer): { pmrem: THREE.PMREMGenerator; target: THREE.WebGLRenderTarget } {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = studioEnvironment();
  const target = pmrem.fromScene(env, 0.04);
  env.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    }
  });
  return { pmrem, target };
}

/** Glossy black/yellow stripes computed per pixel, so bands stay straight and evenly wide. */
function stripedBodyMaterial(): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.5,
    clearcoat: 0.25,
    clearcoatRoughness: 0.42,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStripeAxis = { value: BEE_LAYOUT.stripeAxis };
    shader.uniforms.uBands = { value: BEE_LAYOUT.bands };
    shader.uniforms.uBlack = { value: new THREE.Color(BEE_COLORS.black) };
    shader.uniforms.uYellow = { value: new THREE.Color(BEE_COLORS.yellow) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBeeObjectPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBeeObjectPosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vBeeObjectPosition;',
          'uniform vec3 uStripeAxis;',
          'uniform vec4 uBands;',
          'uniform vec3 uBlack;',
          'uniform vec3 uYellow;',
        ].join('\n'),
      )
      .replace(
        '#include <map_fragment>',
        [
          'float beeS = dot(normalize(vBeeObjectPosition), uStripeAxis);',
          'float beeAA = max(fwidth(beeS) * 1.5, 0.002);',
          'float beeBand1 = smoothstep(uBands.x - beeAA, uBands.x + beeAA, beeS) * (1.0 - smoothstep(uBands.y - beeAA, uBands.y + beeAA, beeS));',
          'float beeBand2 = smoothstep(uBands.z - beeAA, uBands.z + beeAA, beeS) * (1.0 - smoothstep(uBands.w - beeAA, uBands.w + beeAA, beeS));',
          'diffuseColor.rgb *= mix(uBlack, uYellow, clamp(beeBand1 + beeBand2, 0.0, 1.0));',
        ].join('\n'),
      );
  };
  material.customProgramCacheKey = () => 'nostr-buzz-bee-stripes';
  return material;
}

/**
 * Builds the bee. `detail` scales every mesh's segment count: 1 for the large logo bee, less
 * for small bees flying across the screen.
 */
export function createBeeModel(detail = 1): BeeModel {
  const seg = (count: number) => Math.max(6, Math.round(count * detail));
  const root = new THREE.Group();
  const head = new THREE.Group();
  const eyes: THREE.Group[] = [];
  const antennae: THREE.Group[] = [];
  const wings: BeeWing[] = [];

  // Soft satin plastic, like the logo render (gentle highlights, no mirror shine).
  const vinyl = (color: string, roughness: number) =>
    new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: 0.22, clearcoatRoughness: 0.45 });
  const black = vinyl(BEE_COLORS.black, 0.56);
  const solid = (mesh: THREE.Mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // Body
  const body = solid(new THREE.Mesh(new THREE.SphereGeometry(1, seg(128), seg(96)), stripedBodyMaterial()));
  body.scale.set(1, 1, 0.94);
  root.add(body);

  // Stinger: a pointed chat-bubble tail at the bottom-left that hooks slightly downwards
  // (profile runs bottom → top so normals face outwards).
  const stingerProfile = [
    new THREE.Vector2(0, -0.62),
    new THREE.Vector2(0.02, -0.6),
    new THREE.Vector2(0.07, -0.5),
    new THREE.Vector2(0.15, -0.35),
    new THREE.Vector2(0.25, -0.17),
    new THREE.Vector2(0.34, 0.02),
    new THREE.Vector2(0.4, 0.2),
  ];
  const stingerGeometry = new THREE.LatheGeometry(stingerProfile, seg(64));
  const stingerPositions = stingerGeometry.getAttribute('position');
  for (let i = 0; i < stingerPositions.count; i++) {
    const depth = Math.max(0, -stingerPositions.getY(i));
    stingerPositions.setX(i, stingerPositions.getX(i) - depth * depth * 0.28);
  }
  stingerGeometry.computeVertexNormals();
  const stinger = solid(new THREE.Mesh(stingerGeometry, black));
  const stingerDirection = new THREE.Vector3(BEE_LAYOUT.stingerDirection.x, BEE_LAYOUT.stingerDirection.y, 0).normalize();
  stinger.position.copy(stingerDirection.clone().multiplyScalar(0.78));
  stinger.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), stingerDirection);
  root.add(stinger);

  // Head
  head.position.copy(BEE_LAYOUT.head.center);
  const skull = solid(new THREE.Mesh(new THREE.SphereGeometry(BEE_LAYOUT.head.radius, seg(96), seg(64)), vinyl(BEE_COLORS.black, 0.52)));
  head.add(skull);
  root.add(head);

  // Eyes: the logo's white ovals, one on each side of the face. In the logo pose only the
  // near one shows; when the head turns towards the viewer both become visible.
  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    color: BEE_COLORS.eye,
    roughness: 0.18,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    emissive: '#ffffff',
    emissiveIntensity: 0.12,
  });
  const eyeGeometry = new THREE.SphereGeometry(1, seg(48), seg(32));
  for (const side of [1, -1]) {
    // Eyes sit ±42° either side of the face's centre line (+x), slightly above it.
    const angle = THREE.MathUtils.degToRad(BEE_LAYOUT.eye.spread) * side;
    const direction = new THREE.Vector3(Math.cos(angle), BEE_LAYOUT.eye.lift, Math.sin(angle)).normalize();
    const eye = new THREE.Group();
    eye.position.copy(direction.clone().multiplyScalar(BEE_LAYOUT.head.radius - 0.01));
    eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
    const white = new THREE.Mesh(eyeGeometry, eyeMaterial);
    white.scale.copy(BEE_LAYOUT.eye.size);
    eye.add(white);
    head.add(eye);
    eyes.push(eye);
  }

  // Antennae: two thick curled stalks on top of the head, one either side of the centre
  // line and splayed a little outwards. In the logo pose the far one hides behind the near one.
  for (const side of [1, -1]) {
    const z = (spread: number) => side * spread;
    const base = new THREE.Vector3(-0.18, 0.46, z(BEE_LAYOUT.antenna.base));
    const curve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-0.18, 0.42, z(BEE_LAYOUT.antenna.base)),
        new THREE.Vector3(-0.25, 0.62, z(BEE_LAYOUT.antenna.base + 0.03)),
        new THREE.Vector3(-0.26, 0.8, z(BEE_LAYOUT.antenna.tip - 0.02)),
        new THREE.Vector3(-0.16, 0.92, z(BEE_LAYOUT.antenna.tip)),
        new THREE.Vector3(-0.03, 0.9, z(BEE_LAYOUT.antenna.tip)),
      ].map((point) => point.sub(base)),
    );
    const antenna = new THREE.Group();
    antenna.position.copy(base);
    const stalk = solid(new THREE.Mesh(new THREE.TubeGeometry(curve, seg(96), 0.088, seg(28)), black));
    const tip = solid(new THREE.Mesh(new THREE.SphereGeometry(0.1, seg(32), seg(24)), black));
    tip.position.copy(curve.getPoint(1));
    antenna.add(stalk, tip);
    head.add(antenna);
    antennae.push(antenna);
  }

  // Two wings behind the head: a large one pointing up-left and a smaller one pointing left.
  const wingMaterial = new THREE.MeshPhysicalMaterial({
    color: BEE_COLORS.wing,
    roughness: 0.42,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
    sheen: 0.5,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color('#ffffff'),
    side: THREE.DoubleSide,
  });
  const wingGeometry = new THREE.SphereGeometry(1, seg(64), seg(48));
  const makeWing = (hinge: THREE.Vector3, angle: number, length: number, width: number, phase: number) => {
    const pivot = new THREE.Group();
    pivot.position.copy(hinge);
    pivot.rotation.set(0, 0.12, angle);
    const twist = new THREE.Group();
    const blade = new THREE.Mesh(wingGeometry, wingMaterial);
    blade.castShadow = true;
    blade.receiveShadow = true;
    blade.scale.set(width / 2, length / 2, 0.1);
    blade.position.y = length / 2;
    twist.add(blade);
    pivot.add(twist);
    root.add(pivot);
    wings.push({ pivot, twist, baseZ: angle, phase });
  };
  // Lower wing peeks out from behind the body; the big upper wing sits in front of its edge.
  makeWing(new THREE.Vector3(-0.35, 0.9, 0.02), 1.22, 1.02, 0.46, 0.7);
  makeWing(new THREE.Vector3(-0.03, 0.9, 0.46), 0.73, 1.6, 0.76, 0);

  return { root, head, eyes, antennae, wings };
}

/** Wing beat: a fast in-plane flap plus a twist that catches the light. */
export function flapWings(wings: readonly BeeWing[], seconds: number, speed: number, swing: number) {
  for (const wing of wings) {
    const beat = Math.sin(seconds * speed + wing.phase);
    wing.pivot.rotation.z = wing.baseZ + beat * swing;
    wing.twist.rotation.y = beat * 0.55;
  }
}

/** Frees every geometry, material and texture under `root`. */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
      object.geometry.dispose();
      const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
    }
  });
}

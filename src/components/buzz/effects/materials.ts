import * as THREE from 'three';

/**
 * Shaders for the buzz and bomb effects. Particles move on the GPU: each one gets its launch
 * velocity, delay, life and size once, and the vertex shader works out where it is at any time,
 * so a frame costs a few uniforms and one draw call per system, even on phones.
 *
 * Everything blends as premultiplied "over": a colour with alpha 0 adds light (fire, sparks),
 * with alpha 1 covers what is behind (smoke), and anything between works in light and dark
 * themes alike.
 */

/** Shared by every point material: pixels per world unit at distance 1, set on resize. */
export type PointScale = { value: number };

function premultiplied<T extends THREE.ShaderMaterial>(material: T, depthTest = true): T {
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = depthTest;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return material;
}

/** Position after `a` seconds for a launch velocity slowed by drag and pulled by gravity. */
const BALLISTIC = /* glsl */ `
vec3 ballistic(vec3 velocity, float a, float drag, vec3 gravity) {
  return velocity * (1.0 - exp(-drag * a)) / drag + 0.5 * gravity * a * a;
}
`;

const QUAD_UV_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** One quad per particle, with per-particle attributes (name: components). */
export function instancedQuads(count: number, attributes: Record<string, number>): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.getAttribute('position'));
  for (const [name, size] of Object.entries(attributes)) {
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * size), size));
  }
  geometry.instanceCount = count;
  return geometry;
}

/* ------------------------------------------------------------------ */
/*                       fire and smoke puffs                         */
/* ------------------------------------------------------------------ */

/**
 * Four billowy puff shapes in a 2x2 atlas, drawn once on the GPU: value-noise fbm cut by a
 * soft disc. Red holds coarse detail, green fine detail, alpha the density.
 */
export function bakePuffAtlas(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(512, 512, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const material = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.5;
        for (int i = 0; i < 5; i++) {
          value += amplitude * noise(p);
          p = p * 2.03 + 17.1;
          amplitude *= 0.5;
        }
        return value;
      }
      void main() {
        vec2 cell = floor(vUv * 2.0);
        vec2 p = fract(vUv * 2.0) * 2.0 - 1.0;
        float seed = cell.x + cell.y * 2.0;
        float coarse = fbm(p * 2.1 + seed * 13.7);
        float fine = fbm(p * 4.6 - seed * 7.3);
        float billow = coarse * 0.65 + fine * 0.35;
        float r = length(p);
        float density = smoothstep(0.98, 0.32, r + (billow - 0.5) * 0.8);
        density *= 1.0 - smoothstep(0.86, 1.0, r);
        gl_FragColor = vec4(billow, fine, 0.0, density);
      }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(previous);
  quad.geometry.dispose();
  material.dispose();
  return target;
}

export interface PuffUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uDrag: THREE.IUniform<number>;
  uGravity: THREE.IUniform<THREE.Vector3>;
  uGrow: THREE.IUniform<number>;
  uHeat: THREE.IUniform<number>;
  uCool: THREE.IUniform<number>;
  uHotAlpha: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  uAtlas: THREE.IUniform<THREE.Texture>;
}

/**
 * Billboards that start white-hot and cool through yellow, orange and ember red into smoke.
 * Per particle: aVelocity (xyz), aParams (delay s, life s, size, seed 0..1), aSpin (rad/s).
 */
export function puffMaterial(atlas: THREE.Texture): THREE.ShaderMaterial & { uniforms: PuffUniforms } {
  const uniforms: PuffUniforms = {
    uTime: { value: -1 },
    uDrag: { value: 3 },
    uGravity: { value: new THREE.Vector3() },
    uGrow: { value: 0.6 },
    uHeat: { value: 1.15 },
    uCool: { value: 1.5 },
    uHotAlpha: { value: 0.55 },
    uOpacity: { value: 1 },
    uAtlas: { value: atlas },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aVelocity;
      attribute vec4 aParams;
      attribute float aSpin;
      uniform float uTime;
      uniform float uDrag;
      uniform vec3 uGravity;
      uniform float uGrow;
      varying vec2 vUv;
      varying float vAge;
      varying float vSeed;
      ${BALLISTIC}
      void main() {
        float age = uTime - aParams.x;
        float life = aParams.y;
        vAge = age / life;
        vSeed = aParams.w;
        vUv = position.xy + 0.5;
        if (age < 0.0 || age > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 center = ballistic(aVelocity, age, uDrag, uGravity);
        float size = aParams.z * (0.3 + 0.7 * (1.0 - exp(-age * 7.0))) * (1.0 + uGrow * age);
        float angle = aSpin * age + aParams.w * 6.2831;
        float c = cos(angle);
        float s = sin(angle);
        vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
        vec4 view = modelViewMatrix * vec4(center, 1.0);
        view.xy += corner * size;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uHeat;
      uniform float uCool;
      uniform float uHotAlpha;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vAge;
      varying float vSeed;
      vec3 ramp(float h) {
        vec3 color = mix(vec3(0.13, 0.12, 0.12), vec3(0.5, 0.11, 0.03), smoothstep(0.0, 0.22, h));
        color = mix(color, vec3(1.0, 0.42, 0.05), smoothstep(0.22, 0.48, h));
        color = mix(color, vec3(1.0, 0.78, 0.26), smoothstep(0.48, 0.74, h));
        return mix(color, vec3(1.0, 0.97, 0.86), smoothstep(0.74, 1.0, h));
      }
      void main() {
        float cell = floor(vSeed * 3.999);
        vec2 offset = vec2(mod(cell, 2.0), floor(cell / 2.0)) * 0.5;
        vec4 puff = texture2D(uAtlas, offset + (0.015 + vUv * 0.97) * 0.5);
        float density = puff.a;
        if (density < 0.004) discard;
        float heat = clamp(uHeat - vAge * uCool + (puff.r - 0.5) * 0.45 - (1.0 - density) * 0.3, 0.0, 1.0);
        float fade = smoothstep(0.0, 0.05, vAge) * (1.0 - smoothstep(0.55, 1.0, vAge));
        vec3 color = ramp(heat) * (0.72 + 0.56 * puff.g);
        float alpha = density * fade * uOpacity;
        float smoke = 1.0 - smoothstep(0.18, 0.62, heat);
        gl_FragColor = vec4(color * alpha * (1.0 + heat * 0.6), alpha * mix(uHotAlpha, 1.0, smoke));
      }
    `,
  });
  return premultiplied(material) as THREE.ShaderMaterial & { uniforms: PuffUniforms };
}

/* ------------------------------------------------------------------ */
/*                              sparks                                */
/* ------------------------------------------------------------------ */

export interface StreakUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uDrag: THREE.IUniform<number>;
  uGravity: THREE.IUniform<THREE.Vector3>;
  uTrail: THREE.IUniform<number>;
}

/**
 * Streaks of light stretched along their flight, cooling from white to red.
 * Per particle: aVelocity (xyz), aParams (delay s, life s, width, seed 0..1).
 */
export function streakMaterial(): THREE.ShaderMaterial & { uniforms: StreakUniforms } {
  const uniforms: StreakUniforms = {
    uTime: { value: -1 },
    uDrag: { value: 2 },
    uGravity: { value: new THREE.Vector3(0, -3.2, 0) },
    uTrail: { value: 0.05 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aVelocity;
      attribute vec4 aParams;
      uniform float uTime;
      uniform float uDrag;
      uniform vec3 uGravity;
      uniform float uTrail;
      varying float vAge;
      varying float vAlong;
      varying float vSide;
      varying float vSeed;
      ${BALLISTIC}
      void main() {
        float age = uTime - aParams.x;
        float life = aParams.y;
        vAge = age / life;
        vSeed = aParams.w;
        vAlong = position.y + 0.5;
        vSide = position.x * 2.0;
        if (age < 0.0 || age > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 head = modelViewMatrix * vec4(ballistic(aVelocity, age, uDrag, uGravity), 1.0);
        vec4 tail = modelViewMatrix * vec4(ballistic(aVelocity, max(age - uTrail, 0.0), uDrag, uGravity), 1.0);
        vec2 direction = head.xy - tail.xy;
        float length2 = dot(direction, direction);
        direction = length2 > 1e-10 ? direction * inversesqrt(length2) : vec2(0.0, 1.0);
        float width = aParams.z * (1.0 - smoothstep(0.65, 1.0, vAge));
        vec4 view = mix(tail, head, vAlong);
        // (direction.y, -direction.x) keeps the quad's winding, so it isn't culled as a back face.
        view.xy += vec2(direction.y, -direction.x) * position.x * width + direction * (vAlong - 0.5) * width;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAge;
      varying float vAlong;
      varying float vSide;
      varying float vSeed;
      void main() {
        float core = 1.0 - vSide * vSide;
        core *= core;
        float k = clamp(vAge, 0.0, 1.0);
        vec3 color = mix(vec3(1.0, 0.96, 0.78), vec3(1.0, 0.62, 0.16), smoothstep(0.0, 0.35, k));
        color = mix(color, vec3(0.92, 0.22, 0.05), smoothstep(0.35, 1.0, k));
        float flicker = 0.78 + 0.22 * sin(vSeed * 90.0 + k * 46.0);
        float i = core * smoothstep(0.0, 0.75, vAlong) * (1.0 - smoothstep(0.7, 1.0, k)) * flicker;
        gl_FragColor = vec4(color * i * 1.5, i * 0.55);
      }
    `,
  });
  return premultiplied(material) as THREE.ShaderMaterial & { uniforms: StreakUniforms };
}

export interface BurstUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uGravity: THREE.IUniform<THREE.Vector3>;
  uAlpha: THREE.IUniform<number>;
}

/**
 * Coloured streaks for fireworks: every burst of a show in one draw call. Per particle:
 * aOrigin (burst centre), aVelocity, aParams (start s, life s, width, seed 0..1),
 * aColor (display RGB) and aMotion (drag, gravity scale, trail s). Seeds above 0.75 glitter.
 */
export function burstMaterial(): THREE.ShaderMaterial & { uniforms: BurstUniforms } {
  const uniforms: BurstUniforms = {
    uTime: { value: -1 },
    uGravity: { value: new THREE.Vector3(0, -1.1, 0) },
    uAlpha: { value: 0.45 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aOrigin;
      attribute vec3 aVelocity;
      attribute vec4 aParams;
      attribute vec3 aColor;
      attribute vec3 aMotion;
      uniform float uTime;
      uniform vec3 uGravity;
      varying float vAge;
      varying float vAlong;
      varying float vSide;
      varying float vSeed;
      varying vec3 vColor;
      ${BALLISTIC}
      void main() {
        float age = uTime - aParams.x;
        float life = aParams.y;
        vAge = age / life;
        vSeed = aParams.w;
        vColor = aColor;
        vAlong = position.y + 0.5;
        vSide = position.x * 2.0;
        if (age < 0.0 || age > life) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 gravity = uGravity * aMotion.y;
        vec4 head = modelViewMatrix * vec4(aOrigin + ballistic(aVelocity, age, aMotion.x, gravity), 1.0);
        vec4 tail = modelViewMatrix * vec4(aOrigin + ballistic(aVelocity, max(age - aMotion.z, 0.0), aMotion.x, gravity), 1.0);
        vec2 direction = head.xy - tail.xy;
        float length2 = dot(direction, direction);
        direction = length2 > 1e-10 ? direction * inversesqrt(length2) : vec2(0.0, 1.0);
        // Thin at the tail, full at the head, thinner as it burns out.
        float width = aParams.z * (1.0 - 0.6 * smoothstep(0.5, 1.0, vAge)) * mix(0.3, 1.0, vAlong);
        vec4 view = mix(tail, head, vAlong);
        view.xy += vec2(direction.y, -direction.x) * position.x * width + direction * (vAlong - 0.5) * aParams.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      varying float vAge;
      varying float vAlong;
      varying float vSide;
      varying float vSeed;
      varying vec3 vColor;
      void main() {
        float core = 1.0 - vSide * vSide;
        core *= core;
        float k = clamp(vAge, 0.0, 1.0);
        // White-hot as it leaves the shell, then its own colour, dimming as it falls.
        vec3 color = mix(vec3(1.0, 0.98, 0.92), vColor, smoothstep(0.0, 0.18, k));
        float fade = 1.0 - smoothstep(0.55, 1.0, k);
        // Glitter: late in life, some sparks blink on and off.
        float blink = vSeed > 0.75 ? step(0.45, fract(vSeed * 37.0 + k * 21.0)) : 1.0;
        float twinkle = mix(1.0, blink, smoothstep(0.35, 0.6, k));
        float i = core * smoothstep(0.0, 0.6, vAlong) * fade * twinkle;
        gl_FragColor = vec4(color * i * 1.45, i * uAlpha);
      }
    `,
  });
  return premultiplied(material) as THREE.ShaderMaterial & { uniforms: BurstUniforms };
}

export interface EmojiUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  /** -1 falls, 1 flies up. */
  uDirection: THREE.IUniform<number>;
  uMap: THREE.IUniform<THREE.Texture>;
}

/**
 * Emoji drawn on a canvas, falling (or flying up) as sprites that sway and spin. Per particle:
 * aStart (x, y, z), aParams (delay s, speed, size, seed 0..1) and aMotion (sway, sway speed,
 * spin, acceleration). The texture must be premultiplied.
 */
export function emojiMaterial(map: THREE.Texture): THREE.ShaderMaterial & { uniforms: EmojiUniforms } {
  const uniforms: EmojiUniforms = {
    uTime: { value: -1 },
    uDirection: { value: -1 },
    uMap: { value: map },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aStart;
      attribute vec4 aParams;
      attribute vec4 aMotion;
      uniform float uTime;
      uniform float uDirection;
      varying vec2 vUv;
      void main() {
        float age = uTime - aParams.x;
        // The shared quads carry no uv: the plane spans -0.5..0.5.
        vUv = position.xy + 0.5;
        if (age < 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float phase = aParams.w * 6.2832;
        float travel = aParams.y * age + 0.5 * aMotion.w * age * age;
        vec3 center = aStart + vec3(aMotion.x * sin(age * aMotion.y + phase), uDirection * travel, 0.0);
        vec4 view = modelViewMatrix * vec4(center, 1.0);
        float grow = smoothstep(0.0, 0.18, age);
        float angle = aMotion.z * age + phase;
        vec2 corner = position.xy * aParams.z * grow;
        view.xy += vec2(corner.x * cos(angle) - corner.y * sin(angle), corner.x * sin(angle) + corner.y * cos(angle));
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(uMap, vUv);
      }
    `,
  });
  return premultiplied(material) as THREE.ShaderMaterial & { uniforms: EmojiUniforms };
}

export interface GlowPointUniforms {
  [uniform: string]: THREE.IUniform;
  uScale: PointScale;
  uHot: THREE.IUniform<THREE.Color>;
  uCool: THREE.IUniform<THREE.Color>;
  uAlpha: THREE.IUniform<number>;
}

/** Round glowing dots for particles moved on the CPU (fuse sparks, bee trails). */
export function glowPointMaterial(scale: PointScale, hot: string, cool: string, alpha: number): THREE.ShaderMaterial & { uniforms: GlowPointUniforms } {
  const uniforms: GlowPointUniforms = {
    uScale: scale,
    uHot: { value: new THREE.Color(hot) },
    uCool: { value: new THREE.Color(cool) },
    uAlpha: { value: alpha },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aLife;
      attribute float aSize;
      uniform float uScale;
      varying float vLife;
      void main() {
        vLife = aLife;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        float alive = step(0.0, aLife) * step(aLife, 1.0);
        gl_PointSize = alive * aSize * (1.0 - aLife * 0.55) * uScale / max(-view.z, 0.01);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHot;
      uniform vec3 uCool;
      uniform float uAlpha;
      varying float vLife;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = dot(p, p);
        if (d > 1.0) discard;
        float core = exp(-d * 4.5);
        float i = core * (1.0 - smoothstep(0.5, 1.0, vLife));
        gl_FragColor = vec4(mix(uCool, uHot, core * core) * i * 1.3, i * uAlpha);
      }
    `,
  });
  return premultiplied(material) as THREE.ShaderMaterial & { uniforms: GlowPointUniforms };
}

/** A pool of glowing points moved on the CPU, for emitters that travel (a fuse, a bee). */
export class SparkPool {
  readonly points: THREE.Points;
  private readonly position: THREE.BufferAttribute;
  private readonly life: THREE.BufferAttribute;
  private readonly size: THREE.BufferAttribute;
  private readonly velocity: Float32Array;
  private readonly age: Float32Array;
  private readonly span: Float32Array;
  private next = 0;
  private live = 0;

  constructor(readonly capacity: number, material: THREE.ShaderMaterial) {
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.life = new THREE.BufferAttribute(new Float32Array(capacity).fill(2), 1).setUsage(THREE.DynamicDrawUsage);
    this.size = new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('aLife', this.life);
    geometry.setAttribute('aSize', this.size);
    this.velocity = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.span = new Float32Array(capacity).fill(1);
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
  }

  emit(at: THREE.Vector3, vx: number, vy: number, vz: number, life: number, size: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    if (this.life.getX(i) > 1) this.live++;
    this.position.setXYZ(i, at.x, at.y, at.z);
    this.velocity[i * 3] = vx;
    this.velocity[i * 3 + 1] = vy;
    this.velocity[i * 3 + 2] = vz;
    this.age[i] = 0;
    this.span[i] = life;
    this.life.setX(i, 0);
    this.size.setX(i, size);
  }

  /** Moves every live point; true while any is still glowing. */
  update(dt: number, gravity: number, drag: number): boolean {
    if (this.live === 0) return false;
    const slow = Math.exp(-drag * dt);
    const positions = this.position.array as Float32Array;
    const lives = this.life.array as Float32Array;
    for (let i = 0; i < this.capacity; i++) {
      if (lives[i] > 1) continue;
      this.age[i] += dt;
      const k = this.age[i] / this.span[i];
      if (k > 1) {
        lives[i] = 2;
        this.live--;
        continue;
      }
      lives[i] = k;
      const v = i * 3;
      this.velocity[v + 1] += gravity * dt;
      this.velocity[v] *= slow;
      this.velocity[v + 1] *= slow;
      this.velocity[v + 2] *= slow;
      positions[v] += this.velocity[v] * dt;
      positions[v + 1] += this.velocity[v + 1] * dt;
      positions[v + 2] += this.velocity[v + 2] * dt;
    }
    this.position.needsUpdate = true;
    this.life.needsUpdate = true;
    this.size.needsUpdate = true;
    return this.live > 0;
  }

  clear() {
    (this.life.array as Float32Array).fill(2);
    this.life.needsUpdate = true;
    this.live = 0;
  }
}

export interface BoltUniforms {
  [uniform: string]: THREE.IUniform;
  uWidth: THREE.IUniform<number>;
  uSharp: THREE.IUniform<number>;
  uReveal: THREE.IUniform<number>;
  uAlpha: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
}

/**
 * A lightning bolt: ribbons along jagged lines, white-hot in the middle, drawn from the top
 * down as `uReveal` grows. Per vertex: position (on the line), aNormal (xy, across the line),
 * aSide (-1 or 1), aAlong (0 at the top, 1 at the strike) and aWeight (1 for the main bolt).
 */
export function boltMaterial(color: string, width: number, sharp: number): THREE.ShaderMaterial & { uniforms: BoltUniforms } {
  const uniforms: BoltUniforms = {
    uWidth: { value: width },
    uSharp: { value: sharp },
    uReveal: { value: 0 },
    uAlpha: { value: 0 },
    uColor: { value: new THREE.Color(color) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec2 aNormal;
      attribute float aSide;
      attribute float aAlong;
      attribute float aWeight;
      uniform float uWidth;
      varying float vSide;
      varying float vAlong;
      varying float vWeight;
      void main() {
        vSide = aSide;
        vAlong = aAlong;
        vWeight = aWeight;
        vec3 p = position + vec3(aNormal * aSide * uWidth * aWeight, 0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSharp;
      uniform float uReveal;
      uniform float uAlpha;
      uniform vec3 uColor;
      varying float vSide;
      varying float vAlong;
      varying float vWeight;
      void main() {
        float core = exp(-vSide * vSide * uSharp);
        float lit = 1.0 - smoothstep(uReveal - 0.04, uReveal, vAlong);
        float i = core * lit * uAlpha * mix(0.5, 1.0, vWeight);
        vec3 color = mix(uColor, vec3(1.0, 0.99, 0.94), core * core);
        gl_FragColor = vec4(color * i * 1.4, i * 0.5);
      }
    `,
  });
  return premultiplied(material, false) as THREE.ShaderMaterial & { uniforms: BoltUniforms };
}

/* ------------------------------------------------------------------ */
/*                    rings, glows and screen fills                   */
/* ------------------------------------------------------------------ */

export interface RingUniforms {
  [uniform: string]: THREE.IUniform;
  uRadius: THREE.IUniform<number>;
  uWidth: THREE.IUniform<number>;
  uFill: THREE.IUniform<number>;
  uAlpha: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
}

/** An expanding ring (shock wave, buzz wave) on a quad; radius and width in quad units 0..1. */
export function ringMaterial(color: string): THREE.ShaderMaterial & { uniforms: RingUniforms } {
  const uniforms: RingUniforms = {
    uRadius: { value: 0 },
    uWidth: { value: 0.02 },
    uFill: { value: 0 },
    uAlpha: { value: 0 },
    uColor: { value: new THREE.Color(color) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_UV_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uRadius;
      uniform float uWidth;
      uniform float uFill;
      uniform float uAlpha;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float r = length(vUv * 2.0 - 1.0);
        float d = r - uRadius;
        // A crisp leading edge with a softer glow trailing inside it.
        float ring = d > 0.0 ? exp(-d / (uWidth * 0.3)) : exp(d / uWidth);
        float inside = uFill * (r / max(uRadius, 0.001)) * step(r, uRadius);
        float i = (ring + inside * inside) * uAlpha;
        gl_FragColor = vec4(uColor * i, i * 0.7);
      }
    `,
  });
  return premultiplied(material, false) as THREE.ShaderMaterial & { uniforms: RingUniforms };
}

export interface GlowUniforms {
  [uniform: string]: THREE.IUniform;
  uIntensity: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uAngle: THREE.IUniform<number>;
  uRays: THREE.IUniform<number>;
}

/** A soft round glow, with optional star rays (a fuse spark). */
export function glowMaterial(color: string, rays = 0): THREE.ShaderMaterial & { uniforms: GlowUniforms } {
  const uniforms: GlowUniforms = {
    uIntensity: { value: 0 },
    uColor: { value: new THREE.Color(color) },
    uAngle: { value: 0 },
    uRays: { value: rays },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_UV_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform vec3 uColor;
      uniform float uAngle;
      uniform float uRays;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float c = cos(uAngle);
        float s = sin(uAngle);
        p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        float r2 = dot(p, p);
        float glow = exp(-r2 * 6.0) * (1.0 - smoothstep(0.6, 1.0, r2));
        vec2 q = abs(p);
        vec2 d = abs(vec2(p.x + p.y, p.x - p.y)) * 0.7071;
        float star = exp(-q.x * 26.0) * (1.0 - q.y) + exp(-q.y * 26.0) * (1.0 - q.x);
        star += 0.55 * (exp(-d.x * 30.0) * (1.0 - d.y * 1.4) + exp(-d.y * 30.0) * (1.0 - d.x * 1.4));
        float core = exp(-r2 * 60.0);
        float i = (glow + uRays * max(star, 0.0)) * uIntensity;
        vec3 color = mix(uColor, vec3(1.0, 0.98, 0.9), clamp(core + uRays * star * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(color * i, i * 0.4);
      }
    `,
  });
  return premultiplied(material, false) as THREE.ShaderMaterial & { uniforms: GlowUniforms };
}

export interface ScreenUniforms {
  [uniform: string]: THREE.IUniform;
  uAlpha: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uVignette: THREE.IUniform<number>;
  uAspect: THREE.IUniform<number>;
}

/**
 * A quad over the whole screen: a dimmer whose edges are darker (`vignette` 0..1) or a flash.
 * Its mesh needs `frustumCulled = false`.
 */
export function screenMaterial(color: string, vignette: number): THREE.ShaderMaterial & { uniforms: ScreenUniforms } {
  const uniforms: ScreenUniforms = {
    uAlpha: { value: 0 },
    uColor: { value: new THREE.Color(color) },
    uVignette: { value: vignette },
    uAspect: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uColor;
      uniform float uVignette;
      uniform float uAspect;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - vec2(0.5, 0.53)) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
        float edge = smoothstep(0.1, 0.75, length(p) * 1.4);
        float a = uAlpha * mix(1.0 - uVignette, 1.0, edge);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });
  return premultiplied(material, false) as THREE.ShaderMaterial & { uniforms: ScreenUniforms };
}

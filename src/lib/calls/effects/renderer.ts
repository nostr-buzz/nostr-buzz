import type { FacePose } from './faceTracker';

/**
 * The camera effects on the GPU (WebGL2): the room behind the person blurred or swapped for a picture,
 * a touch up on the face, what the person wears laid over it, and a look over all of it. Textures keep the
 * frame's rows top first, so a texture coordinate times the frame size is a pixel position.
 */

type Rgb = readonly [number, number, number];

export interface LookParams {
  gain: Rgb;
  /** Color added to the dark and to the bright parts. */
  shadows: Rgb;
  highlights: Rgb;
  saturation: number;
  /** 0 as it is, 1 a full S curve. */
  contrast: number;
  /** Lifts the blacks, like faded film. */
  fade: number;
  vignette: number;
  /** Bright parts glow into their surroundings. */
  bloom: number;
  grain: number;
  special: 'none' | 'leak' | 'prism' | 'duo' | 'tv';
}

export interface RenderOptions {
  background: 'off' | 'soft' | 'blur' | 'scene';
  touchUp: boolean;
  look?: LookParams;
  face?: FacePose;
  /** Lay the picture from `setProps` over the face. */
  props: boolean;
  seconds: number;
}

const SPECIALS: readonly LookParams['special'][] = ['none', 'leak', 'prism', 'duo', 'tv'];

const QUAD_VERTEX = `#version 300 es
in vec2 aPos;
uniform float uFlip;
out vec2 vUv;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  vUv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlip));
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/**
 * The person mask at a finer size than the model's: each pixel asks its neighbors how much they are the person,
 * and listens most to those of its own color, so the edge follows hair and shoulders in the picture.
 * Smoothed over time too, so it doesn't flicker.
 */
const MASK_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uCurrent;
uniform sampler2D uPrevious;
uniform sampler2D uFrame;
uniform vec2 uTexel;
uniform float uFirst;
out vec4 outColor;
void main() {
  vec3 own = texture(uFrame, vUv).rgb;
  float sum = 0.0;
  float total = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 at = vUv + vec2(x, y) * uTexel;
      vec3 d = texture(uFrame, at).rgb - own;
      float w = exp(-float(x * x + y * y) * 0.22 - dot(d, d) * 28.0);
      sum += texture(uCurrent, at).r * w;
      total += w;
    }
  }
  float m = sum / total;
  float previous = texture(uPrevious, vUv).r;
  // Movement follows at once; small changes are averaged away.
  float weight = max(uFirst, mix(0.5, 1.0, smoothstep(0.1, 0.35, abs(m - previous))));
  outColor = vec4(mix(previous, m, weight), 0.0, 0.0, 1.0);
}`;

/** A quarter size copy of the room alone: the person is left out, so they don't bleed into the blur around them. */
const DOWN_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uFrame;
uniform sampler2D uMask;
uniform vec2 uTexel;
uniform float uMaskOn;
out vec4 outColor;
void main() {
  vec3 c = (texture(uFrame, vUv + vec2(-uTexel.x, -uTexel.y)).rgb + texture(uFrame, vUv + vec2(uTexel.x, -uTexel.y)).rgb
    + texture(uFrame, vUv + vec2(-uTexel.x, uTexel.y)).rgb + texture(uFrame, vUv + uTexel).rgb) * 0.25;
  float room = 1.0 - uMaskOn * smoothstep(0.3, 0.6, texture(uMask, vUv).r);
  outColor = vec4(c * room, room);
}`;

/** One direction of a 9 tap gaussian, in 5 reads. */
const BLUR_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vUv) * 0.2270270270
    + (texture(uTex, vUv + uStep * 1.3846153846) + texture(uTex, vUv - uStep * 1.3846153846)) * 0.3162162162
    + (texture(uTex, vUv + uStep * 3.2307692308) + texture(uTex, vUv - uStep * 3.2307692308)) * 0.0702702703;
}`;

/** Measures how light the picture is, once for the whole frame, so what the person wears is lit like the room. */
const COMPOSE_VERTEX = `#version 300 es
in vec2 aPos;
uniform float uFlip;
uniform sampler2D uFrame;
uniform float uPropsOn;
out vec2 vUv;
flat out float vLight;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  vUv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlip));
  vLight = 1.0;
  if (uPropsOn > 0.0) {
    float sum = 0.0;
    for (int i = 0; i < 25; i++) sum += dot(textureLod(uFrame, vec2(0.1 + 0.2 * float(i % 5), 0.1 + 0.2 * float(i / 5)), 0.0).rgb, vec3(0.2126, 0.7152, 0.0722));
    vLight = clamp(0.62 + sum / 25.0 * 0.9, 0.65, 1.05);
  }
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const COMPOSE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
flat in float vLight;
uniform sampler2D uFrame;
uniform sampler2D uBlur;
uniform sampler2D uMask;
uniform sampler2D uSceneTex;
uniform sampler2D uProps;
/** 0 the room as it is, 1 blurred, 2 another place. */
uniform float uBackground;
uniform float uMaskOn;
uniform vec4 uScene;
uniform vec2 uSize;
uniform vec4 uFace;
uniform vec2 uFaceRot;
uniform float uFaceOn;
uniform float uSmooth;
uniform float uRadius;
uniform float uPropsOn;
out vec4 outColor;

// How much a color looks like skin (YCbCr ranges), soft at the edges.
float skin(vec3 c) {
  float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return smoothstep(0.26, 0.31, cb) * (1.0 - smoothstep(0.5, 0.55, cb)) * smoothstep(0.49, 0.525, cr) * (1.0 - smoothstep(0.69, 0.74, cr));
}

void main() {
  vec3 frame = texture(uFrame, vUv).rgb;
  vec3 color = frame;
  float oval = 0.0;
  if (uFaceOn > 0.0) {
    vec2 p = vUv * uSize - uFace.xy;
    vec2 q = vec2(p.x * uFaceRot.x + p.y * uFaceRot.y, -p.x * uFaceRot.y + p.y * uFaceRot.x) / uFace.zw;
    oval = uFaceOn * (1.0 - smoothstep(0.78, 1.05, length(q)));
  }
  float amount = uSmooth * oval;
  if (amount > 0.01) amount *= skin(frame);
  if (amount > 0.01) {
    // An edge keeping blur over a spiral of neighbors: spots and pores go, while eyes, brows and lips stay sharp.
    vec3 sum = frame;
    float total = 1.0;
    for (int i = 1; i <= 28; i++) {
      float r = sqrt(float(i) / 28.0);
      float a = float(i) * 2.399963;
      vec3 c = texture(uFrame, vUv + vec2(cos(a), sin(a)) * r * uRadius / uSize).rgb;
      vec3 d = c - frame;
      float w = exp(-dot(d, d) * 38.0) * (1.0 - r * 0.45);
      sum += c * w;
      total += w;
    }
    vec3 smoothed = sum / total;
    // A little of the texture stays, or skin looks like plastic.
    color = mix(frame, smoothed + (frame - smoothed) * 0.18, amount);
    // And a little light, like a ring light.
    color = mix(color, 1.0 - (1.0 - color) * (1.0 - color * 0.32), amount * 0.55);
  }
  if (uBackground > 0.5) {
    float m = uMaskOn * texture(uMask, vUv).r;
    vec3 room;
    float person;
    if (uBackground > 1.5) {
      room = texture(uSceneTex, vUv * uScene.xy + uScene.zw).rgb;
      person = smoothstep(0.58, 0.88, m);
      // The place's own light falls on the person, most of all along the edge.
      vec3 ambient = textureLod(uSceneTex, vec2(0.5, 0.4), 9.0).rgb;
      ambient /= max(0.15, dot(ambient, vec3(0.2126, 0.7152, 0.0722)));
      color *= mix(vec3(1.0), ambient, 0.16);
      color = mix(color, textureLod(uSceneTex, vUv * uScene.xy + uScene.zw, 5.0).rgb, 0.4 * (1.0 - smoothstep(0.7, 1.0, m)));
    } else {
      vec4 blur = texture(uBlur, vUv);
      room = blur.a > 0.01 ? blur.rgb / blur.a : color;
      person = smoothstep(0.48, 0.78, m);
    }
    color = mix(room, color, person);
  }
  if (uPropsOn > 0.0) {
    vec4 worn = texture(uProps, vUv);
    // Its soft shadow on the face below.
    float lod = max(0.0, log2(uFace.z * 0.11));
    float shade = textureLod(uProps, vUv - vec2(0.0, uFace.z * 0.13) / uSize, lod).a;
    color *= 1.0 - 0.42 * shade * oval * uPropsOn;
    color = color * (1.0 - worn.a * uPropsOn) + worn.rgb * uPropsOn * vLight;
  }
  outColor = vec4(color, 1.0);
}`;

const LOOK_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPicture;
uniform sampler2D uGlow;
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uGain;
uniform vec3 uShadows;
uniform vec3 uHighlights;
uniform float uSaturation;
uniform float uContrast;
uniform float uFade;
uniform float uVignette;
uniform float uBloom;
uniform float uGrain;
uniform int uSpecial;
out vec4 outColor;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - clamp(b, 0.0, 1.0)); }
float noise(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec3 rainbow(float t) { return clamp(abs(fract(t + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }

void main() {
  vec2 uv = vUv;
  vec2 mid = uv - 0.5;
  float r2 = dot(mid, mid);
  vec2 wide = mid * vec2(uSize.x / uSize.y, 1.0);
  float edge = 1.0;
  vec3 color;
  if (uSpecial == 4) {
    // An old tube: a curved glass, colors slightly apart, lines and a bar that rolls by.
    uv = 0.5 + mid * (1.0 + r2 * 0.14);
    vec2 corner = abs(uv - 0.5) * 2.0;
    edge = (1.0 - smoothstep(0.985, 1.0, corner.x)) * (1.0 - smoothstep(0.98, 1.0, corner.y));
    float line = floor(uv.y * 240.0);
    uv.x += (noise(vec2(line, floor(uTime * 12.0))) - 0.5) * 0.0025;
    float apart = 0.0032;
    color = vec3(texture(uPicture, uv + vec2(apart, 0.0)).r, texture(uPicture, uv).g, texture(uPicture, uv - vec2(apart, 0.0)).b);
  } else if (uSpecial == 2) {
    // Light through cut glass: colors part towards the edges, where faint copies of the picture appear.
    vec2 apart = mid * r2 * 0.09;
    color = vec3(texture(uPicture, uv - apart).r, texture(uPicture, uv).g, texture(uPicture, uv + apart).b);
    float outer = smoothstep(0.32, 0.75, length(wide));
    vec3 ghosts = texture(uPicture, 0.5 + mid * 0.72 + vec2(0.1, 0.03)).rgb * vec3(1.0, 0.35, 0.55)
      + texture(uPicture, 0.5 + mid * 0.72 - vec2(0.1, 0.03)).rgb * vec3(0.3, 0.7, 1.0);
    color = mix(color, ghosts * 0.75, outer * 0.6);
    float ray = wide.x * 0.8 + wide.y * 0.6 + 0.05 * sin(uTime * 0.5);
    float band = smoothstep(0.16, 0.0, abs(ray + 0.55)) + smoothstep(0.12, 0.0, abs(ray - 0.6));
    color = screen(color, rainbow(ray * 3.2) * band * 0.5);
  } else {
    color = texture(uPicture, uv).rgb;
  }
  if (uBloom > 0.0) {
    vec3 glow = texture(uGlow, uv).rgb;
    color = screen(color, glow * glow * uBloom);
    color = mix(color, glow, uBloom * 0.22);
  }
  color *= uGain;
  float l = luma(color);
  color += uShadows * (1.0 - l) * (1.0 - l) + uHighlights * l;
  color = mix(vec3(luma(color)), color, uSaturation);
  color = clamp(color, 0.0, 1.0);
  color = mix(color, color * color * (3.0 - 2.0 * color), uContrast);
  if (uSpecial == 3) {
    // Two inks: deep violet for the dark, honey for the light.
    float t = smoothstep(0.04, 0.9, luma(color));
    color = mix(mix(vec3(0.13, 0.06, 0.32), vec3(0.93, 0.27, 0.42), smoothstep(0.0, 0.55, t)), vec3(1.0, 0.86, 0.45), smoothstep(0.4, 1.0, t));
  } else if (uSpecial == 1) {
    // Sunlight that found its way into the camera, drifting slowly.
    float a = smoothstep(0.95, 0.0, distance(wide, vec2(-1.0 + 0.08 * sin(uTime * 0.37), -0.25 + 0.14 * sin(uTime * 0.29))));
    float b = smoothstep(0.75, 0.0, distance(wide, vec2(0.98, 0.42 + 0.12 * sin(uTime * 0.41))));
    float c = smoothstep(0.5, 0.0, distance(wide, vec2(-0.72 + 0.1 * sin(uTime * 0.23), 0.55)));
    color = screen(color, vec3(1.0, 0.42, 0.1) * a * 0.95 + vec3(1.0, 0.2, 0.38) * b * 0.7 + vec3(1.0, 0.75, 0.25) * c * 0.45);
  }
  color = mix(vec3(uFade), vec3(1.0 - uFade * 0.35), color);
  if (uSpecial == 4) {
    color *= 0.86 + 0.14 * sin(uv.y * 240.0 * 6.2831853);
    float bar = fract(uv.y - uTime * 0.13);
    color *= 1.06 + 0.1 * smoothstep(0.12, 0.0, abs(bar - 0.5));
  }
  color += (noise(floor(vUv * uSize / 1.5) * 0.013 + fract(uTime * 7.3)) - 0.5) * uGrain;
  color *= 1.0 - uVignette * smoothstep(0.12, 0.75, r2 * 2.0);
  outColor = vec4(clamp(color * edge, 0.0, 1.0), 1.0);
}`;

interface Program {
  program: WebGLProgram;
  uniform: (name: string) => WebGLUniformLocation | null;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

const CONTEXT: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false };

export class EffectsRenderer {
  readonly gl: WebGL2RenderingContext;
  private readonly quad: WebGLVertexArrayObject;
  private readonly buffers: WebGLBuffer[] = [];
  private readonly mask: Program;
  private readonly down: Program;
  private readonly blur: Program;
  private readonly compose: Program;
  private readonly look: Program;
  private readonly frame: WebGLTexture;
  private readonly empty: WebGLTexture;
  /** Two of each, written in turn: the person mask and the blur passes. */
  private masks: Target[] = [];
  private blurs: Target[] = [];
  /** The finished picture before its look. */
  private picture?: Target;
  private maskRead = 0;
  private hasMask = false;
  private scene?: { texture: WebGLTexture; aspect: number };
  private props?: WebGLTexture;
  private width = 0;
  private height = 0;
  private smallWidth = 0;
  private smallHeight = 0;
  private readonly floatBuffers: boolean;

  constructor(private readonly canvas: OffscreenCanvas | HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', CONTEXT) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available.');
    this.gl = gl;
    // Masks from the segmenter can be float textures; the blur keeps its weights finer in half floats.
    gl.getExtension('OES_texture_float_linear');
    this.floatBuffers = !!gl.getExtension('EXT_color_buffer_float');

    this.mask = this.link(QUAD_VERTEX, MASK_FRAGMENT);
    this.down = this.link(QUAD_VERTEX, DOWN_FRAGMENT);
    this.blur = this.link(QUAD_VERTEX, BLUR_FRAGMENT);
    this.compose = this.link(COMPOSE_VERTEX, COMPOSE_FRAGMENT);
    this.look = this.link(QUAD_VERTEX, LOOK_FRAGMENT);

    this.quad = this.vertexArray();
    this.buffer();
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.frame = this.texture();
    this.empty = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.unbind();
  }

  /** Takes a camera frame in and sizes everything to it. */
  upload(frame: VideoFrame, width: number, height: number) {
    const { gl } = this;
    if (width !== this.width || height !== this.height) this.resize(width, height);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frame);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** A new person mask from the segmenter (1 where the person is), blended into the one so far. */
  updateMask(current: WebGLTexture) {
    const { gl } = this;
    if (!this.width) return;
    const write = 1 - this.maskRead;
    this.prepare();
    gl.useProgram(this.mask.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.masks[write].framebuffer);
    gl.viewport(0, 0, this.masks[write].width, this.masks[write].height);
    this.bindTexture(0, current, this.mask.uniform('uCurrent'));
    this.bindTexture(1, this.hasMask ? this.masks[this.maskRead].texture : this.empty, this.mask.uniform('uPrevious'));
    this.bindTexture(2, this.frame, this.mask.uniform('uFrame'));
    // About one step of the model's own grid, the same distance both ways.
    gl.uniform2f(this.mask.uniform('uTexel'), 1.1 / 256, (1.1 / 256) * (this.width / this.height));
    gl.uniform1f(this.mask.uniform('uFirst'), this.hasMask ? 0 : 1);
    gl.uniform1f(this.mask.uniform('uFlip'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.maskRead = write;
    this.hasMask = true;
    this.unbind();
  }

  /** The place to put behind the person, or none. */
  setScene(picture: ImageBitmap | undefined) {
    const { gl } = this;
    if (this.scene) gl.deleteTexture(this.scene.texture);
    this.scene = undefined;
    if (!picture) return;
    const texture = this.mipmapped(picture, false);
    this.scene = { texture, aspect: picture.width / picture.height };
    this.unbind();
  }

  /** What the person wears now, drawn on a clear canvas the size of the frame. */
  setProps(canvas: OffscreenCanvas) {
    this.props = this.mipmapped(canvas, true, this.props);
    this.unbind();
  }

  render(options: RenderOptions) {
    const { gl, width, height, look, scene } = this;
    if (!width || !height) return;
    this.prepare();
    const inScene = options.background === 'scene' && this.hasMask && !!scene;
    // Until the person is found and the picture is there, all of the frame is blurred: the room never shows.
    const blurred = options.background !== 'off' && !inScene;
    if (blurred) this.blurInto(this.frame, this.hasMask, options.background === 'soft' ? 1 : 2);

    const graded = options.look;
    const target = graded ? this.picture : undefined;
    gl.useProgram(this.compose.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, width, height);
    const u = this.compose.uniform;
    this.bindTexture(0, this.frame, u('uFrame'));
    this.bindTexture(1, blurred ? this.blurs[0].texture : this.empty, u('uBlur'));
    this.bindTexture(2, this.hasMask ? this.masks[this.maskRead].texture : this.empty, u('uMask'));
    this.bindTexture(3, inScene ? scene.texture : this.empty, u('uSceneTex'));
    const { face } = options;
    const worn = options.props && face && this.props;
    this.bindTexture(4, worn || this.empty, u('uProps'));
    gl.uniform1f(u('uFlip'), target ? 0 : 1);
    gl.uniform1f(u('uBackground'), inScene ? 2 : blurred ? 1 : 0);
    gl.uniform1f(u('uMaskOn'), this.hasMask ? 1 : 0);
    // The scene covers the frame; what doesn't fit is cut evenly on both sides.
    const fit = inScene ? width / height / scene.aspect : 1;
    const [sx, sy] = fit > 1 ? [1, 1 / fit] : [fit, 1];
    gl.uniform4f(u('uScene'), sx, sy, (1 - sx) / 2, (1 - sy) / 2);
    gl.uniform2f(u('uSize'), width, height);
    const c = Math.cos(face?.angle ?? 0);
    const s = Math.sin(face?.angle ?? 0);
    const scale = face?.scale ?? 1;
    // The face oval: centered a little below the eyes, from the forehead to the chin.
    gl.uniform4f(u('uFace'), (face?.x ?? 0) - s * 0.35 * scale, (face?.y ?? 0) + c * 0.35 * scale, 1.25 * scale, 1.7 * scale);
    gl.uniform2f(u('uFaceRot'), c, s);
    gl.uniform1f(u('uFaceOn'), face?.opacity ?? 0);
    gl.uniform1f(u('uSmooth'), options.touchUp ? 1 : 0);
    gl.uniform1f(u('uRadius'), Math.max(3, scale * 0.2));
    gl.uniform1f(u('uPropsOn'), worn ? face.opacity : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (graded && target) {
      if (graded.bloom) this.blurInto(target.texture, false, 1.5);
      gl.useProgram(look.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      const l = look.uniform;
      this.bindTexture(0, target.texture, l('uPicture'));
      this.bindTexture(1, graded.bloom ? this.blurs[0].texture : this.empty, l('uGlow'));
      gl.uniform1f(l('uFlip'), 1);
      gl.uniform2f(l('uSize'), width, height);
      gl.uniform1f(l('uTime'), options.seconds % 1000);
      gl.uniform3f(l('uGain'), ...graded.gain);
      gl.uniform3f(l('uShadows'), ...graded.shadows);
      gl.uniform3f(l('uHighlights'), ...graded.highlights);
      gl.uniform1f(l('uSaturation'), graded.saturation);
      gl.uniform1f(l('uContrast'), graded.contrast);
      gl.uniform1f(l('uFade'), graded.fade);
      gl.uniform1f(l('uVignette'), graded.vignette);
      gl.uniform1f(l('uBloom'), graded.bloom);
      gl.uniform1f(l('uGrain'), graded.grain);
      gl.uniform1i(l('uSpecial'), SPECIALS.indexOf(graded.special));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this.unbind();
  }

  dispose() {
    const { gl } = this;
    this.freeTargets();
    for (const texture of [this.frame, this.empty, this.props, this.scene?.texture]) if (texture) gl.deleteTexture(texture);
    for (const buffer of this.buffers) gl.deleteBuffer(buffer);
    gl.deleteVertexArray(this.quad);
    for (const { program } of [this.mask, this.down, this.blur, this.compose, this.look]) gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  /** A blurred quarter size copy in blurs[0], of the room alone when the person is known. */
  private blurInto(source: WebGLTexture, roomOnly: boolean, strength: number) {
    const { gl, down, blur } = this;
    gl.useProgram(down.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurs[0].framebuffer);
    gl.viewport(0, 0, this.smallWidth, this.smallHeight);
    this.bindTexture(0, source, down.uniform('uFrame'));
    this.bindTexture(1, roomOnly ? this.masks[this.maskRead].texture : this.empty, down.uniform('uMask'));
    gl.uniform2f(down.uniform('uTexel'), 1 / this.width, 1 / this.height);
    gl.uniform1f(down.uniform('uMaskOn'), roomOnly ? 1 : 0);
    gl.uniform1f(down.uniform('uFlip'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.useProgram(blur.program);
    gl.uniform1f(blur.uniform('uFlip'), 0);
    for (let pass = 0; pass < (strength > 1.5 ? 4 : 2); pass++) {
      // Each pass reaches a little further, so no steps show.
      const step = strength * (0.7 + pass * 0.3);
      this.blurPass(0, 1, step / this.smallWidth, 0);
      this.blurPass(1, 0, 0, step / this.smallHeight);
    }
  }

  private blurPass(from: number, to: number, x: number, y: number) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurs[to].framebuffer);
    this.bindTexture(0, this.blurs[from].texture, this.blur.uniform('uTex'));
    gl.uniform2f(this.blur.uniform('uStep'), x, y);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private freeTargets() {
    const { gl } = this;
    for (const target of [...this.masks, ...this.blurs, this.picture]) {
      if (!target) continue;
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
  }

  private resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.smallWidth = Math.max(1, Math.ceil(width / 4));
    this.smallHeight = Math.max(1, Math.ceil(height / 4));
    this.freeTargets();
    const half = [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))] as const;
    this.masks = [this.target(false, ...half), this.target(false, ...half)];
    this.blurs = [this.target(this.floatBuffers, this.smallWidth, this.smallHeight), this.target(this.floatBuffers, this.smallWidth, this.smallHeight)];
    this.picture = this.target(false, width, height);
    this.hasMask = false;
    this.unbind();
  }

  private target(float: boolean, width: number, height: number): Target {
    const { gl } = this;
    const texture = this.texture();
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer, width, height };
  }

  /** The segmenter shares this context and may leave it in any state: set what the passes rely on. */
  private prepare() {
    const { gl } = this;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(this.quad);
  }

  /** And leave nothing of ours bound for it to change. */
  private unbind() {
    const { gl } = this;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let unit = 4; unit >= 0; unit--) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  private bindTexture(unit: number, texture: WebGLTexture, location: WebGLUniformLocation | null) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(location, unit);
  }

  /** A picture as a texture with its smaller copies, for soft reads. */
  private mipmapped(source: ImageBitmap | OffscreenCanvas, premultiplied: boolean, into?: WebGLTexture) {
    const { gl } = this;
    const texture = into ?? this.texture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplied);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return texture;
  }

  private texture() {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private buffer() {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    this.buffers.push(buffer);
    return buffer;
  }

  private vertexArray() {
    const vao = this.gl.createVertexArray();
    this.gl.bindVertexArray(vao);
    return vao;
  }

  private link(vertexSource: string, fragmentSource: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Could not create a shader.');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader error');
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Program error');
    const locations = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      uniform: name => {
        if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
        return locations.get(name) ?? null;
      },
    };
  }
}

/**
 * The camera effects on the GPU (WebGL2): the room behind the person blurred, a touch up on the face,
 * a color look over the picture and stickers on top. Textures keep the frame's rows top first,
 * so a texture coordinate times the frame size is a pixel position, as the face detector gives them.
 */

export interface FacePose {
  /** The midpoint between the eyes, in pixels of the frame. */
  x: number;
  y: number;
  /** The distance between the eyes in pixels: the unit everything on the face is measured in. */
  scale: number;
  /** The head's roll in radians, from the line through the eyes. */
  angle: number;
  /** The nose tip in face units from the midpoint between the eyes (x along the eyes, y down the face). */
  nose: { x: number; y: number };
  /** 1 while the face is seen; fades to 0 when it's gone. */
  opacity: number;
}

export interface LookParams {
  gain: readonly [number, number, number];
  lift: readonly [number, number, number];
  sepia: number;
  saturation: number;
  contrast: number;
  /** Lifts the blacks, like faded film. */
  fade: number;
  vignette: number;
}

export interface RenderOptions {
  background: 'off' | 'soft' | 'blur';
  touchUp: boolean;
  look: LookParams;
  face?: FacePose;
  /** Sticker triangles, (x, y, u, v, alpha) per vertex, in pixels of the frame. */
  sprites?: Float32Array;
}

const QUAD_VERTEX = `#version 300 es
in vec2 aPos;
uniform float uFlip;
out vec2 vUv;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  vUv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlip));
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/** The person mask, smoothed a little in space and over time, so its edge neither steps nor flickers. */
const MASK_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uCurrent;
uniform sampler2D uPrevious;
uniform vec2 uTexel;
uniform float uFirst;
out vec4 outColor;
void main() {
  float m = texture(uCurrent, vUv).r * 0.4
    + (texture(uCurrent, vUv + vec2(uTexel.x, 0.0)).r + texture(uCurrent, vUv - vec2(uTexel.x, 0.0)).r
     + texture(uCurrent, vUv + vec2(0.0, uTexel.y)).r + texture(uCurrent, vUv - vec2(0.0, uTexel.y)).r) * 0.15;
  float previous = texture(uPrevious, vUv).r;
  // Movement follows at once; small changes are averaged away.
  float weight = max(uFirst, mix(0.5, 1.0, smoothstep(0.15, 0.5, abs(m - previous))));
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
  float room = 1.0 - uMaskOn * smoothstep(0.25, 0.6, texture(uMask, vUv).r);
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

const FINAL_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uFrame;
uniform sampler2D uBlur;
uniform sampler2D uMask;
uniform float uBackground;
uniform float uMaskOn;
uniform vec2 uSize;
uniform vec4 uFace;
uniform vec2 uFaceRot;
uniform float uSmooth;
uniform float uRadius;
uniform vec3 uGain;
uniform vec3 uLift;
uniform float uSepia;
uniform float uSaturation;
uniform float uContrast;
uniform float uFade;
uniform float uVignette;
out vec4 outColor;

const vec2 TAPS[12] = vec2[12](
  vec2(0.5, 0.0), vec2(0.25, 0.433), vec2(-0.25, 0.433), vec2(-0.5, 0.0), vec2(-0.25, -0.433), vec2(0.25, -0.433),
  vec2(0.866, 0.5), vec2(0.0, 1.0), vec2(-0.866, 0.5), vec2(-0.866, -0.5), vec2(0.0, -1.0), vec2(0.866, -0.5));

// How much a color looks like skin (YCbCr ranges), soft at the edges.
float skin(vec3 c) {
  float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return smoothstep(0.26, 0.31, cb) * (1.0 - smoothstep(0.5, 0.55, cb)) * smoothstep(0.5, 0.54, cr) * (1.0 - smoothstep(0.69, 0.74, cr));
}

void main() {
  vec3 frame = texture(uFrame, vUv).rgb;
  vec3 color = frame;
  if (uSmooth > 0.0) {
    vec2 p = vUv * uSize - uFace.xy;
    vec2 q = vec2(p.x * uFaceRot.x + p.y * uFaceRot.y, -p.x * uFaceRot.y + p.y * uFaceRot.x) / uFace.zw;
    float amount = uSmooth * (1.0 - smoothstep(0.75, 1.0, length(q))) * skin(frame);
    if (amount > 0.01) {
      // An edge keeping blur: neighbors much unlike this pixel (eyes, brows, lips) hardly count.
      vec3 sum = frame;
      float total = 1.0;
      for (int i = 0; i < 12; i++) {
        vec3 c = texture(uFrame, vUv + TAPS[i] * uRadius / uSize).rgb;
        vec3 d = c - frame;
        float w = exp(-dot(d, d) * 80.0) * (i < 6 ? 1.0 : 0.6);
        sum += c * w;
        total += w;
      }
      color = mix(frame, sum / total, amount * 0.9);
      // A little light on the face, like a ring light.
      color += (1.0 - color) * 0.06 * amount;
    }
  }
  if (uBackground > 0.5) {
    vec4 blur = texture(uBlur, vUv);
    vec3 room = blur.a > 0.01 ? blur.rgb / blur.a : color;
    float person = uMaskOn * smoothstep(0.35, 0.75, texture(uMask, vUv).r);
    color = mix(room, color, person);
  }
  color = color * uGain + uLift;
  vec3 sepia = vec3(dot(color, vec3(0.393, 0.769, 0.189)), dot(color, vec3(0.349, 0.686, 0.168)), dot(color, vec3(0.272, 0.534, 0.131)));
  color = mix(color, sepia, uSepia);
  color = mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, uSaturation);
  color = (color - 0.5) * uContrast + 0.5;
  color = mix(vec3(uFade), vec3(1.0 - uFade * 0.3), color);
  vec2 v = vUv - 0.5;
  color *= 1.0 - uVignette * smoothstep(0.15, 0.7, dot(v, v) * 2.0);
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const SPRITE_VERTEX = `#version 300 es
in vec2 aPos;
in vec2 aUv;
in float aAlpha;
uniform vec2 uSize;
out vec2 vUv;
out float vAlpha;
void main() {
  vUv = aUv;
  vAlpha = aAlpha;
  gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, 0.0, 1.0);
}`;

const SPRITE_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
in float vAlpha;
uniform sampler2D uAtlas;
out vec4 outColor;
void main() {
  outColor = texture(uAtlas, vUv) * vAlpha;
}`;

interface Program {
  program: WebGLProgram;
  uniform: (name: string) => WebGLUniformLocation | null;
}

const CONTEXT: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false };

export class EffectsRenderer {
  readonly gl: WebGL2RenderingContext;
  private readonly quad: WebGLVertexArrayObject;
  private readonly spriteVao: WebGLVertexArrayObject;
  private readonly spriteBuffer: WebGLBuffer;
  private readonly buffers: WebGLBuffer[] = [];
  private readonly mask: Program;
  private readonly down: Program;
  private readonly blur: Program;
  private readonly final: Program;
  private readonly sprite: Program;
  private readonly frame: WebGLTexture;
  private readonly empty: WebGLTexture;
  /** Two of each, written in turn: the person mask and the blur passes. */
  private masks: { texture: WebGLTexture; framebuffer: WebGLFramebuffer }[] = [];
  private blurs: { texture: WebGLTexture; framebuffer: WebGLFramebuffer }[] = [];
  private maskRead = 0;
  private hasMask = false;
  private atlas?: WebGLTexture;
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
    this.final = this.link(QUAD_VERTEX, FINAL_FRAGMENT);
    this.sprite = this.link(SPRITE_VERTEX, SPRITE_FRAGMENT);

    this.quad = this.vertexArray();
    this.buffer();
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.spriteVao = this.vertexArray();
    this.spriteBuffer = this.buffer();
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);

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
    gl.viewport(0, 0, this.smallWidth, this.smallHeight);
    this.bindTexture(0, current, this.mask.uniform('uCurrent'));
    this.bindTexture(1, this.hasMask ? this.masks[this.maskRead].texture : this.empty, this.mask.uniform('uPrevious'));
    gl.uniform2f(this.mask.uniform('uTexel'), 1 / this.smallWidth, 1 / this.smallHeight);
    gl.uniform1f(this.mask.uniform('uFirst'), this.hasMask ? 0 : 1);
    gl.uniform1f(this.mask.uniform('uFlip'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.maskRead = write;
    this.hasMask = true;
    this.unbind();
  }

  /** The new atlas of sticker pictures, or none. */
  setAtlas(source: OffscreenCanvas | HTMLCanvasElement | undefined) {
    const { gl } = this;
    if (this.atlas) gl.deleteTexture(this.atlas);
    this.atlas = undefined;
    if (!source) return;
    const atlas = this.texture();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.atlas = atlas;
    this.unbind();
  }

  render(options: RenderOptions) {
    const { gl, width, height } = this;
    if (!width || !height) return;
    this.prepare();
    const blurred = options.background !== 'off';
    if (blurred) {
      gl.useProgram(this.down.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurs[0].framebuffer);
      gl.viewport(0, 0, this.smallWidth, this.smallHeight);
      this.bindTexture(0, this.frame, this.down.uniform('uFrame'));
      this.bindTexture(1, this.hasMask ? this.masks[this.maskRead].texture : this.empty, this.down.uniform('uMask'));
      gl.uniform2f(this.down.uniform('uTexel'), 1 / width, 1 / height);
      // Until the person is found, all of the picture is blurred: the room never shows unblurred.
      gl.uniform1f(this.down.uniform('uMaskOn'), this.hasMask ? 1 : 0);
      gl.uniform1f(this.down.uniform('uFlip'), 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.useProgram(this.blur.program);
      gl.uniform1f(this.blur.uniform('uFlip'), 0);
      const strong = options.background === 'blur';
      const step = strong ? 2 : 1;
      for (let pass = 0; pass < (strong ? 3 : 2); pass++) {
        this.blurPass(0, 1, step / this.smallWidth, 0);
        this.blurPass(1, 0, 0, step / this.smallHeight);
      }
    }

    gl.useProgram(this.final.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    const u = this.final.uniform;
    this.bindTexture(0, this.frame, u('uFrame'));
    this.bindTexture(1, blurred ? this.blurs[0].texture : this.empty, u('uBlur'));
    this.bindTexture(2, this.hasMask ? this.masks[this.maskRead].texture : this.empty, u('uMask'));
    gl.uniform1f(u('uFlip'), 1);
    gl.uniform1f(u('uBackground'), blurred ? 1 : 0);
    gl.uniform1f(u('uMaskOn'), this.hasMask ? 1 : 0);
    gl.uniform2f(u('uSize'), width, height);
    const face = options.face;
    if (options.touchUp && face) {
      const c = Math.cos(face.angle);
      const s = Math.sin(face.angle);
      // The face oval: centered a little below the eyes, from the forehead to the chin.
      gl.uniform4f(u('uFace'), face.x - s * 0.35 * face.scale, face.y + c * 0.35 * face.scale, 1.25 * face.scale, 1.65 * face.scale);
      gl.uniform2f(u('uFaceRot'), c, s);
      gl.uniform1f(u('uSmooth'), face.opacity);
      gl.uniform1f(u('uRadius'), Math.max(2, face.scale * 0.18));
    } else {
      gl.uniform1f(u('uSmooth'), 0);
      gl.uniform4f(u('uFace'), 0, 0, 1, 1);
      gl.uniform2f(u('uFaceRot'), 1, 0);
      gl.uniform1f(u('uRadius'), 1);
    }
    const look = options.look;
    gl.uniform3f(u('uGain'), ...look.gain);
    gl.uniform3f(u('uLift'), ...look.lift);
    gl.uniform1f(u('uSepia'), look.sepia);
    gl.uniform1f(u('uSaturation'), look.saturation);
    gl.uniform1f(u('uContrast'), look.contrast);
    gl.uniform1f(u('uFade'), look.fade);
    gl.uniform1f(u('uVignette'), look.vignette);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (options.sprites?.length && this.atlas) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.sprite.program);
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, options.sprites, gl.DYNAMIC_DRAW);
      gl.uniform2f(this.sprite.uniform('uSize'), width, height);
      this.bindTexture(0, this.atlas, this.sprite.uniform('uAtlas'));
      gl.drawArrays(gl.TRIANGLES, 0, options.sprites.length / 5);
      gl.disable(gl.BLEND);
    }
    this.unbind();
  }

  dispose() {
    const { gl } = this;
    for (const target of [...this.masks, ...this.blurs]) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    for (const texture of [this.frame, this.empty, this.atlas]) if (texture) gl.deleteTexture(texture);
    for (const buffer of this.buffers) gl.deleteBuffer(buffer);
    gl.deleteVertexArray(this.quad);
    gl.deleteVertexArray(this.spriteVao);
    for (const { program } of [this.mask, this.down, this.blur, this.final, this.sprite]) gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private blurPass(from: number, to: number, x: number, y: number) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurs[to].framebuffer);
    this.bindTexture(0, this.blurs[from].texture, this.blur.uniform('uTex'));
    gl.uniform2f(this.blur.uniform('uStep'), x, y);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private resize(width: number, height: number) {
    const { gl } = this;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.smallWidth = Math.max(1, Math.ceil(width / 4));
    this.smallHeight = Math.max(1, Math.ceil(height / 4));
    for (const target of [...this.masks, ...this.blurs]) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    this.masks = [this.target(false), this.target(false)];
    this.blurs = [this.target(this.floatBuffers), this.target(this.floatBuffers)];
    this.hasMask = false;
    this.unbind();
  }

  private target(float: boolean) {
    const { gl } = this;
    const texture = this.texture();
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, this.smallWidth, this.smallHeight, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.smallWidth, this.smallHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer };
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
    for (let unit = 2; unit >= 0; unit--) {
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
    gl.bindAttribLocation(program, 1, 'aUv');
    gl.bindAttribLocation(program, 2, 'aAlpha');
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

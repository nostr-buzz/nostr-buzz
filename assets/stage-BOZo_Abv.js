import{A as e,Bt as t,C as n,Cr as r,Ct as i,Ft as a,G as o,H as s,Ht as c,I as l,J as u,Jn as d,Kn as f,Kt as p,N as m,Or as h,Ot as g,Rt as _,St as v,Vt as y,W as b,Wn as x,X as S,Y as ee,c as te,d as ne,dr as re,er as ie,f as ae,h as C,j as oe,kt as w,lt as se,qn as T,s as E,u as ce,ut as le,wr as D,xt as ue,yt as de}from"./three.core-6JBWp-n2.js";import{n as fe}from"./three.module-CZhQUxlM.js";import{a as pe,f as me,l as O,s as he,t as ge}from"./sounds-B1GkuoZ6.js";import{a as _e,i as ve,n as ye,o as be,r as xe}from"./beeModel-BxL9jIVY.js";function k(e,t=!0){return e.transparent=!0,e.depthWrite=!1,e.depthTest=t,e.blending=5,e.blendEquation=100,e.blendSrc=201,e.blendDst=205,e.blendSrcAlpha=201,e.blendDstAlpha=205,e}var Se=`
vec3 ballistic(vec3 velocity, float a, float drag, vec3 gravity) {
  return velocity * (1.0 - exp(-drag * a)) / drag + 0.5 * gravity * a * a;
}
`,Ce=`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;function A(e,n){let r=new t(1,1),i=new ee;i.index=r.index,i.setAttribute(`position`,r.getAttribute(`position`));for(let[t,r]of Object.entries(n))i.setAttribute(t,new u(new Float32Array(e*r),r));return i.instanceCount=e,i}function we(e){let n=new h(512,512,{depthBuffer:!1,generateMipmaps:!0,minFilter:le,magFilter:se}),r=new T({vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,fragmentShader:`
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
    `}),i=new v(new t(2,2),r);i.frustumCulled=!1;let a=new f;a.add(i);let o=e.getRenderTarget();return e.setRenderTarget(n),e.render(a,new ce),e.setRenderTarget(o),i.geometry.dispose(),r.dispose(),n}function Te(e){let t={uTime:{value:-1},uDrag:{value:3},uGravity:{value:new D},uGrow:{value:.6},uHeat:{value:1.15},uCool:{value:1.5},uHotAlpha:{value:.55},uOpacity:{value:1},uAtlas:{value:e}};return k(new T({uniforms:t,vertexShader:`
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
      ${Se}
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
    `,fragmentShader:`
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
    `}))}function Ee(){let e={uTime:{value:-1},uDrag:{value:2},uGravity:{value:new D(0,-3.2,0)},uTrail:{value:.05}};return k(new T({uniforms:e,vertexShader:`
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
      ${Se}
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
    `,fragmentShader:`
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
    `}))}function De(){let e={uTime:{value:-1},uGravity:{value:new D(0,-1.1,0)},uAlpha:{value:.45}};return k(new T({uniforms:e,vertexShader:`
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
      ${Se}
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
    `,fragmentShader:`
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
    `}))}function Oe(e){return k(new T({uniforms:{uTime:{value:-1},uDirection:{value:-1},uMap:{value:e}},vertexShader:`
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
    `,fragmentShader:`
      uniform sampler2D uMap;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(uMap, vUv);
      }
    `}))}function ke(e,t,n,r){let i={uScale:e,uHot:{value:new C(t)},uCool:{value:new C(n)},uAlpha:{value:r}};return k(new T({uniforms:i,vertexShader:`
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
    `,fragmentShader:`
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
    `}))}var j=class{capacity;points;position;life;size;velocity;age;span;next=0;live=0;constructor(e,t){this.capacity=e;let n=new te;this.position=new E(new Float32Array(e*3),3).setUsage(oe),this.life=new E(new Float32Array(e).fill(2),1).setUsage(oe),this.size=new E(new Float32Array(e),1).setUsage(oe),n.setAttribute(`position`,this.position),n.setAttribute(`aLife`,this.life),n.setAttribute(`aSize`,this.size),this.velocity=new Float32Array(e*3),this.age=new Float32Array(e),this.span=new Float32Array(e).fill(1),this.points=new c(n,t),this.points.frustumCulled=!1}emit(e,t,n,r,i,a){let o=this.next;this.next=(this.next+1)%this.capacity,this.life.getX(o)>1&&this.live++,this.position.setXYZ(o,e.x,e.y,e.z),this.velocity[o*3]=t,this.velocity[o*3+1]=n,this.velocity[o*3+2]=r,this.age[o]=0,this.span[o]=i,this.life.setX(o,0),this.size.setX(o,a)}update(e,t,n){if(this.live===0)return!1;let r=Math.exp(-n*e),i=this.position.array,a=this.life.array;for(let n=0;n<this.capacity;n++){if(a[n]>1)continue;this.age[n]+=e;let o=this.age[n]/this.span[n];if(o>1){a[n]=2,this.live--;continue}a[n]=o;let s=n*3;this.velocity[s+1]+=t*e,this.velocity[s]*=r,this.velocity[s+1]*=r,this.velocity[s+2]*=r,i[s]+=this.velocity[s]*e,i[s+1]+=this.velocity[s+1]*e,i[s+2]+=this.velocity[s+2]*e}return this.position.needsUpdate=!0,this.life.needsUpdate=!0,this.size.needsUpdate=!0,this.live>0}clear(){this.life.array.fill(2),this.life.needsUpdate=!0,this.live=0}};function Ae(e,t,n){let r={uWidth:{value:t},uSharp:{value:n},uReveal:{value:0},uAlpha:{value:0},uColor:{value:new C(e)}};return k(new T({uniforms:r,side:2,vertexShader:`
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
    `,fragmentShader:`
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
    `}),!1)}function M(e){let t={uRadius:{value:0},uWidth:{value:.02},uFill:{value:0},uAlpha:{value:0},uColor:{value:new C(e)}};return k(new T({uniforms:t,vertexShader:Ce,fragmentShader:`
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
    `}),!1)}function N(e,t=0){let n={uIntensity:{value:0},uColor:{value:new C(e)},uAngle:{value:0},uRays:{value:t}};return k(new T({uniforms:n,vertexShader:Ce,fragmentShader:`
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
    `}),!1)}function P(e,t){let n={uAlpha:{value:0},uColor:{value:new C(e)},uVignette:{value:t},uAspect:{value:1}};return k(new T({uniforms:n,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,fragmentShader:`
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
    `}),!1)}function je(e,t,n,r=0){let i=t.halfW/n,a=t.halfH/n,o=(e.x/t.pxPerUnit-t.halfW)/n,s=(t.halfH-e.y/t.pxPerUnit)/n;return{x:Math.min(i-r,Math.max(r-i,o)),y:Math.min(a-r,Math.max(r-a,s)),halfWidth:e.width/2/t.pxPerUnit/n}}var F=(e,t)=>e+Math.random()*(t-e);function I(e,t=.55){let n=Math.random()*2-1,r=Math.random()*Math.PI*2,i=Math.sqrt(1-n*n);return e.set(i*Math.cos(r),i*Math.sin(r),n*t)}var L=(e,t,n)=>{let r=Math.min(1,Math.max(0,(n-e)/(t-e)));return r*r*(3-2*r)},Me=e=>Math.min(1,Math.max(0,e));function R(e){return Math.min(1,Math.max(.62,560/e.pxPerUnit))}var z=ge/1e3,Ne=1.9,Pe=.5,Fe=.78,B=.1,Ie=.12,V=new D,H=new D,U=new a;function Le(){let e=document.createElement(`canvas`);e.width=512,e.height=512;let t=e.getContext(`2d`);if(!t)throw Error(`2D canvas unavailable`);t.fillStyle=`#2b2f39`,t.fillRect(0,0,512,512);let n=512/80;t.setTransform(n,0,0,n,-14*n,-30*n),t.fillStyle=`#ffffff`;for(let e of[42,64])t.beginPath(),t.ellipse(e,70,7,8.5,0,0,Math.PI*2),t.fill();t.fillStyle=`#0a0c10`;for(let e of[44.5,66.5])t.beginPath(),t.arc(e,72.5,3.6,0,Math.PI*2),t.fill();t.lineCap=`round`,t.lineWidth=3.5,t.strokeStyle=`#fbbf24`,t.stroke(new Path2D(`M33 59l14 5M73 59l-14 5`)),t.strokeStyle=`#ffffff`,t.stroke(new Path2D(`M43 88q11 9 22 0`));let r=new ne(e);return r.colorSpace=x,r.anisotropy=4,r}var Re=class{root=new s;trauma=0;counts;fuseRate;bomb=new s;body;fuse;fuseCurve;ember;spark;fuseSparks;dim;flash;blast=new s;heat;fireball;smoke;sparks;rings;debris;shards;bee;beeVelocity=new D;fuseLight;blastLight;startAt=0;outgoing=!1;top=2;emitDebt=0;beeSide=1;constructor(e){let r=e.tier===`low`;this.counts=r?{fireball:28,smoke:12,sparks:160,debris:10}:{fireball:44,smoke:18,sparks:300,debris:18},this.fuseRate=r?45:75,[this.fuseLight,this.blastLight]=e.lights,this.dim=new v(new t(2,2),P(`#0c0a09`,.45)),this.dim.frustumCulled=!1,this.dim.renderOrder=-10,this.flash=new v(new t(2,2),P(`#fff6dc`,0)),this.flash.frustumCulled=!1,this.flash.renderOrder=50,this.root.add(this.dim,this.flash);let a=new ie(Pe,56,40),s=a.getAttribute(`position`),c=a.getAttribute(`uv`);for(let e=0;e<s.count;e++)c.setXY(e,.5+s.getX(e)/(2*Pe),.5+s.getY(e)/(2*Pe));this.body=new g({map:Le(),roughness:.3,clearcoat:1,clearcoatRoughness:.1,emissive:`#ff3b0f`,emissiveIntensity:0}),this.bomb.add(new v(a,this.body));let l=new D(.68,.7,.18).normalize(),u=new v(new n(.15,.165,.16,32),new g({color:`#fbbf24`,roughness:.32,metalness:.35,clearcoat:.6}));u.position.copy(l).multiplyScalar(.53),u.quaternion.setFromUnitVectors(new D(0,1,0),l),this.bomb.add(u),this.fuseCurve=new ae([l.clone().multiplyScalar(.6),new D(.53,.51,.1),new D(.64,.59,.09),new D(.7,.7,.07),new D(.67,.8,.05)],!1,`centripetal`),this.fuse=new v(new re(this.fuseCurve,40,.026,8,!1),new w({color:`#a47148`,roughness:.9})),this.ember=new v(new ie(.036,12,8),new i({color:`#fff1b8`,toneMapped:!1})),this.bomb.add(this.fuse,this.ember),this.bomb.scale.setScalar(Fe),this.root.add(this.bomb),this.spark=new v(new t(.62,.62),N(`#ffb02e`,1)),this.spark.renderOrder=7,this.fuseSparks=new j(r?56:80,ke(e.scale,`#fff4c2`,`#ff8a1f`,.6)),this.fuseSparks.points.renderOrder=6,this.root.add(this.spark,this.fuseSparks.points),this.blast.position.y=B,this.root.add(this.blast),this.heat=new v(new t(3.6,3.6),N(`#ff7a1a`)),this.heat.renderOrder=3,this.smoke=new v(A(this.counts.smoke,{aVelocity:3,aParams:4,aSpin:1}),Te(e.atlas)),this.smoke.material.uniforms.uDrag.value=1.6,this.smoke.material.uniforms.uGravity.value.set(0,.34,0),this.smoke.material.uniforms.uGrow.value=.85,this.smoke.material.uniforms.uHeat.value=.32,this.smoke.material.uniforms.uCool.value=.55,this.smoke.material.uniforms.uHotAlpha.value=.5,this.smoke.material.uniforms.uOpacity.value=.82,this.smoke.renderOrder=1,this.fireball=new v(A(this.counts.fireball,{aVelocity:3,aParams:4,aSpin:1}),Te(e.atlas)),this.fireball.material.uniforms.uDrag.value=3.2,this.fireball.material.uniforms.uGravity.value.set(0,.25,0),this.fireball.renderOrder=2,this.sparks=new v(A(this.counts.sparks,{aVelocity:3,aParams:4}),Ee()),this.sparks.renderOrder=4,this.sparks.material.uniforms.uGravity.value.set(0,-2.4,0),this.rings=[`#fff1d6`,`#ff922b`].map(e=>{let n=new v(new t(4.8,4.8),M(e));return n.position.z=-.05,n.renderOrder=5,n});for(let e of[this.smoke,this.fireball,this.sparks])e.frustumCulled=!1;this.debris=new S(new o(1,0),new w({roughness:.5,metalness:.2,flatShading:!0,emissive:`#ff5a14`,emissiveIntensity:0}),this.counts.debris),this.debris.frustumCulled=!1;let d=new C(`#2b2f38`),f=new C(`#fbbf24`);for(let e=0;e<this.counts.debris;e++)this.debris.setColorAt(e,e%4==0?f:d);let p=this.counts.debris;this.shards={position:new Float32Array(p*3),velocity:new Float32Array(p*3),axis:new Float32Array(p*3),spin:new Float32Array(p),size:new Float32Array(p*3)},this.bee=ve(.35),this.bee.head.rotation.y=ye.headYaw,this.bee.root.scale.setScalar(Ie),this.blast.add(this.heat,this.smoke,this.fireball,this.sparks,...this.rings,this.debris,this.bee.root),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n),this.top=t.halfH/n+.9;for(let e of[this.dim,this.flash])e.material.uniforms.uAspect.value=t.halfW/t.halfH;this.startAt=e.start,this.outgoing=e.outgoing,this.emitDebt=0,this.fuseSparks.clear(),this.fillFireball(),this.fillSmoke(),this.fillSparks(),this.fillShards(),this.beeSide=Math.random()<.5?-1:1,this.beeVelocity.set(this.beeSide*F(1.4,1.8),F(2.5,2.9),1.8),this.prepare()}prepare(){this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1,this.fuseSparks.clear(),this.fuseLight.intensity=0,this.blastLight.intensity=0,this.trauma=0}update(e,t){let n=(e-this.startAt)/1e3;if(n>z+Ne)return!1;let r=n-z;return this.updateScreen(n,r),this.updateBomb(n,t),this.updateBlast(n,r,t),!0}updateScreen(e,t){this.dim.material.uniforms.uAlpha.value=t<0?.3*L(0,.35,e)+.14*L(.5,z,e):.5*(1-L(.85,1.8499999999999999,t));let n=t<0?0:t<.03?t/.03:Math.exp(-(t-.03)*16);this.flash.material.uniforms.uAlpha.value=n*(this.outgoing?.5:.7),this.flash.visible=n>.002}updateBomb(e,t){let n=e<z;if(this.bomb.visible=n,this.spark.visible=n,this.fuseLight.intensity=0,n){let n=B,r=0,i=1,a=1;if(e<.33){let t=e/.33;if(n=this.top+(B-this.top)*t*t,r=-.61+.71*t,t>.85){let e=(t-.85)/.15;i=1+.14*e,a=1-.16*e}}else if(e<.45){let t=(e-.33)/.12;n=B+.16*(1-(1-t)*(1-t)),r=.1-.15*t,i=1.14-.18*t,a=.84+.21*t}else if(e<.56){let t=(e-.45)/.11;n=B+.16*(1-t*t),r=-.05+.07*t,i=.96+.09*t,a=1.05-.1*t}else if(e<.68){let t=L(.56,.68,e);r=.02*(1-t),i=1.05-.05*t,a=.95+.05*t}let o=L(.55,z,e),s=e>.6?Math.sin(e*48)*.07*(.4+o):0,c=1+.035*Math.sin(e*70)*o,l=e>z-.07?1+.35*((e-(z-.07))/.07)**2:1,u=(1+.16*o*o)*l*Fe;this.bomb.position.set(Math.sin(e*61)*.012*o,n-Pe*Fe*(1-a),0),this.bomb.rotation.set(0,Math.sin(e*2.3)*.16-.12,r+s),this.bomb.scale.set(i*u*c,a*u*c,u),this.body.emissiveIntensity=o**3*(.16+.08*Math.sin(e*38));let d=1-.78*Me(e/z),f=this.fuse.geometry.parameters.tubularSegments,p=this.fuse.geometry.parameters.radialSegments;this.fuse.geometry.setDrawRange(0,Math.max(1,Math.floor(f*d))*p*6),this.fuseCurve.getPointAt(d,this.ember.position),this.root.updateMatrixWorld(!0);let m=this.root.worldToLocal(this.ember.getWorldPosition(V));this.spark.position.copy(m),this.spark.position.z+=.02,this.spark.scale.setScalar(1+.25*Math.sin(e*93)+.15*Math.sin(e*57)),this.spark.material.uniforms.uAngle.value=e*9,this.spark.material.uniforms.uIntensity.value=1.1+o*.5;let h=m.x,g=m.y,_=m.z;this.fuseLight.position.copy(this.root.localToWorld(V.set(h,g,_+.25))),this.fuseLight.intensity=(.55+.25*Math.sin(e*71)+.15*Math.sin(e*43))*(1+o),this.emitDebt+=t*this.fuseRate;let v=h-this.bomb.position.x,y=g-this.bomb.position.y,b=Math.hypot(v,y)||1;for(V.set(h,g,_);this.emitDebt>=1;){--this.emitDebt,I(H,1);let e=F(.5,1.3),t=v/b*.6+H.x*.9,n=y/b*.6+H.y*.9+.45,r=H.z*.9,i=Math.hypot(t,n,r)||1;this.fuseSparks.emit(V,t/i*e,n/i*e,r/i*e,F(.2,.42),F(.03,.055))}}this.fuseSparks.update(t,-2.2,1.4)}updateBlast(e,t,n){let r=t>=0,i=L(.55,z,e);this.heat.material.uniforms.uIntensity.value=r?1.6*Math.exp(-t*2.4):.5*i*i,this.heat.scale.setScalar(r?1+t*.6:.35+.25*i);for(let e of[this.fireball,this.smoke,this.sparks])e.visible=r,e.material.uniforms.uTime.value=t;this.rings.forEach((e,n)=>{let r=t-n*.08;if(e.visible=r>=0&&r<.85,!e.visible)return;let i=e.material.uniforms;i.uRadius.value=.8*(1-Math.exp(-r*4.2)),i.uWidth.value=.03*(1-r*.6),i.uFill.value=n===0?.12:0,i.uAlpha.value=(1-L(0,.85,r))*(n===0?.9:.6)}),this.blastLight.intensity=r?10*Math.exp(-t*3.2)*(.85+.15*Math.sin(t*60)):0,r&&this.blastLight.position.copy(this.root.localToWorld(V.set(0,B,.7))),this.debris.visible=r,this.debris.material.emissiveIntensity=r?1.3*Math.exp(-t*2.2):0,r&&this.updateShards(t,n),this.updateBee(t);let a=.12*L(z-.45,z,e),o=r?Math.max(0,1-t/.75)**2:0;this.trauma=Math.max(r?0:a,o)*(this.outgoing?.5:1)}updateShards(e,t){let{position:n,velocity:r,size:i,spin:a}=this.shards,o=1-L(1.2,1.7,e),s=Math.exp(-.5*t);for(let c=0;c<this.counts.debris;c++){let l=c*3;r[l+1]-=4.2*t;for(let e=0;e<3;e++)r[l+e]*=s,n[l+e]+=r[l+e]*t;H.fromArray(this.shards.axis,l),U.position.fromArray(n,l),U.quaternion.setFromAxisAngle(H,a[c]*e),U.scale.set(i[l]*o,i[l+1]*o,i[l+2]*o),U.updateMatrix(),this.debris.setMatrixAt(c,U.matrix)}this.debris.instanceMatrix.needsUpdate=!0}updateBee(e){let t=e-.04,n=this.bee.root;if(n.visible=t>=0&&t<1.35,!n.visible)return;n.position.set(this.beeVelocity.x*t,.05+this.beeVelocity.y*t-1.7*t*t,.15+this.beeVelocity.z*t);let r=Math.min(1,t/.12);n.scale.setScalar(Ie*(1+.3*Math.sin(r*Math.PI))*r),n.rotation.set(t*.6,t*2.5*this.beeSide,-this.beeSide*9*t),be(this.bee.wings,e,100,.38);for(let e of this.bee.eyes)e.scale.set(1.35,1.35,1)}fillFireball(){let e=this.fireball.geometry,t=e.getAttribute(`aVelocity`),n=e.getAttribute(`aParams`),r=e.getAttribute(`aSpin`),i=this.fireball.material.uniforms.uDrag.value;for(let e=0;e<this.counts.fireball;e++){I(V,.6);let a=.1+.7*Math.random()**.75;t.setXYZ(e,V.x*a*i,V.y*a*i*.9,V.z*a*i),n.setXYZW(e,Math.random()*.04+a*.05,F(.75,1.2),F(.42,.85)*(1.2-a*.35),Math.random()),r.setX(e,F(-1.2,1.2))}t.needsUpdate=!0,n.needsUpdate=!0,r.needsUpdate=!0}fillSmoke(){let e=this.smoke.geometry,t=e.getAttribute(`aVelocity`),n=e.getAttribute(`aParams`),r=e.getAttribute(`aSpin`),i=this.smoke.material.uniforms.uDrag.value;for(let e=0;e<this.counts.smoke;e++){I(V,.5);let a=F(.25,.9);t.setXYZ(e,V.x*a*i,V.y*a*i*.8,V.z*a*i);let o=F(.14,.4);n.setXYZW(e,o,Math.min(F(1.15,1.5),Ne-o),F(.7,1.15),Math.random()),r.setX(e,F(-.6,.6))}t.needsUpdate=!0,n.needsUpdate=!0,r.needsUpdate=!0}fillSparks(){let e=this.sparks.geometry,t=e.getAttribute(`aVelocity`),n=e.getAttribute(`aParams`);for(let e=0;e<this.counts.sparks;e++){I(V,.5);let r=2.2+5*Math.random()**1.5;t.setXYZ(e,V.x*r,V.y*r+.6,V.z*r),n.setXYZW(e,Math.random()*.04,F(.45,1.2),F(.012,.032),Math.random())}t.needsUpdate=!0,n.needsUpdate=!0}fillShards(){let{position:e,velocity:t,axis:n,spin:r,size:i}=this.shards;for(let a=0;a<this.counts.debris;a++){let o=a*3;I(V,.6);let s=F(1.5,3.2);e[o]=V.x*.15,e[o+1]=V.y*.15,e[o+2]=V.z*.15,t[o]=V.x*s,t[o+1]=V.y*s+.8,t[o+2]=V.z*s,I(H,1).normalize(),H.toArray(n,o),r[a]=F(6,14)*(Math.random()<.5?-1:1);let c=F(.035,.085);i[o]=c,i[o+1]=c*F(.45,.8),i[o+2]=c*F(.25,.5)}}},ze=.13,Be=new D(-.78,-1.05,0),Ve=.9,He=new D,W=new D,Ue=new D,We=class{root=new s;trauma=0;flyers;trail;trailRate;waves;startAt=0;end=0;outgoing=!1;constructor(e){let n=e.tier===`low`;this.trailRate=n?40:70,this.flyers=Array.from({length:n?2:3},()=>{let e=ve(.32);e.head.rotation.y=ye.headYaw;for(let t of e.eyes)t.scale.set(1.2,1.2,1);return this.root.add(e.root),{model:e,delay:0,duration:1,yaw:0,debt:0}}),this.trail=new j(n?170:280,ke(e.scale,`#fff3bf`,`#f59f00`,.85)),this.trail.points.renderOrder=4,this.waves=[0,1,2].map(()=>{let e=new v(new t(3.2,3.2),M(`#fcc419`));return e.position.z=-.3,e.renderOrder=3,e}),this.root.add(this.trail.points,...this.waves),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n);let r=t.halfW/n,i=t.halfH/n;this.startAt=e.start,this.outgoing=e.outgoing,this.trail.clear(),this.root.visible=!0,this.trail.points.visible=!0;for(let e of this.waves)e.visible=!1;let a=0;this.flyers.forEach((e,t)=>{if(e.debt=0,e.model.root.visible=!1,e.model.root.scale.setScalar(ze),this.outgoing&&t>0){e.path=void 0;return}e.path=this.outgoing?this.outgoingPath(r,i):this.incomingPath(t,this.flyers.length,r,i);let n=this.outgoing?3.2:2.6;e.duration=Math.min(this.outgoing?1.4:2.4,Math.max(this.outgoing?.9:1.6,e.path.getLength()/n)),e.delay=this.outgoing?0:t*.17,e.yaw=e.path.getTangentAt(0,W).x<0?-Math.PI:0,a=Math.max(a,e.delay+e.duration)}),this.end=a+Ve}prepare(){this.root.visible=!0,this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1,this.trail.clear()}update(e,t){let n=(e-this.startAt)/1e3;return n>this.end?!1:(this.flyers.forEach((e,r)=>{let i=e.model.root,a=e.path?(n-e.delay)/e.duration:-1;if(i.visible=a>=0&&a<=1,!e.path||!i.visible)return;e.path.getPointAt(a,He),e.path.getTangentAt(a,W),i.position.copy(He),i.position.y+=Math.sin(n*21+r*2)*.012;let o=W.x<0?-Math.PI:0;e.yaw+=(o-e.yaw)*(1-Math.exp(-t*11));let s=Math.max(-.75,Math.min(.75,Math.atan2(W.y,Math.abs(W.x)+.001)));if(i.rotation.set(Math.sin(n*9+r)*.12,e.yaw,s*.85),be(e.model.wings,n,95,.34),e.model.antennae.forEach((e,t)=>{e.rotation.z=Math.sin(n*30+t*1.3+r)*.14}),e.debt+=t*this.trailRate,e.debt>=1)for(i.updateMatrixWorld(!0),this.root.worldToLocal(i.localToWorld(Ue.copy(Be)));e.debt>=1;)--e.debt,this.trail.emit(Ue,-W.x*.25+F(-.15,.15),-W.y*.25+F(-.15,.15)-.12,F(-.08,.08),F(.5,.85),F(.035,.06))}),this.trail.update(t,-.25,1.2),this.outgoing||this.waves.forEach((e,t)=>{let r=n-t*.13;if(e.visible=r>=0&&r<=1,!e.visible)return;let i=e.material.uniforms;i.uRadius.value=.9*(1-(1-r)**3),i.uWidth.value=.012+.01*(1-r),i.uFill.value=.08,i.uAlpha.value=.75*(1-r)**1.5}),!0)}incomingPath(e,t,n,r){let i=e%2==0?1:-1,a=t===1?0:e/(t-1)-.5,o=F(-.18,.18)*Math.min(n,1.4),s=a*Math.min(r,1.6)*.9+F(-.08,.08),c=F(.24,.34),l=[new D(-i*(n+.5),s+F(-.35,-.05),-.2),new D(o-i*c*1.8,s-c*.95,0)];for(let e=0;e<6;e++){let t=-Math.PI/2+i*e*Math.PI/3;l.push(new D(o+Math.cos(t)*c,s+Math.sin(t)*c,Math.sin(t)*.15))}return l.push(new D(o+i*c*1.2,s-c*.75,.05)),l.push(new D(i*(n+.5),s+F(.35,.75),.2)),new ae(l,!1,`centripetal`)}outgoingPath(e,t){let n=Math.random()<.5?-1:1;return new ae([new D(n*.15,-t-.4,.1),new D(n*.3,-t*.45,0),new D(-n*.2,-t*.05,.1),new D(n*.15,t*.35,0),new D(n*Math.min(.55,e*.5),t+.5,-.1)],!1,`centripetal`)}},G=[`#ff3b5c`,`#ffd23f`,`#3bd4ff`,`#b46bff`,`#4dff88`,`#ff8a3d`,`#ff5cc8`],Ge=`#ffc44d`,Ke=`#ff4d7d`,K=[`peony`,`ring`,`double`,`heart`,`glitter`,`willow`],q=new D,qe=new p,Je=new m,Ye=new C,J={r:0,g:0,b:0},Xe=class{root=new s;trauma=0;perShell;trailRate;sparks;trails;flashes;night;launches=[];startAt=0;end=0;outgoing=!1;constructor(e){let n=e.tier===`low`;this.perShell=n?64:110,this.trailRate=n?70:130,this.night=new v(new t(2,2),P(`#070b1f`,.5)),this.night.frustumCulled=!1,this.night.renderOrder=-10,this.flashes=K.map(()=>{let e=new v(new t(1.5,1.5),N(`#ffffff`));return e.renderOrder=2,e}),this.trails=new j(n?240:460,ke(e.scale,`#fff6dc`,`#ffae42`,.5)),this.trails.points.renderOrder=3;let r=K.length*this.perShell;this.sparks=new v(A(r,{aOrigin:3,aVelocity:3,aParams:4,aColor:3,aMotion:3}),De()),this.sparks.frustumCulled=!1,this.sparks.renderOrder=4,this.root.add(this.night,...this.flashes,this.trails.points,this.sparks),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n),this.night.material.uniforms.uAspect.value=t.halfW/t.halfH,this.startAt=e.start,this.outgoing=e.outgoing,this.trails.clear();let r=t.halfW/n,i=t.halfH/n,a=e.outgoing?3:K.length,o=Array.from({length:a},(e,t)=>(t+.5)/a*2-1).sort(()=>Math.random()-.5),s=[...G].sort(()=>Math.random()-.5),c=e.anchor?je(e.anchor,t,n,.1):void 0,l=c?Math.min(1.1,i*.8-c.y):0;this.launches=o.map((t,n)=>{let a,o;c?(a=Math.min(r*.8,Math.max(-r*.8,c.x+t*Math.min(r*.6,1.1)+F(-.06,.06))),o=c.y+(l>.45?F(.4,1)*l:F(-.4,.1))):(a=t*Math.min(r*.62,1.5)+F(-.08,.08),o=e.outgoing?F(.3,.6)*i:F(.15,.62)*Math.min(i,1.8));let u=new D(a,o,F(-.3,.2));return{from:c?new D(c.x+F(-.5,.5)*c.halfWidth,c.y,u.z):new D(a+F(-.25,.25),-i-.15,u.z),to:u,at:pe[n],color:K[n]===`heart`?Ke:K[n]===`willow`?Ge:s[n%s.length],debt:0}}),this.flashes.forEach((e,t)=>{let n=this.launches[t];n&&(e.position.copy(n.to),e.material.uniforms.uColor.value.set(n.color))}),this.end=0;for(let e=0;e<K.length;e++)this.end=Math.max(this.end,this.fillShell(e,this.launches[e]));this.prepare()}prepare(){this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1,this.trails.clear(),this.trauma=0}update(e,t){let n=(e-this.startAt)/1e3;if(n>this.end)return!1;let r=this.outgoing?.22:.42;this.night.material.uniforms.uAlpha.value=r*L(0,.45,n)*(1-L(this.end-1,this.end-.1,n)),this.sparks.material.uniforms.uTime.value=n;let i=0;return this.flashes.forEach((e,r)=>{let a=this.launches[r];if(!a){e.visible=!1;return}let o=(n-(a.at-he))/he;o>=0&&o<1&&this.climb(a,o,r,t);let s=n-a.at,c=s<0?0:1.5*Math.exp(-s*9);e.material.uniforms.uIntensity.value=c,e.visible=c>.01,e.scale.setScalar(1+Math.max(0,s)*.8),s>=0&&(i+=.2*Math.exp(-s*10))}),this.trauma=Math.min(.4,i)*(this.outgoing?.5:1),this.trails.update(t,-1.4,1.2),!0}climb(e,t,n,r){let i=1-(1-t)*(1-t);for(q.lerpVectors(e.from,e.to,i),q.x+=Math.sin(t*11+n)*.012,e.debt+=r*this.trailRate*(1-t*.5);e.debt>=1;)--e.debt,this.trails.emit(q,F(-.12,.12),F(-.6,-.15),0,F(.22,.45),F(.016,.028));this.trails.emit(q,0,0,0,.05,.07)}fillShell(e,t){let n=this.sparks.geometry,r=n.getAttribute(`aOrigin`),i=n.getAttribute(`aVelocity`),a=n.getAttribute(`aParams`),o=n.getAttribute(`aColor`),s=n.getAttribute(`aMotion`),c=e*this.perShell;for(let e of[r,i,a,o,s])e.needsUpdate=!0;if(!t){for(let e=c;e<c+this.perShell;e++)a.setXYZW(e,999,1,0,0);return 0}let l=K[e],u=this.perShell,d=G[(G.indexOf(t.color)+3)%G.length]??Ge;l===`ring`&&(Je.set(F(.6,1.1),F(-.5,.5),F(0,Math.PI)),qe.setFromEuler(Je));let f=0;for(let e=0;e<u;e++){let n=c+e,p=1.25*F(.92,1.06),m=F(1.2,1.55),h=2.2,g=1,_=.1,v=.017,y=Math.random()*.75,b=Math.random()<.1?`#ffffff`:t.color;if(l===`peony`)I(q,.6).normalize();else if(l===`ring`){if(e<u*.75){let t=e/(u*.75)*Math.PI*2+F(-.02,.02);q.set(Math.cos(t),Math.sin(t),0).applyQuaternion(qe)}else I(q,.6).normalize(),p*=.35,b=`#ffffff`}else if(l===`double`)I(q,.6).normalize(),e<u*.4&&(p*=.5,b=d);else if(l===`heart`){let t=e/u*Math.PI*2,n=16*Math.sin(t)**3,r=13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t);q.set(n/17,r/17+.15,F(-.06,.06)),p=1.3,g=.55,m=F(1.35,1.6)}else l===`glitter`?(I(q,.6).normalize(),p*=F(.85,1),y=F(.76,1),b=Math.random()<.5?`#fff3c4`:t.color,m=F(1.5,1.9),g=1.2,_=.05,v=.015):(I(q,.6).normalize(),p=1.35*F(.9,1.05),h=2.6,g=1.7,m=F(1.7,2.05),_=.3,v=.014,y=Math.random()<.5?F(.76,1):Math.random()*.75,b=Ge);let S=t.at+F(0,.03);r.setXYZ(n,t.to.x,t.to.y,t.to.z),i.setXYZ(n,q.x*p,q.y*p,q.z*p),a.setXYZW(n,S,m,v,y),Ye.set(b).getRGB(J,x),o.setXYZ(n,J.r,J.g,J.b),s.setXYZ(n,h,g,_),f=Math.max(f,S+m)}return f+.1}},Ze=[`#ff2d55`,`#ff5c8a`,`#e11d48`,`#ff7aa2`,`#ff3b6b`,`#d6246e`],Qe=.85,$e=.08,et=.52,Y=new D,X=new a,tt=new ue().makeScale(0,0,0);function nt(e){let t=new d;t.moveTo(0,-1),t.bezierCurveTo(.2,-.75,1,-.35,1,.25),t.bezierCurveTo(1,.65,.8,.9,.5,.9),t.bezierCurveTo(.25,.9,.05,.75,0,.55),t.bezierCurveTo(-.05,.75,-.25,.9,-.5,.9),t.bezierCurveTo(-.8,.9,-1,.65,-1,.25),t.bezierCurveTo(-1,-.35,-.2,-.75,0,-1);let n=new l(t,{depth:.3,bevelEnabled:!0,bevelThickness:.28,bevelSize:.16,bevelSegments:Math.max(3,Math.round(6*e)),curveSegments:Math.max(10,Math.round(28*e))});return n.center(),n.scale(.43,.43,.43),n}function rt(e){return e<=0?0:e>=1?1:1+2**(-10*e)*Math.sin((e*10-.75)*(2*Math.PI/3))}function it(e){if(e<0)return 0;let t=e/.06;return t*Math.exp(1-t)}var at=class{root=new s;trauma=0;count;big;hearts;glow;ring;sparkles;dim;position;velocity;motion;size;born;life;startAt=0;end=0;last=0;outgoing=!1;rising=!1;bigSize=Qe;burst=!1;sparkleDebt=0;constructor(e){let n=e.tier===`low`;this.count=n?16:28;let r=nt(n?.5:1);this.dim=new v(new t(2,2),P(`#1a0510`,.6)),this.dim.frustumCulled=!1,this.dim.renderOrder=-10,this.glow=new v(new t(2.4,2.4),N(`#ff4d7d`)),this.glow.position.set(0,$e,-.4),this.glow.renderOrder=1,this.ring=new v(new t(4,4),M(`#ff8fb1`)),this.ring.position.set(0,$e,-.2),this.ring.renderOrder=5,this.big=new v(r,new g({color:`#ff1f4f`,roughness:.2,clearcoat:1,clearcoatRoughness:.06,emissive:`#ff1f4f`,emissiveIntensity:.06})),this.big.position.y=$e,this.hearts=new S(r,new g({color:`#ffffff`,roughness:.24,clearcoat:1,clearcoatRoughness:.1,emissive:`#40000f`,emissiveIntensity:.4}),this.count),this.hearts.frustumCulled=!1;let i=new C;for(let e=0;e<this.count;e++)this.hearts.setColorAt(e,i.set(Ze[e%Ze.length])),this.hearts.setMatrixAt(e,tt);this.sparkles=new j(n?120:220,ke(e.scale,`#ffffff`,`#ff6b9a`,.45)),this.sparkles.points.renderOrder=6,this.position=new Float32Array(this.count*3),this.velocity=new Float32Array(this.count*3),this.motion=new Float32Array(this.count*3),this.size=new Float32Array(this.count),this.born=new Float32Array(this.count),this.life=new Float32Array(this.count),this.root.add(this.dim,this.glow,this.ring,this.big,this.hearts,this.sparkles.points),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n),this.dim.material.uniforms.uAspect.value=t.halfW/t.halfH,this.startAt=e.start,this.outgoing=e.outgoing,this.rising=e.outgoing&&!e.anchor,this.bigSize=e.anchor?et:Qe,this.burst=!1,this.sparkleDebt=0,this.last=0,this.sparkles.clear();let r=t.halfW/n,i=t.halfH/n,a=e.anchor?je(e.anchor,t,n,.45):{x:0,y:$e};this.big.position.set(a.x,a.y,0),this.glow.position.set(a.x,a.y,-.4),this.ring.position.set(a.x,a.y,-.2),this.end=0;for(let t=0;t<this.count;t++){let n=t*3;if(this.rising)this.born[t]=F(0,.55),this.position.set([F(-.75,.75)*Math.min(r,1.6),-i-.25,F(-.4,.3)],n),this.velocity.set([F(-.35,.35),F(2.6,3.6),0],n),this.life[t]=F(1.7,2.1),this.size[t]=F(.12,.2);else{I(Y,.45).normalize();let r=e.outgoing?F(1.1,2.3):F(1.3,2.8);this.born[t]=e.outgoing?F(0,.35):O+F(0,.04),this.position.set([a.x+Y.x*.15,a.y+Y.y*.15,Y.z*.15],n),this.velocity.set([Y.x*r,Y.y*r+.6,Y.z*r],n),this.life[t]=F(1.6,2.4),this.size[t]=F(.09,.18)}this.motion.set([F(2.2,4)*(Math.random()<.5?-1:1),F(3,6),F(0,Math.PI*2)],n),this.end=Math.max(this.end,this.born[t]+this.life[t])}if(this.end+=.1,e.outgoing&&e.anchor)for(let e=0;e<this.sparkles.capacity/5;e++)I(Y,.5).normalize().multiplyScalar(F(.5,1.6)),this.sparkles.emit(this.big.position,Y.x,Y.y,Y.z,F(.4,.9),F(.02,.04));this.prepare(),this.ring.visible=!1,this.big.visible=!e.outgoing,this.glow.visible=!e.outgoing}prepare(){this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1,this.sparkles.clear(),this.trauma=0}update(e,t){let n=(e-this.startAt)/1e3;if(n>this.end)return!1;let r=Math.max(0,Math.min(.05,n-this.last));return this.last=n,this.dim.material.uniforms.uAlpha.value=(this.outgoing?.06:.16)*L(0,.3,n)*(1-L(this.end-.8,this.end,n)),this.outgoing||this.updateBig(n),this.updateHearts(n,r),this.sparkles.update(t,.35,1.6),!0}updateBig(e){let t=0;me.forEach((n,r)=>{t+=(r%2==0?.17:.11)*it(e-n)});let n=e-O,r=rt(e/.4),i=1-.1*L(O-.25,O-.02,e),a=n<0?1:1.15*(1-L(0,.1,n)),o=this.bigSize*r*(1+t)*i*a;this.big.visible=o>.001,this.big.scale.setScalar(Math.max(o,1e-4)),this.big.rotation.set(Math.sin(e*1.9)*.08,Math.sin(e*2.2)*.3,Math.sin(e*1.7)*.05),this.big.material.emissiveIntensity=.06+1.6*t;let s=n<0?(.3+3*t)*Math.min(1,e/.3):1.8*Math.exp(-n*5);this.glow.material.uniforms.uIntensity.value=s,this.glow.visible=s>.01,this.glow.scale.setScalar((n<0?1+t:1+n*1.5)*(this.bigSize/Qe));let c=n/.9;if(this.ring.visible=c>=0&&c<1,this.ring.visible){let e=this.ring.material.uniforms;e.uRadius.value=.8*(this.bigSize/Qe)*(1-Math.exp(-c*4)),e.uWidth.value=.025,e.uFill.value=.08,e.uAlpha.value=.85*(1-L(.2,1,c))}if(n>=0&&!this.burst){this.burst=!0;let e=this.sparkles.capacity/3;for(let t=0;t<e;t++)I(Y,.5).normalize().multiplyScalar(F(.6,2.2)),this.sparkles.emit(this.big.position,Y.x,Y.y,Y.z,F(.5,1.1),F(.02,.045))}this.trauma=Math.min(.45,t*.9+(n>=0?.35*Math.exp(-n*8):0))}updateHearts(e,t){let n=Math.exp(-(this.rising?.6:1.8)*t),r=(this.rising?.3:1.1)*t,i=0;for(let a=0;a<this.count;a++){let o=e-this.born[a];if(o<0||o>this.life[a]){this.hearts.setMatrixAt(a,tt);continue}i++;let s=a*3;this.velocity[s]*=n,this.velocity[s+1]=this.velocity[s+1]*n+r,this.velocity[s+2]*=n,this.position[s]+=this.velocity[s]*t,this.position[s+1]+=this.velocity[s+1]*t,this.position[s+2]+=this.velocity[s+2]*t;let c=rt(o/.3)*(1-L(this.life[a]-.45,this.life[a],o)),l=this.motion[s],u=this.motion[s+1],d=this.motion[s+2];X.position.set(this.position[s],this.position[s+1],this.position[s+2]),X.rotation.set(Math.sin(o*u+d)*.2,Math.sin(o*l+d)*.85,Math.sin(o*u*.8+d)*.35),X.scale.setScalar(Math.max(this.size[a]*2*c,1e-4)),X.updateMatrix(),this.hearts.setMatrixAt(a,X.matrix)}if(this.hearts.instanceMatrix.needsUpdate=!0,i!==0)for(this.sparkleDebt+=t*(this.outgoing?40:28);this.sparkleDebt>=1;){--this.sparkleDebt;let t=Math.floor(Math.random()*this.count),n=e-this.born[t];n<0||n>this.life[t]||(Y.fromArray(this.position,t*3),this.sparkles.emit(Y,F(-.2,.2),F(-.3,.1),0,F(.3,.6),F(.015,.03)))}}},ot=`🎉`,st=de.degToRad(15),Z=128,ct=class{root=new s;trauma=0;count;canvas;texture;drops;emoji=``;startAt=0;end=0;constructor(e){this.count=e.tier===`low`?40:72,this.canvas=document.createElement(`canvas`),this.canvas.width=Z,this.canvas.height=Z,this.texture=new ne(this.canvas),this.texture.premultiplyAlpha=!0,this.texture.anisotropy=2,this.drops=new v(A(this.count,{aStart:3,aParams:4,aMotion:4}),Oe(this.texture)),this.drops.frustumCulled=!1,this.root.add(this.drops),this.paint(ot),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n),this.paint(e.emoji??ot),this.startAt=e.start;let r=e.anchor?je(e.anchor,t,n):void 0,i=e.outgoing||!!r;this.drops.material.uniforms.uDirection.value=i?1:-1;let a=t.halfW/n,o=t.halfH/n,s=r?Math.min(r.halfWidth,a*.9):0,c=t.halfH/Math.tan(st),l=this.drops.geometry,u=l.getAttribute(`aStart`),d=l.getAttribute(`aParams`),f=l.getAttribute(`aMotion`);this.end=0;for(let t=0;t<this.count;t++){let l=!i&&Math.random()<.08,p=l?F(.5,.9):r?F(-.9,.5):F(-1.6,.6),m=(c-p*n)/c,h=l?F(.34,.42):r?F(.14,.22):F(.15,.25),g=o*m+h,_,v;r?(_=(r.x+F(-1,1)*s)*m,v=r.y*m):(_=(i?F(-.8,.8)*Math.min(a,1.8):F(-1.05,1.05)*a)*m,v=i?-g:g);let y=r?Math.random()**1.1*(e.outgoing?.7:1.5):i?F(0,.45):Math.random()**1.3*1.5,b=r?F(1.4,2.5):i?F(2.6,3.5):F(1.5,2.3)*(1+p*.15)*(l?1.25:1),x=i?.4:1.1;u.setXYZ(t,_,v,p),d.setXYZW(t,y,b,h,Math.random()),f.setXYZW(t,F(.03,.1),F(2,4),F(-1.6,1.6),x);let S=r?g-v:2*g,ee=(-b+Math.sqrt(b*b+2*x*S))/x;this.end=Math.max(this.end,y+ee)}for(let e of[u,d,f])e.needsUpdate=!0;this.end+=.05,this.prepare()}prepare(){this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1}update(e){let t=(e-this.startAt)/1e3;return t>this.end?!1:(this.drops.material.uniforms.uTime.value=t,!0)}paint(e){if(e===this.emoji)return;this.emoji=e;let t=this.canvas.getContext(`2d`);if(!t)return;t.clearRect(0,0,Z,Z),t.font=`${Math.round(Z*.72)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif`,t.textAlign=`left`,t.textBaseline=`alphabetic`;let n=t.measureText(e),r=n.actualBoundingBoxLeft+n.actualBoundingBoxRight,i=n.actualBoundingBoxAscent+n.actualBoundingBoxDescent;t.shadowColor=`rgba(0, 0, 0, 0.28)`,t.shadowBlur=6,t.shadowOffsetY=3,t.fillText(e,(Z-r)/2+n.actualBoundingBoxLeft,(Z-i)/2+n.actualBoundingBoxAscent-2),this.texture.needsUpdate=!0}},lt=`#ffc43d`,ut=`#ff9a1f`,Q=.13,dt=72,ft=28,pt=190,mt=4.2,ht=new C,gt={r:0,g:0,b:0},_t=new D,$=new a,vt=new p,yt=new m;function bt(e,t,n,i){let a=[e.clone(),t.clone()],o=e.distanceTo(t)*i;for(let e=0;e<n;e++){let e=[];for(let t=0;t<a.length-1;t++){let n=a[t],i=a[t+1],s=n.y-i.y,c=i.x-n.x,l=Math.hypot(s,c)||1,u=F(-1,1)*o;e.push(n,new r((n.x+i.x)/2+s/l*u,(n.y+i.y)/2+c/l*u))}e.push(a[a.length-1]),a=e,o*=.55}return a}function xt(){let e=document.createElement(`canvas`);e.width=128,e.height=128;let t=e.getContext(`2d`);if(t){let e=t.createRadialGradient(51.2,44.8,6.4,64,64,64);e.addColorStop(0,`#ffe9a3`),e.addColorStop(.6,`#f6bd3a`),e.addColorStop(1,`#c98410`),t.fillStyle=e,t.fillRect(0,0,128,128),t.strokeStyle=`rgba(120, 66, 0, 0.45)`,t.lineWidth=5,t.beginPath(),t.arc(64,64,51.2,0,Math.PI*2),t.stroke();let n=[[.57,.16],[.31,.55],[.48,.55],[.41,.86],[.71,.43],[.53,.43],[.62,.16]],r=(e,r)=>{t.beginPath(),n.forEach(([n,i],a)=>a?t.lineTo(n*128+e,i*128+r):t.moveTo(n*128+e,i*128+r)),t.closePath(),t.fill()};t.fillStyle=`rgba(255, 244, 200, 0.85)`,r(-1.5,-1.5),t.fillStyle=`#a35f00`,r(0,0)}let n=new ne(e);return n.colorSpace=x,n.anisotropy=4,n}var St=class{root=new s;trauma=0;kit;boltGeometry;glow;core;flash;halo;rings;tint;sparks;coins;flights;target=new D;startAt=0;end=0;power=.5;incoming=!1;used=0;bottom=-2;constructor(e){this.kit=e;let r=e.tier===`low`;this.boltGeometry=new te,this.boltGeometry.setAttribute(`position`,new E(new Float32Array(1296),3)),this.boltGeometry.setAttribute(`aNormal`,new E(new Float32Array(864),2)),this.boltGeometry.setAttribute(`aSide`,new E(new Float32Array(432),1)),this.boltGeometry.setAttribute(`aAlong`,new E(new Float32Array(432),1)),this.boltGeometry.setAttribute(`aWeight`,new E(new Float32Array(432),1)),this.glow=new v(this.boltGeometry,Ae(ut,.085,2.2)),this.core=new v(this.boltGeometry,Ae(`#fff1c2`,.016,3));for(let e of[this.glow,this.core])e.frustumCulled=!1;this.glow.renderOrder=3,this.core.renderOrder=4,this.tint=new v(new t(2,2),P(`#ffb21f`,.2)),this.tint.frustumCulled=!1,this.tint.renderOrder=-10,this.halo=new v(new t(3.2,3.2),N(ut)),this.halo.renderOrder=1,this.flash=new v(new t(1.7,1.7),N(lt,1)),this.flash.renderOrder=5,this.rings=[lt,`#fff3cf`].map(e=>{let n=new v(new t(2.6,2.6),M(e));return n.renderOrder=2,n}),this.sparks=new v(A(r?Math.round(pt*.55):pt,{aOrigin:3,aVelocity:3,aParams:4,aColor:3,aMotion:3}),De()),this.sparks.frustumCulled=!1,this.sparks.renderOrder=6;let i=new n(1,1,.14,36);i.rotateX(Math.PI/2);let a=new w({color:`#f0b030`,emissive:`#7a4a00`,emissiveIntensity:.3,metalness:1,roughness:.32}),o=xt(),s=new w({map:o,emissiveMap:o,emissive:`#ffffff`,emissiveIntensity:.28,metalness:.7,roughness:.3});this.coins=new S(i,[a,s,s],r?Math.round(ft*.6):ft),this.coins.frustumCulled=!1,this.coins.renderOrder=7,this.flights=Array.from({length:this.coins.count},()=>({velocity:new D,axis:new D(0,1,0),turn:0,delay:0,life:0,size:0,tilt:new p})),this.hideCoins(),this.root.add(this.tint,this.halo,...this.rings,this.glow,this.core,this.flash,this.sparks,this.coins),this.root.visible=!1}start(e,t){let n=R(t);this.root.scale.setScalar(n),this.tint.material.uniforms.uAspect.value=t.halfW/t.halfH,this.startAt=e.start,this.incoming=!e.outgoing,this.power=Math.min(1,Math.max(0,e.power??.5))*(this.incoming?.75:1);let r=t.halfW/n,i=t.halfH/n;if(this.bottom=-i-.3,e.anchor){let r=je(e.anchor,t,n,.15);this.target.set(r.x,r.y,0)}else this.target.set(0,i*.2,0);for(let e of[this.flash,this.halo,...this.rings])e.position.copy(this.target);this.flash.material.uniforms.uAngle.value=F(0,Math.PI/4),this.strike(r,i),this.end=1.6,this.fillSparks(),this.launchCoins(),this.prepare()}prepare(){this.root.traverse(e=>{e.visible=!0})}stop(){this.root.visible=!1,this.trauma=0,this.kit.lights[0].intensity=0,this.hideCoins()}update(e,t){let n=(e-this.startAt)/1e3;if(n>this.end)return!1;let r=this.power,i=n-Q,a=Math.min(1.05,n/Q*1.05),o=(n<Q?1:n<.2?.35:n<.27?1:.8)*(1-L(.3,.55,n));this.glow.material.uniforms.uReveal.value=a,this.core.material.uniforms.uReveal.value=a,this.glow.material.uniforms.uAlpha.value=o*.75,this.core.material.uniforms.uAlpha.value=o*1.25;let s=Math.max(0,i),c=+(i>=0);this.flash.material.uniforms.uIntensity.value=c*(1.2+.8*r)*Math.exp(-s*6),this.flash.material.uniforms.uAngle.value+=t*.6,this.flash.scale.setScalar(.7+.5*r+s*.6),this.halo.material.uniforms.uIntensity.value=c*(.14+.18*r)*Math.exp(-s*2.5),this.tint.material.uniforms.uAlpha.value=this.incoming?0:c*(.06+.1*r)*Math.exp(-s*4),this.rings.forEach((e,t)=>{let n=s-t*.12,i=Math.min(1,Math.max(0,n/(.65+.2*r)));e.visible=c>0&&n>0&&i<1&&(t===0||r>.35),e.material.uniforms.uRadius.value=(1-(1-i)**3)*(.55+.4*r),e.material.uniforms.uWidth.value=.01+.01*(1-i),e.material.uniforms.uAlpha.value=(.8-t*.3)*(1-L(.2,1,i))});let l=this.kit.lights[0];return l.position.set(this.target.x*this.root.scale.x,this.target.y*this.root.scale.y,.6),l.color.set(`#ffb347`),l.intensity=c*(1+1.2*r)*Math.exp(-s*4),this.sparks.material.uniforms.uTime.value=n,this.moveCoins(n),this.trauma=c*(.12+.28*r)*Math.exp(-s*9),!0}strike(e,t){let n=new r(this.target.x,this.target.y),i=new r(Math.min(e*.9,Math.max(-e*.9,n.x+F(-.45,.45))),t+.15),a=bt(i,n,5,.16),o=this.writeLine(a,0,1,1,0),s=this.power>.5?3:2;for(let e=0;e<s;e++){let e=Math.floor(F(.25,.7)*(a.length-1)),t=a[e],s=a[Math.min(a.length-1,e+2)],c=Math.atan2(s.y-t.y,s.x-t.x)+(Math.random()<.5?-1:1)*F(.35,.8),l=i.distanceTo(n)*F(.18,.32),u=new r(t.x+Math.cos(c)*l,t.y+Math.sin(c)*l),d=e/(a.length-1);o=this.writeLine(bt(t,u,3,.2),d,d+.18,.5,o)}this.boltGeometry.setDrawRange(0,o*6);for(let e of[`position`,`aNormal`,`aSide`,`aAlong`,`aWeight`])this.boltGeometry.getAttribute(e).needsUpdate=!0}writeLine(e,t,n,r,i){let a=this.boltGeometry.getAttribute(`position`),o=this.boltGeometry.getAttribute(`aNormal`),s=this.boltGeometry.getAttribute(`aSide`),c=this.boltGeometry.getAttribute(`aAlong`),l=this.boltGeometry.getAttribute(`aWeight`),u=e.map((t,n)=>{let r=e[Math.max(0,n-1)],i=e[Math.min(e.length-1,n+1)],a=r.y-i.y,o=i.x-r.x,s=Math.hypot(a,o)||1;return[a/s,o/s]}),d=i;for(let i=0;i<e.length-1&&d<dt;i++,d++)[[i,-1],[i,1],[i+1,1],[i,-1],[i+1,1],[i+1,-1]].forEach(([i,f],p)=>{let m=d*6+p,h=i/(e.length-1);a.setXYZ(m,e[i].x,e[i].y,0),o.setXY(m,u[i][0],u[i][1]),s.setX(m,f),c.setX(m,t+(n-t)*h),l.setX(m,r===1?1:r*(1-.7*h))});return d}fillSparks(){let e=this.sparks.geometry,t=e.getAttribute(`aOrigin`),n=e.getAttribute(`aVelocity`),r=e.getAttribute(`aParams`),i=e.getAttribute(`aColor`),a=e.getAttribute(`aMotion`);for(let e of[t,n,r,i,a])e.needsUpdate=!0;let o=e.instanceCount,s=Math.round(o*(.35+.65*this.power));for(let e=0;e<o;e++){if(e>=s){r.setXYZW(e,999,1,0,0);continue}I(_t,.5).normalize();let o=F(.7,1.5)*(.85+.45*this.power),c=Math.random()<.15+.35*this.power,l=F(.6,1.25)*(c?1.3:1),u=Q+F(0,.05);t.setXYZ(e,this.target.x,this.target.y,this.target.z),n.setXYZ(e,_t.x*o,_t.y*o+.2,_t.z*o),r.setXYZW(e,u,l,F(.011,.018),c?F(.76,1):Math.random()*.75),ht.set(Math.random()<.2?`#ffffff`:Math.random()<.55?lt:ut).getRGB(gt,x),i.setXYZ(e,gt.r,gt.g,gt.b),a.setXYZ(e,2.4,c?1.4:.9,.08),this.end=Math.max(this.end,u+l+.1)}}launchCoins(){this.used=Math.min(this.coins.count,this.incoming?10:this.coins.count,Math.round(3+(this.coins.count-3)*this.power**1.3));for(let e=0;e<this.used;e++){let t=this.flights[e],n=F(-1.05,1.05),r=F(1.4,2.5)*(.9+.25*this.power);t.velocity.set(Math.sin(n)*r,Math.cos(n)*r,F(-.25,.35)),t.axis.set(F(-.3,.3),1,F(-.3,.3)).normalize(),t.turn=F(7,15)*(Math.random()<.5?-1:1),t.delay=Q+F(0,.12),t.size=F(.06,.09),t.tilt.setFromEuler(yt.set(F(-.5,.5),0,F(-.4,.4)));let i=t.velocity.y,a=this.target.y-this.bottom;t.life=Math.min(2.6,(i+Math.sqrt(i*i+2*mt*a))/mt),this.end=Math.max(this.end,t.delay+t.life)}}moveCoins(e){for(let t=0;t<this.coins.count;t++){let n=this.flights[t],r=e-n.delay;if(t>=this.used||r<0||r>n.life){$.scale.setScalar(0),$.updateMatrix(),this.coins.setMatrixAt(t,$.matrix);continue}$.position.set(this.target.x+n.velocity.x*r,this.target.y+n.velocity.y*r-.5*mt*r*r,this.target.z+n.velocity.z*r),vt.setFromAxisAngle(n.axis,n.turn*r),$.quaternion.copy(n.tilt).multiply(vt);let i=Math.min(1,r/.08),a=1-L(n.life-.25,n.life,r);$.scale.setScalar(n.size*i*a),$.updateMatrix(),this.coins.setMatrixAt(t,$.matrix)}this.coins.instanceMatrix.needsUpdate=!0}hideCoins(){$.position.set(0,0,0),$.quaternion.identity(),$.scale.setScalar(0),$.updateMatrix();for(let e=0;e<this.coins.count;e++)this.coins.setMatrixAt(e,$.matrix);this.coins.instanceMatrix.needsUpdate=!0}},Ct=30;function wt(){let e=navigator;return(e.hardwareConcurrency||4)<=3||(e.deviceMemory??8)<=3||e.connection?.saveData===!0}var Tt=class t{onLost;canvas;renderer;scene=new f;camera=new _(Ct,1,.1,60);studio;atlas;kit;effects;active=new Set;view={halfW:1,halfH:1,pxPerUnit:200};home=new D(0,0,4);running=!1;frame=0;last=0;width=0;height=0;pixelRatio;frames=0;slowFrames=0;lowered=!1;shake=!0;disposed=!1;constructor(){this.canvas=document.createElement(`canvas`),this.canvas.setAttribute(`aria-hidden`,`true`),Object.assign(this.canvas.style,{position:`fixed`,inset:`0`,width:`100%`,height:`100%`,pointerEvents:`none`,zIndex:`95`,display:`none`}),document.body.append(this.canvas);let t=window.devicePixelRatio||1;try{this.renderer=new fe({canvas:this.canvas,alpha:!0,premultipliedAlpha:!0,antialias:t<2,stencil:!1,powerPreference:`default`})}catch(e){throw this.canvas.remove(),e}this.renderer.setClearColor(0,0),this.renderer.outputColorSpace=x,this.renderer.toneMapping=7;let n=wt()?`low`:`high`;this.pixelRatio=Math.min(t,n===`low`?1.25:1.75),this.renderer.setPixelRatio(this.pixelRatio),this.renderer.setSize(1,1,!1),this.studio=xe(this.renderer),this.scene.environment=this.studio.target.texture,this.atlas=we(this.renderer);let r=new e(`#fffaf0`,1.5);r.position.set(-3.5,5.5,6);let i=new e(`#ffffff`,.7);i.position.set(5,0,5);let a=new e(`#ffd27a`,1.4);a.position.set(4,3,-6);let o=[new y(`#ffae42`,0,0,2),new y(`#ffa040`,0,0,2)];this.scene.add(r,i,a,new b(`#ffffff`,`#4a3a1c`,.6),...o),this.kit={tier:n,scale:{value:1},atlas:this.atlas.texture,lights:o},this.effects={bomb:new Re(this.kit),buzz:new We(this.kit),fireworks:new Xe(this.kit),hearts:new at(this.kit),rain:new ct(this.kit),zap:new St(this.kit)};for(let e of Object.values(this.effects))this.scene.add(e.root);this.camera.position.copy(this.home),this.canvas.addEventListener(`webglcontextlost`,this.lose)}static async create(){let e=new t;try{await e.warm()}catch(t){throw e.dispose(),t}return e}async warm(){for(let e of Object.values(this.effects))e.prepare();if(await this.renderer.compileAsync(this.scene,this.camera),this.disposed)throw Error(`3D effects lost while loading`);this.renderer.render(this.scene,this.camera);for(let e of Object.values(this.effects))e.stop()}play(e,t){if(this.disposed)return!1;let n=this.effects[e];return this.shake=t.shake,this.wake(),n.start(t,this.view),this.active.add(n),!0}wake(){this.running||(this.running=!0,this.canvas.style.display=`block`,this.resize(),window.addEventListener(`resize`,this.resize),this.last=performance.now(),this.frames=0,this.slowFrames=0,this.frame=requestAnimationFrame(this.tick))}sleep(){this.running=!1,cancelAnimationFrame(this.frame),window.removeEventListener(`resize`,this.resize),this.canvas.style.display=`none`,this.renderer.setSize(1,1,!1),this.width=0,this.height=0}resize=()=>{let e=this.canvas.clientWidth||window.innerWidth,t=this.canvas.clientHeight||window.innerHeight;if(e===this.width&&t===this.height)return;this.width=e,this.height=t,this.renderer.setSize(e,t,!1);let n=e/t;this.view.halfH=n<1?1/n:1,this.view.halfW=this.view.halfH*n,this.view.pxPerUnit=t/(2*this.view.halfH),this.home.set(0,0,this.view.halfH/Math.tan(de.degToRad(Ct/2))),this.camera.aspect=n,this.camera.position.copy(this.home),this.camera.updateProjectionMatrix(),this.kit.scale.value=t*this.renderer.getPixelRatio()*.5*this.camera.projectionMatrix.elements[5]};tick=e=>{if(!this.running)return;let t=Math.min(.05,Math.max(0,(e-this.last)/1e3));this.last=e,this.adapt(t);let n=0;for(let r of this.active){if(!r.update(e,t)){r.stop(),this.active.delete(r);continue}n=Math.max(n,r.trauma)}if(this.active.size===0){this.sleep();return}let r=this.shake?n:0,i=e/1e3;this.camera.position.set(this.home.x+r*.07*(Math.sin(i*47.3)+.6*Math.sin(i*31.7)),this.home.y+r*.06*(Math.sin(i*39.1+1.3)+.6*Math.sin(i*27.4)),this.home.z),this.camera.rotation.z=r*.025*Math.sin(i*33.3+.7),this.renderer.render(this.scene,this.camera),this.frame=requestAnimationFrame(this.tick)};adapt(e){this.frames++,!(this.lowered||this.frames<4||this.frames>40)&&(e>.026&&this.slowFrames++,!(this.slowFrames<8||this.pixelRatio<=1)&&(this.lowered=!0,this.pixelRatio=Math.max(1,this.pixelRatio*.7),this.renderer.setPixelRatio(this.pixelRatio),this.width=0,this.resize()))}lose=()=>{this.dispose(),this.onLost?.()};dispose(){this.disposed||(this.disposed=!0,this.running=!1,cancelAnimationFrame(this.frame),window.removeEventListener(`resize`,this.resize),this.canvas.removeEventListener(`webglcontextlost`,this.lose),_e(this.scene),this.atlas.dispose(),this.studio.target.dispose(),this.studio.pmrem.dispose(),this.renderer.dispose(),this.canvas.remove())}};export{Tt as EffectsStage};
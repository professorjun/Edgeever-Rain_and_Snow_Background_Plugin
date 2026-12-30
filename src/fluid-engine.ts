import type { FluidPalette, MountedEffectHandle, OverlayIntensity } from "./types";

/**
 * Full 7-Pass Semi-Lagrangian Eulerian Navier-Stokes Fluid Solver in WebGL2
 * using Ping-Pong half-float framebuffers:
 *   1. Splat (impulse velocity + ink dye injection)
 *   2. Curl (vorticity field)
 *   3. Vorticity Confinement (restores crisp silk-like swirling eddies)
 *   4. Divergence
 *   5. Pressure Jacobi Solver (16 iterations enforcing div(u) = 0)
 *   6. Gradient Subtract
 *   7. Semi-Lagrangian Advection (velocity & high-res dye)
 *   8. Display Pass with minimalist Sumi-e ink shading (light/dark adaptive)
 */

interface FBO {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
  texelSizeX: number;
  texelSizeY: number;
  attach: (unit: number) => number;
}

interface DoubleFBO {
  width: number;
  height: number;
  texelSizeX: number;
  texelSizeY: number;
  read: FBO;
  write: FBO;
  swap: () => void;
}

const BASE_VERT = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
uniform vec2 texelSize;
out vec2 vUv;
out vec2 vL;
out vec2 vR;
out vec2 vT;
out vec2 vB;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const SPLAT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTarget;
uniform float aspectRatio;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main() {
  vec2 p = vUv - point;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / max(radius, 1e-5)) * color;
  vec3 base = texture(uTarget, vUv).xyz;
  outColor = vec4(base + splat, 1.0);
}
`;

const ADVECTION_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform float dissipation;
void main() {
  vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize;
  vec4 result = texture(uSource, coord);
  float decay = 1.0 + dissipation * dt;
  outColor = result / decay;
}
`;

const DIVERGENCE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;
uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).x;
  float R = texture(uVelocity, vR).x;
  float T = texture(uVelocity, vT).y;
  float B = texture(uVelocity, vB).y;
  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) L = -C.x;
  if (vR.x > 1.0) R = -C.x;
  if (vT.y > 1.0) T = -C.y;
  if (vB.y < 0.0) B = -C.y;
  float div = 0.5 * (R - L + T - B);
  outColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

const CURL_FRAG = `#version 300 es
precision highp float;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;
uniform sampler2D uVelocity;
void main() {
  float L = texture(uVelocity, vL).y;
  float R = texture(uVelocity, vR).y;
  float T = texture(uVelocity, vT).x;
  float B = texture(uVelocity, vB).x;
  float vorticity = R - L - T + B;
  outColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}
`;

const VORTICITY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main() {
  float L = texture(uCurl, vL).x;
  float R = texture(uCurl, vR).x;
  float T = texture(uCurl, vT).x;
  float B = texture(uCurl, vB).x;
  float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 vel = texture(uVelocity, vUv).xy;
  vel += force * dt;
  vel = clamp(vel, -1000.0, 1000.0);
  outColor = vec4(vel, 0.0, 1.0);
}
`;

const PRESSURE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main() {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  float divergence = texture(uDivergence, vUv).x;
  float pressure = (L + R + B + T - divergence) * 0.25;
  outColor = vec4(pressure, 0.0, 0.0, 1.0);
}
`;

const GRADIENT_SUBTRACT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main() {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  vec2 vel = texture(uVelocity, vUv).xy;
  vel.xy -= vec2(R - L, T - B);
  outColor = vec4(vel, 0.0, 1.0);
}
`;

const CLEAR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTexture;
uniform float value;
void main() {
  outColor = value * texture(uTexture, vUv);
}
`;

const DISPLAY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 outColor;

uniform sampler2D uTexture;
uniform float uDark;
uniform float uInkMode;
uniform float uIntensity;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 c = texture(uTexture, vUv).rgb;
  float mag = length(c);
  if (mag < 0.002) {
    outColor = vec4(0.0);
    return;
  }

  // Subtle surface relief shading from dye density gradient for silky liquid depth
  float dL = length(texture(uTexture, vL).rgb);
  float dR = length(texture(uTexture, vR).rgb);
  float dT = length(texture(uTexture, vT).rgb);
  float dB = length(texture(uTexture, vB).rgb);
  vec3 n = normalize(vec3((dL - dR) * 2.4, (dB - dT) * 2.4, 0.35));
  float spec = pow(max(dot(n, normalize(vec3(-0.35, 0.55, 0.76))), 0.0), 10.0);
  float diffuse = clamp(dot(n, vec3(0.0, 0.35, 0.94)) * 0.35 + 0.75, 0.65, 1.15);

  if (uInkMode > 0.5) {
    // Minimalist Sumi-e ink palette:
    // Light theme -> deep pine-soot charcoal with cool indigo wash edges
    // Dark theme  -> luminous silver-mist ink fading into quiet slate
    float density = 1.0 - exp(-mag * 1.45 * uIntensity);
    float edgeMask = smoothstep(0.04, 0.52, density);
    vec3 lightDeep = vec3(0.095, 0.118, 0.155);
    vec3 lightWash = vec3(0.36, 0.42, 0.49);
    vec3 darkCore = vec3(0.84, 0.89, 0.96);
    vec3 darkWash = vec3(0.35, 0.44, 0.58);

    vec3 inkCol = uDark > 0.5
      ? mix(darkWash, darkCore, edgeMask) * diffuse + vec3(0.95, 0.98, 1.0) * spec * 0.22
      : mix(lightWash, lightDeep, edgeMask) * diffuse + vec3(0.72, 0.78, 0.86) * spec * 0.12;

    float alpha = clamp(density * (uDark > 0.5 ? 0.66 : 0.72), 0.0, 0.86);
    outColor = vec4(clamp(inkCol, 0.0, 1.0) * alpha, alpha);
    return;
  }

  // Chromatic palettes (aurora / gold / prism) with silky sheen and soft tone mapping
  float alpha = clamp((1.0 - exp(-mag * 1.2 * uIntensity)) * 0.82, 0.0, 0.88);
  vec3 mapped = (c / (1.0 + c * 0.55)) * diffuse + vec3(1.0) * spec * 0.18;
  outColor = vec4(clamp(mapped, 0.0, 1.0) * alpha, alpha);
}
`;

function compileProgram(
  gl: WebGL2RenderingContext,
  fragSrc: string,
): { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> } | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  gl.shaderSource(vs, BASE_VERT);
  gl.compileShader(vs);
  gl.shaderSource(fs, fragSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
}

function pickPaletteColor(palette: FluidPalette, t: number, speed: number): [number, number, number] {
  if (palette === "ink") {
    // Subtle neutral ink variations (sumi-e density driven in display shader)
    const v = 0.55 + 0.35 * Math.min(1, speed);
    return [v * 0.92, v * 0.96, v];
  }
  if (palette === "aurora") {
    const p = 0.5 + 0.5 * Math.sin(t * 0.9);
    return [0.12 + 0.14 * p, 0.48 + 0.25 * (1 - p), 0.72 + 0.24 * p];
  }
  if (palette === "gold") {
    const p = 0.5 + 0.5 * Math.sin(t * 0.7);
    return [0.76 + 0.18 * p, 0.56 + 0.16 * p, 0.24 + 0.1 * (1 - p)];
  }
  // prism
  const h = (t * 0.32) % 1;
  const r = Math.abs(h * 6 - 3) - 1;
  const g = 2 - Math.abs(h * 6 - 2);
  const b = 2 - Math.abs(h * 6 - 4);
  return [
    Math.max(0, Math.min(1, r)) * 0.75 + 0.12,
    Math.max(0, Math.min(1, g)) * 0.75 + 0.12,
    Math.max(0, Math.min(1, b)) * 0.75 + 0.12,
  ];
}

export function mountFluidEngine(
  canvas: HTMLCanvasElement,
  options: { palette: FluidPalette; intensity: OverlayIntensity; isDark: boolean },
): MountedEffectHandle | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const hasFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
  const hasHalfFloatLinear = Boolean(gl.getExtension("OES_texture_half_float_linear") || gl.getExtension("OES_texture_float_linear"));
  const filtering = hasHalfFloatLinear ? gl.LINEAR : gl.NEAREST;
  const texType = hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const rgbaInternal = hasFloat ? gl.RGBA16F : gl.RGBA8;
  const rgInternal = hasFloat ? gl.RG16F : gl.RGBA8;
  const rInternal = hasFloat ? gl.R16F : gl.RGBA8;
  const rgFormat = hasFloat ? gl.RG : gl.RGBA;
  const rFormat = hasFloat ? gl.RED : gl.RGBA;

  const splatProg = compileProgram(gl, SPLAT_FRAG);
  const advectProg = compileProgram(gl, ADVECTION_FRAG);
  const divProg = compileProgram(gl, DIVERGENCE_FRAG);
  const curlProg = compileProgram(gl, CURL_FRAG);
  const vortProg = compileProgram(gl, VORTICITY_FRAG);
  const pressProg = compileProgram(gl, PRESSURE_FRAG);
  const gradProg = compileProgram(gl, GRADIENT_SUBTRACT_FRAG);
  const clearProg = compileProgram(gl, CLEAR_FRAG);
  const dispProg = compileProgram(gl, DISPLAY_FRAG);

  if (
    !splatProg ||
    !advectProg ||
    !divProg ||
    !curlProg ||
    !vortProg ||
    !pressProg ||
    !gradProg ||
    !clearProg ||
    !dispProg
  ) {
    return null;
  }

  const vao = gl.createVertexArray();
  const createdTextures: WebGLTexture[] = [];
  const createdFbos: WebGLFramebuffer[] = [];

  const createFBO = (
    w: number,
    h: number,
    internalFormat: number,
    format: number,
    filter: number,
  ): FBO => {
    gl.activeTexture(gl.TEXTURE0);
    const texture = gl.createTexture()!;
    createdTextures.push(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, texType, null);

    const fbo = gl.createFramebuffer()!;
    createdFbos.push(fbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    return {
      texture,
      fbo,
      width: w,
      height: h,
      texelSizeX: 1 / w,
      texelSizeY: 1 / h,
      attach(unit: number) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        return unit;
      },
    };
  };

  const createDoubleFBO = (
    w: number,
    h: number,
    internalFormat: number,
    format: number,
    filter: number,
  ): DoubleFBO => {
    let fbo1 = createFBO(w, h, internalFormat, format, filter);
    let fbo2 = createFBO(w, h, internalFormat, format, filter);
    return {
      width: w,
      height: h,
      texelSizeX: fbo1.texelSizeX,
      texelSizeY: fbo1.texelSizeY,
      get read() {
        return fbo1;
      },
      get write() {
        return fbo2;
      },
      swap() {
        const tmp = fbo1;
        fbo1 = fbo2;
        fbo2 = tmp;
      },
    };
  };

  const getRes = (base: number) => {
    const aspect = (canvas.clientWidth || window.innerWidth || 1280) / Math.max(1, canvas.clientHeight || window.innerHeight || 720);
    const ratio = aspect < 1 ? 1 / aspect : aspect;
    const min = Math.round(base);
    const max = Math.round(base * ratio);
    return aspect > 1 ? { width: max, height: min } : { width: min, height: max };
  };

  const simRes = getRes(128);
  const dyeRes = getRes(512);

  const velocity = createDoubleFBO(simRes.width, simRes.height, rgInternal, rgFormat, filtering);
  const dye = createDoubleFBO(dyeRes.width, dyeRes.height, rgbaInternal, gl.RGBA, filtering);
  const divergence = createFBO(simRes.width, simRes.height, rInternal, rFormat, gl.NEAREST);
  const curl = createFBO(simRes.width, simRes.height, rInternal, rFormat, gl.NEAREST);
  const pressure = createDoubleFBO(simRes.width, simRes.height, rInternal, rFormat, gl.NEAREST);

  const blit = (target: FBO | null) => {
    if (target) {
      gl.viewport(0, 0, target.width, target.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    } else {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  };

  let currentPalette: FluidPalette = options.palette;
  let currentIntensity: OverlayIntensity = options.intensity;
  let currentDark: boolean = options.isDark;

  const getScale = () =>
    currentIntensity === "subtle" ? 0.65 : currentIntensity === "vivid" ? 1.35 : 1.0;
  const velDissipation = 0.25;
  const pressureDecay = 0.8;

  let destroyed = false;
  let rafId = 0;
  let lastPtrX = 0.5;
  let lastPtrY = 0.5;
  let hasPtr = false;
  const t0 = performance.now();

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round((canvas.clientWidth || window.innerWidth || 1280) * dpr));
    const h = Math.max(1, Math.round((canvas.clientHeight || window.innerHeight || 720) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const splat = (x: number, y: number, dx: number, dy: number, colorScale = 1, radiusMul = 1) => {
    if (destroyed) return;
    const intensityScale = getScale();
    const baseRadius = 0.0018 * (currentIntensity === "vivid" ? 1.25 : 1.0);
    const aspect = canvas.width / Math.max(1, canvas.height);
    const radius = baseRadius * radiusMul * (aspect > 1 ? aspect : 1);

    gl.useProgram(splatProg.program);
    gl.uniform1i(splatProg.uniforms.uTarget!, velocity.read.attach(0));
    gl.uniform1f(splatProg.uniforms.aspectRatio!, aspect);
    gl.uniform2f(splatProg.uniforms.point!, x, y);
    gl.uniform3f(splatProg.uniforms.color!, dx, dy, 0);
    gl.uniform1f(splatProg.uniforms.radius!, radius);
    blit(velocity.write);
    velocity.swap();

    const nowSec = (performance.now() - t0) * 0.001;
    const speed = Math.min(1, Math.hypot(dx, dy) / 280);
    const [r, g, b] = pickPaletteColor(currentPalette, nowSec + x * 0.4 + y * 0.25, speed);
    gl.uniform1i(splatProg.uniforms.uTarget!, dye.read.attach(0));
    gl.uniform3f(
      splatProg.uniforms.color!,
      r * colorScale * intensityScale,
      g * colorScale * intensityScale,
      b * colorScale * intensityScale,
    );
    blit(dye.write);
    dye.swap();
  };

  const onMove = (ev: PointerEvent) => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const x = ev.clientX / w;
    const y = 1 - ev.clientY / h;
    if (!hasPtr) {
      lastPtrX = x;
      lastPtrY = y;
      hasPtr = true;
      return;
    }
    const intensityScale = getScale();
    const dx = (x - lastPtrX) * 5800 * intensityScale;
    const dy = (y - lastPtrY) * 5800 * intensityScale;
    lastPtrX = x;
    lastPtrY = y;
    if (Math.hypot(dx, dy) > 1.5) {
      splat(x, y, dx, dy, 0.52, 1.0);
    }
  };

  const onDown = (ev: PointerEvent) => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const x = ev.clientX / w;
    const y = 1 - ev.clientY / h;
    const intensityScale = getScale();
    // Ink blossom burst on click: 5 radial filaments
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + Math.random() * 0.4;
      const force = (160 + Math.random() * 140) * intensityScale;
      splat(x, y, Math.cos(ang) * force, Math.sin(ang) * force, 0.65, 1.35);
    }
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onDown, { passive: true });
  resize();

  // Gentle opening ink brushstroke so user immediately sees the fluid physics
  splat(0.32, 0.55, 220, 90, 0.75, 1.5);
  splat(0.68, 0.45, -220, -70, 0.75, 1.5);

  let lastFrame = performance.now();

  const step = (dt: number) => {
    // 1. Curl
    gl.useProgram(curlProg.program);
    gl.uniform2f(curlProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(curlProg.uniforms.uVelocity!, velocity.read.attach(0));
    blit(curl);

    const intensityScale = getScale();
    const curlStrength = currentPalette === "ink" ? 24 * intensityScale : 30 * intensityScale;
    const dyeDissipation = currentPalette === "ink" ? 0.92 : 1.15;

    // 2. Vorticity confinement
    gl.useProgram(vortProg.program);
    gl.uniform2f(vortProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(vortProg.uniforms.uVelocity!, velocity.read.attach(0));
    gl.uniform1i(vortProg.uniforms.uCurl!, curl.attach(1));
    gl.uniform1f(vortProg.uniforms.curl!, curlStrength);
    gl.uniform1f(vortProg.uniforms.dt!, dt);
    blit(velocity.write);
    velocity.swap();

    // 3. Divergence
    gl.useProgram(divProg.program);
    gl.uniform2f(divProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(divProg.uniforms.uVelocity!, velocity.read.attach(0));
    blit(divergence);

    // 4. Pressure decay + 16 Jacobi iterations
    gl.useProgram(clearProg.program);
    gl.uniform1i(clearProg.uniforms.uTexture!, pressure.read.attach(0));
    gl.uniform1f(clearProg.uniforms.value!, pressureDecay);
    blit(pressure.write);
    pressure.swap();

    gl.useProgram(pressProg.program);
    gl.uniform2f(pressProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(pressProg.uniforms.uDivergence!, divergence.attach(0));
    for (let i = 0; i < 16; i++) {
      gl.uniform1i(pressProg.uniforms.uPressure!, pressure.read.attach(1));
      blit(pressure.write);
      pressure.swap();
    }

    // 5. Gradient subtract
    gl.useProgram(gradProg.program);
    gl.uniform2f(gradProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(gradProg.uniforms.uPressure!, pressure.read.attach(0));
    gl.uniform1i(gradProg.uniforms.uVelocity!, velocity.read.attach(1));
    blit(velocity.write);
    velocity.swap();

    // 6. Advect velocity
    gl.useProgram(advectProg.program);
    gl.uniform2f(advectProg.uniforms.texelSize!, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(advectProg.uniforms.uVelocity!, velocity.read.attach(0));
    gl.uniform1i(advectProg.uniforms.uSource!, velocity.read.attach(0));
    gl.uniform1f(advectProg.uniforms.dt!, dt);
    gl.uniform1f(advectProg.uniforms.dissipation!, velDissipation);
    blit(velocity.write);
    velocity.swap();

    // 7. Advect dye
    gl.uniform2f(advectProg.uniforms.texelSize!, dye.texelSizeX, dye.texelSizeY);
    gl.uniform1i(advectProg.uniforms.uVelocity!, velocity.read.attach(0));
    gl.uniform1i(advectProg.uniforms.uSource!, dye.read.attach(1));
    gl.uniform1f(advectProg.uniforms.dissipation!, dyeDissipation);
    blit(dye.write);
    dye.swap();
  };

  const render = () => {
    gl.useProgram(dispProg.program);
    gl.uniform2f(dispProg.uniforms.texelSize!, dye.texelSizeX, dye.texelSizeY);
    gl.uniform1i(dispProg.uniforms.uTexture!, dye.read.attach(0));
    gl.uniform1f(dispProg.uniforms.uDark!, currentDark ? 1.0 : 0.0);
    gl.uniform1f(dispProg.uniforms.uInkMode!, currentPalette === "ink" ? 1.0 : 0.0);
    gl.uniform1f(dispProg.uniforms.uIntensity!, getScale());
    blit(null);
  };

  const tick = (now: number) => {
    if (destroyed) return;
    rafId = requestAnimationFrame(tick);
    const dt = Math.min((now - lastFrame) * 0.001, 0.0166);
    lastFrame = now;
    step(dt);
    render();
  };

  rafId = requestAnimationFrame(tick);

  return {
    backend: "webgl2",
    resize,
    updateOptions: (patch) => {
      if (patch.palette) currentPalette = patch.palette;
      if (patch.intensity) currentIntensity = patch.intensity;
      if (typeof patch.isDark === "boolean") currentDark = patch.isDark;
    },
    triggerAction: (x = 0.5, y = 0.5) => {
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        splat(x, 1 - y, Math.cos(ang) * 260, Math.sin(ang) * 260, 0.85, 1.5);
      }
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      for (const tex of createdTextures) gl.deleteTexture(tex);
      for (const fbo of createdFbos) gl.deleteFramebuffer(fbo);
      for (const p of [splatProg, advectProg, divProg, curlProg, vortProg, pressProg, gradProg, clearProg, dispProg]) {
        gl.deleteProgram(p.program);
      }
      gl.deleteVertexArray(vao);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

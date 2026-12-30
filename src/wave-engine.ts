import type { MountedEffectHandle, OverlayIntensity } from "./types";

/**
 * Real 2D Wave Equation Height-Field PDE Solver (Ping-Pong RGBA16F FBOs):
 *   R = current height h(t), G = previous height h(t-1)
 *   h(t+1) = (2*h(t) - h(t-1) + c^2 * laplacian(h(t))) * damping
 * Derives analytical surface normals from height gradients for crisp specular
 * glints, subtle chromatic caustics, and true multi-source wave interference.
 */

const VERT = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const DROP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHeight;
uniform vec2 uCenter;
uniform float uRadius;
uniform float uStrength;
uniform float uAspect;
void main() {
  vec4 info = texture(uHeight, vUv);
  vec2 d = vUv - uCenter;
  d.x *= uAspect;
  float drop = max(0.0, 1.0 - length(d) / max(uRadius, 1e-4));
  drop = 0.5 - cos(drop * 3.14159265) * 0.5;
  info.r += drop * uStrength;
  outColor = info;
}
`;

const UPDATE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHeight;
uniform vec2 uTexel;
uniform float uDamping;
void main() {
  vec4 cur = texture(uHeight, vUv);
  float h = cur.r;
  float prev = cur.g;

  // 9-point isotropic Laplacian for clean circular wave fronts
  float hL = texture(uHeight, vUv - vec2(uTexel.x, 0.0)).r;
  float hR = texture(uHeight, vUv + vec2(uTexel.x, 0.0)).r;
  float hT = texture(uHeight, vUv + vec2(0.0, uTexel.y)).r;
  float hB = texture(uHeight, vUv - vec2(0.0, uTexel.y)).r;
  float hTL = texture(uHeight, vUv + vec2(-uTexel.x, uTexel.y)).r;
  float hTR = texture(uHeight, vUv + vec2(uTexel.x, uTexel.y)).r;
  float hBL = texture(uHeight, vUv + vec2(-uTexel.x, -uTexel.y)).r;
  float hBR = texture(uHeight, vUv + vec2(uTexel.x, -uTexel.y)).r;

  float avg = (hL + hR + hT + hB) * 0.2 + (hTL + hTR + hBL + hBR) * 0.05;
  float next = (avg * 2.0 - prev) * uDamping;

  // Soft absorbing boundary so waves fade gracefully near screen edges
  vec2 edge = min(vUv, 1.0 - vUv);
  float border = smoothstep(0.0, 0.03, min(edge.x, edge.y));
  next *= mix(0.88, 1.0, border);

  outColor = vec4(clamp(next, -2.0, 2.0), h, 0.0, 1.0);
}
`;

const DISPLAY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHeight;
uniform vec2 uTexel;
uniform float uDark;
uniform float uIntensity;
void main() {
  float hL = texture(uHeight, vUv - vec2(uTexel.x, 0.0)).r;
  float hR = texture(uHeight, vUv + vec2(uTexel.x, 0.0)).r;
  float hT = texture(uHeight, vUv + vec2(0.0, uTexel.y)).r;
  float hB = texture(uHeight, vUv - vec2(0.0, uTexel.y)).r;

  vec2 grad = vec2(hL - hR, hB - hT);
  float slope = length(grad);
  if (slope < 0.0025) {
    outColor = vec4(0.0);
    return;
  }

  vec3 n = normalize(vec3(grad.x * 5.2, grad.y * 5.2, 0.55));
  vec3 lightDir = normalize(vec3(-0.42, 0.62, 0.66));
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, halfVec), 0.0), 28.0);
  float rim = pow(1.0 - max(n.z, 0.0), 1.8);

  // Subtle glass-like chromatic dispersion along wave crests
  vec3 prism = vec3(
    max(grad.x, 0.0) * 1.4,
    slope * 0.85,
    max(-grad.x, 0.0) * 1.6
  );

  vec3 baseLight = vec3(0.16, 0.24, 0.34);
  vec3 baseDark = vec3(0.76, 0.87, 0.98);
  vec3 col = mix(baseLight, baseDark, uDark) * (0.55 + rim * 0.9) + prism * 0.38 + vec3(1.0) * spec * 1.1;
  float alpha = clamp((slope * 2.1 + spec * 0.85) * uIntensity, 0.0, 0.82);
  outColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}
`;

function compile(gl: WebGL2RenderingContext, frag: string): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  gl.shaderSource(vs, VERT);
  gl.compileShader(vs);
  gl.shaderSource(fs, frag);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export function mountWaveEngine(
  canvas: HTMLCanvasElement,
  options: { intensity: OverlayIntensity; isDark: boolean },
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
  const hasLinear = Boolean(gl.getExtension("OES_texture_half_float_linear") || gl.getExtension("OES_texture_float_linear"));
  if (!hasFloat) return null;

  const dropProg = compile(gl, DROP_FRAG);
  const updateProg = compile(gl, UPDATE_FRAG);
  const dispProg = compile(gl, DISPLAY_FRAG);
  if (!dropProg || !updateProg || !dispProg) return null;

  const vao = gl.createVertexArray();
  const aspectInit = (canvas.clientWidth || window.innerWidth || 1280) / Math.max(1, canvas.clientHeight || window.innerHeight || 720);
  const simH = 240;
  const simW = Math.max(160, Math.round(simH * aspectInit));
  const filter = hasLinear ? gl.LINEAR : gl.NEAREST;

  const makeTarget = () => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, simW, simH, 0, gl.RG, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, simW, simH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fbo };
  };

  let read = makeTarget();
  let write = makeTarget();
  const swap = () => {
    const tmp = read;
    read = write;
    write = tmp;
  };

  let currentIntensity: OverlayIntensity = options.intensity;
  let currentDark: boolean = options.isDark;
  const getScale = () =>
    currentIntensity === "subtle" ? 0.65 : currentIntensity === "vivid" ? 1.35 : 1.0;
  let destroyed = false;
  let rafId = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round((canvas.clientWidth || window.innerWidth || 1280) * dpr));
    const h = Math.max(1, Math.round((canvas.clientHeight || window.innerHeight || 720) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const addDrop = (nx: number, ny: number, radius: number, strength: number) => {
    if (destroyed) return;
    gl.useProgram(dropProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(gl.getUniformLocation(dropProg, "uHeight"), 0);
    gl.uniform2f(gl.getUniformLocation(dropProg, "uCenter"), nx, ny);
    gl.uniform1f(gl.getUniformLocation(dropProg, "uRadius"), radius);
    gl.uniform1f(gl.getUniformLocation(dropProg, "uStrength"), strength * getScale());
    gl.uniform1f(gl.getUniformLocation(dropProg, "uAspect"), canvas.width / Math.max(1, canvas.height));
    gl.viewport(0, 0, simW, simH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    swap();
  };

  let lastMove = 0;
  const onMove = (ev: PointerEvent) => {
    const now = performance.now();
    if (now - lastMove < 22) return;
    lastMove = now;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    addDrop(ev.clientX / w, 1 - ev.clientY / h, 0.024, 0.16);
  };

  const onDown = (ev: PointerEvent) => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    addDrop(ev.clientX / w, 1 - ev.clientY / h, 0.038, 0.65);
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onDown, { passive: true });
  resize();
  addDrop(0.5, 0.5, 0.04, 0.55);

  const tick = () => {
    if (destroyed) return;
    rafId = requestAnimationFrame(tick);

    // PDE update pass
    gl.useProgram(updateProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(gl.getUniformLocation(updateProg, "uHeight"), 0);
    gl.uniform2f(gl.getUniformLocation(updateProg, "uTexel"), 1 / simW, 1 / simH);
    gl.uniform1f(gl.getUniformLocation(updateProg, "uDamping"), 0.986);
    gl.viewport(0, 0, simW, simH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    swap();

    // Optical display pass
    gl.useProgram(dispProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(gl.getUniformLocation(dispProg, "uHeight"), 0);
    gl.uniform2f(gl.getUniformLocation(dispProg, "uTexel"), 1 / simW, 1 / simH);
    gl.uniform1f(gl.getUniformLocation(dispProg, "uDark"), currentDark ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(dispProg, "uIntensity"), getScale());
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  };

  rafId = requestAnimationFrame(tick);

  return {
    backend: "webgl2",
    resize,
    updateOptions: (patch) => {
      if (patch.intensity) currentIntensity = patch.intensity;
      if (typeof patch.isDark === "boolean") currentDark = patch.isDark;
    },
    triggerAction: (x = 0.5, y = 0.5) => addDrop(x, 1 - y, 0.042, 0.72),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      gl.deleteTexture(read.tex);
      gl.deleteTexture(write.tex);
      gl.deleteFramebuffer(read.fbo);
      gl.deleteFramebuffer(write.fbo);
      gl.deleteProgram(dropProg);
      gl.deleteProgram(updateProg);
      gl.deleteProgram(dispProg);
      gl.deleteVertexArray(vao);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

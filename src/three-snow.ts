/**
 * Cinematic Soft Bokeh Snow Engine for EdgeEver Liquid Glass.
 *
 * Driven directly by native WebGL2 executing the exact 3-layer 3D depth-stratified
 * photographic bokeh shaders (zero legacy Three.js WebGLRenderer dependency so the
 * bundle carries only one single Three.js WebGPU runtime):
 * - 3 depth-stratified 3D layers (distant fine snow dust, mid-field soft flakes,
 *   and sparse near-camera cinematic lens bokeh orbs).
 * - Smooth GPU-driven falling, seamless 3D volume wrapping, gentle dual-frequency
 *   wind drift, and subtle organic shimmer.
 * - Adaptive light/dark & wallpaper luminance palette.
 * - Damped 3D camera mouse parallax, reduced-motion respect, background-tab pause,
 *   WebGL context-loss recovery, and full GPU resource disposal.
 */

import { clamp } from "./optics";

export interface SnowLayerSpec {
  readonly id: "far" | "mid" | "near";
  readonly count: number;
  readonly zMin: number;
  readonly zMax: number;
  readonly sizeMin: number;
  readonly sizeMax: number;
  readonly speedMin: number;
  readonly speedMax: number;
  readonly opacityMin: number;
  readonly opacityMax: number;
  readonly softness: number;
  readonly bokehRing: number;
  readonly driftAmp: number;
}

export const CINEMATIC_SNOW_LAYERS: readonly SnowLayerSpec[] = [
  {
    id: "far",
    count: 520,
    zMin: -960,
    zMax: -420,
    sizeMin: 6.5,
    sizeMax: 12.5,
    speedMin: 14,
    speedMax: 26,
    opacityMin: 0.22,
    opacityMax: 0.52,
    softness: 0.52,
    bokehRing: 0.0,
    driftAmp: 18,
  },
  {
    id: "mid",
    count: 260,
    zMin: -440,
    zMax: -110,
    sizeMin: 11.0,
    sizeMax: 23.0,
    speedMin: 24,
    speedMax: 42,
    opacityMin: 0.36,
    opacityMax: 0.74,
    softness: 0.62,
    bokehRing: 0.14,
    driftAmp: 28,
  },
  {
    id: "near",
    count: 32,
    zMin: -120,
    zMax: 65,
    sizeMin: 30.0,
    sizeMax: 60.0,
    speedMin: 34,
    speedMax: 54,
    opacityMin: 0.10,
    opacityMax: 0.23,
    softness: 0.86,
    bokehRing: 0.36,
    driftAmp: 36,
  },
] as const;

export interface SnowPalette {
  readonly isBrightBackdrop: boolean;
  readonly coreHex: number;
  readonly edgeHex: number;
  readonly opacityScale: number;
}

export const THREE_SNOW_VERTEX_SHADER = `
precision highp float;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uPixelRatio;
uniform float uVolumeW;
uniform float uVolumeH;
uniform float uDriftAmp;
uniform float uOpacityScale;

attribute vec3 position;
attribute float aSize;
attribute float aSpeed;
attribute float aPhase;
attribute float aOpacity;

varying float vAlpha;
varying float vPhase;

void main() {
  vec3 pos = position;

  // Seamless vertical wrap across the 3D frustum volume
  float halfH = uVolumeH * 0.5;
  float wrappedY = mod(pos.y - uTime * aSpeed + halfH, uVolumeH) - halfH;

  // Gentle dual-frequency breeze sway (no harsh blizzard streaks)
  float swayX = sin(uTime * (0.34 + aSpeed * 0.005) + aPhase) * uDriftAmp
              + cos(uTime * 0.17 + aPhase * 1.7) * (uDriftAmp * 0.42);
  float halfW = uVolumeW * 0.5;
  float wrappedX = mod(pos.x + swayX + uTime * (aSpeed * 0.08) + halfW, uVolumeW) - halfW;

  pos.x = wrappedX;
  pos.y = wrappedY;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(40.0, -mvPosition.z);

  // Perspective size attenuation calibrated for crisp mid-field & soft near-lens bokeh
  float pointSize = aSize * (330.0 / dist) * uPixelRatio;
  gl_PointSize = clamp(pointSize, 1.5, 118.0 * uPixelRatio);

  // Smoothly fade snow near top/bottom volume edges & camera near-clip to prevent popping
  float edgeFadeY = smoothstep(halfH, halfH * 0.78, abs(wrappedY));
  float nearFade = smoothstep(32.0, 95.0, dist);
  float twinkle = 0.88 + 0.12 * sin(uTime * 1.25 + aPhase * 2.3);

  vAlpha = aOpacity * uOpacityScale * edgeFadeY * nearFade * twinkle;
  vPhase = aPhase;

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const THREE_SNOW_FRAGMENT_SHADER = `
precision mediump float;

uniform vec3 uCoreColor;
uniform vec3 uEdgeColor;
uniform float uSoftness;
uniform float uBokehRing;
uniform float uIsBrightBackdrop;

varying float vAlpha;
varying float vPhase;

void main() {
  vec2 centered = gl_PointCoord - vec2(0.5);
  float r = length(centered);
  if (r > 0.5) discard;

  // Soft photographic bokeh profile: velvety core + subtle lens aperture edge ring
  float innerStart = mix(0.18, 0.06, uSoftness);
  float disc = smoothstep(0.5, innerStart, r);
  float halo = exp(-r * r * mix(12.5, 6.2, uSoftness));
  float ring = smoothstep(0.20, 0.36, r) * smoothstep(0.50, 0.37, r) * uBokehRing;

  float shape = clamp(mix(disc, halo, 0.48) + ring, 0.0, 1.0);
  float finalAlpha = shape * vAlpha;
  if (finalAlpha < 0.002) discard;

  // Blend core-to-edge tint (pure white luminous core on dark; glacial-blue crisp aura on light)
  float colorMix = smoothstep(0.08, 0.46, r);
  vec3 rgb = mix(uCoreColor, uEdgeColor, colorMix);

  if (uIsBrightBackdrop > 0.5) {
    // Premultiplied normal blending on light backgrounds for clean anti-aliased edges
    gl_FragColor = vec4(rgb * finalAlpha, finalAlpha);
  } else {
    // Soft luminous glow for additive blending on dark themes & dim wallpapers
    gl_FragColor = vec4(rgb, finalAlpha);
  }
}
`;

export function computeRgbaAverageLuma(data: Uint8ClampedArray | number[]): number {
  const pixelCount = Math.floor(data.length / 4);
  if (pixelCount <= 0) return 0.5;
  let sum = 0;
  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }
  return clamp(sum / pixelCount, 0, 1);
}

export function resolveSnowPalette(
  imageLuma: number | null,
  isDarkTheme: boolean,
  layerId: SnowLayerSpec["id"],
): SnowPalette {
  const effectiveLuma = imageLuma !== null ? imageLuma : isDarkTheme ? 0.12 : 0.92;
  const isBrightBackdrop = effectiveLuma >= 0.56;

  if (isBrightBackdrop) {
    if (layerId === "near") {
      return {
        isBrightBackdrop: true,
        coreHex: 0xdfeefb,
        edgeHex: 0x8eb1d1,
        opacityScale: 0.92,
      };
    }
    return {
      isBrightBackdrop: true,
      coreHex: 0xeef6fe,
      edgeHex: layerId === "mid" ? 0x7da2c6 : 0x95b3cf,
      opacityScale: 1.05,
    };
  }

  return {
    isBrightBackdrop: false,
    coreHex: 0xffffff,
    edgeHex: layerId === "far" ? 0xd8eaff : 0xeef6ff,
    opacityScale: 1.0,
  };
}

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SnowLayerBuffers {
  positions: Float32Array;
  sizes: Float32Array;
  speeds: Float32Array;
  phases: Float32Array;
  opacities: Float32Array;
}

const VOLUME_W = 1480;
const VOLUME_H = 920;

export function buildSnowLayerBuffers(spec: SnowLayerSpec, seed: number): SnowLayerBuffers {
  const rng = createSeededRng(seed);
  const count = spec.count;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const opacities = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rng() - 0.5) * VOLUME_W;
    positions[i * 3 + 1] = (rng() - 0.5) * VOLUME_H;
    positions[i * 3 + 2] = spec.zMin + rng() * (spec.zMax - spec.zMin);

    const sizeT = Math.pow(rng(), 1.35);
    sizes[i] = spec.sizeMin + sizeT * (spec.sizeMax - spec.sizeMin);
    speeds[i] = spec.speedMin + rng() * (spec.speedMax - spec.speedMin);
    phases[i] = rng() * Math.PI * 2;
    opacities[i] = spec.opacityMin + rng() * (spec.opacityMax - spec.opacityMin);
  }

  return { positions, sizes, speeds, phases, opacities };
}

function makePerspectiveMat4(fovDeg: number, aspect: number, near: number, far: number, out: Float32Array): void {
  const f = 1.0 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

function makeLookAtMat4(
  ex: number,
  ey: number,
  ez: number,
  tx: number,
  ty: number,
  tz: number,
  out: Float32Array,
): void {
  let zx = ex - tx;
  let zy = ey - ty;
  let zz = ez - tz;
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl;
  zy /= zl;
  zz /= zl;

  // up = (0, 1, 0) -> x = cross(up, z) = (zz, 0, -zx)
  let xx = zz;
  let xy = 0;
  let xz = -zx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl;
  xy /= xl;
  xz /= xl;

  // y = cross(z, x)
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
}

function hexToRgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

interface ManagedGlSnowLayer {
  spec: SnowLayerSpec;
  count: number;
  buffers: WebGLBuffer[];
  posBuf: WebGLBuffer;
  sizeBuf: WebGLBuffer;
  speedBuf: WebGLBuffer;
  phaseBuf: WebGLBuffer;
  opacityBuf: WebGLBuffer;
  palette: SnowPalette;
}

export class ThreeBokehSnowEffect {
  private readonly doc: Document;
  private enabled: boolean;
  private reducedMotion: boolean;

  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private layers: ManagedGlSnowLayer[] = [];
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private attribs: Record<string, number> = {};
  private projMat = new Float32Array(16);
  private viewMat = new Float32Array(16);
  private dpr = 1;

  private rafId: number | null = null;
  private lastTs = 0;
  private elapsedSec = 0;
  private contextLost = false;

  private targetParallaxX = 0;
  private targetParallaxY = 0;
  private parallaxX = 0;
  private parallaxY = 0;

  private bgSrc: string | null = null;
  private bgDim = 0;
  private rawImageLuma: number | null = null;
  private bgLoadSeq = 0;

  private boundResize: (() => void) | null = null;
  private boundPointerMove: ((e: PointerEvent) => void) | null = null;
  private boundContextLost: ((e: Event) => void) | null = null;
  private boundContextRestored: (() => void) | null = null;

  constructor(doc: Document, enabled: boolean, reducedMotion: boolean) {
    this.doc = doc;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
  }

  start(): boolean {
    if (!this.enabled) return false;
    if (this.canvas?.isConnected && this.gl && this.program && !this.contextLost) {
      this.syncThemePalette();
      this.ensureLoop();
      return true;
    }

    this.disposeGl();

    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-three-snow";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1;display:block;";

    const gl = (canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
    }) ??
      canvas.getContext("webgl", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        powerPreference: "high-performance",
      })) as WebGLRenderingContext | null;
    if (!gl) return false;

    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) return false;
    gl.shaderSource(vs, THREE_SNOW_VERTEX_SHADER);
    gl.compileShader(vs);
    gl.shaderSource(fs, THREE_SNOW_FRAGMENT_SHADER);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return false;
    }
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return false;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return false;
    }

    const uniformNames = [
      "modelViewMatrix",
      "projectionMatrix",
      "uTime",
      "uPixelRatio",
      "uVolumeW",
      "uVolumeH",
      "uDriftAmp",
      "uOpacityScale",
      "uCoreColor",
      "uEdgeColor",
      "uSoftness",
      "uBokehRing",
      "uIsBrightBackdrop",
    ];
    this.uniforms = {};
    for (const name of uniformNames) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }

    this.attribs = {
      position: gl.getAttribLocation(program, "position"),
      aSize: gl.getAttribLocation(program, "aSize"),
      aSpeed: gl.getAttribLocation(program, "aSpeed"),
      aPhase: gl.getAttribLocation(program, "aPhase"),
      aOpacity: gl.getAttribLocation(program, "aOpacity"),
    };

    const makeBuf = (data: Float32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    };

    const layers: ManagedGlSnowLayer[] = [];
    const seeds = [104729, 224737, 350377];
    for (let i = 0; i < CINEMATIC_SNOW_LAYERS.length; i++) {
      const spec = CINEMATIC_SNOW_LAYERS[i]!;
      const data = buildSnowLayerBuffers(spec, seeds[i] ?? 1337 + i);
      const posBuf = makeBuf(data.positions);
      const sizeBuf = makeBuf(data.sizes);
      const speedBuf = makeBuf(data.speeds);
      const phaseBuf = makeBuf(data.phases);
      const opacityBuf = makeBuf(data.opacities);
      layers.push({
        spec,
        count: spec.count,
        buffers: [posBuf, sizeBuf, speedBuf, phaseBuf, opacityBuf],
        posBuf,
        sizeBuf,
        speedBuf,
        phaseBuf,
        opacityBuf,
        palette: resolveSnowPalette(null, true, spec.id),
      });
    }

    const bgRoot = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (bgRoot && bgRoot.parentNode) {
      bgRoot.parentNode.insertBefore(canvas, bgRoot.nextSibling);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }

    this.canvas = canvas;
    this.gl = gl;
    this.program = program;
    this.layers = layers;
    this.contextLost = false;

    this.handleResize();
    this.syncThemePalette();
    this.attachEvents();
    this.renderFrame(0);
    this.ensureLoop();
    return true;
  }

  update(enabled: boolean, reducedMotion: boolean): void {
    const prevEnabled = this.enabled;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;

    if (!this.enabled) {
      this.dispose();
      return;
    }

    if (!prevEnabled || !this.canvas?.isConnected || !this.gl) {
      this.start();
      return;
    }

    this.syncThemePalette();
    if (this.reducedMotion) {
      this.stopLoop();
      this.parallaxX = 0;
      this.parallaxY = 0;
      this.renderFrame(0);
    } else {
      this.ensureLoop();
    }
  }

  setBackgroundImage(src: string | null, dim: number): void {
    const srcChanged = this.bgSrc !== src;
    this.bgSrc = src;
    this.bgDim = clamp(Math.round(dim), 0, 65);

    if (!src) {
      this.bgLoadSeq++;
      this.rawImageLuma = null;
      this.syncThemePalette();
      if (this.enabled && this.reducedMotion) this.renderFrame(0);
      return;
    }

    if (!srcChanged) {
      this.syncThemePalette();
      if (this.enabled && this.reducedMotion) this.renderFrame(0);
      return;
    }

    if (typeof Image === "undefined") return;
    const seq = ++this.bgLoadSeq;
    const img = new Image();
    if (!src.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (seq !== this.bgLoadSeq) return;
      this.rawImageLuma = this.sampleImageLuma(img);
      this.syncThemePalette();
      if (this.enabled && this.reducedMotion) this.renderFrame(0);
    };
    img.onerror = () => {
      if (seq !== this.bgLoadSeq) return;
      this.rawImageLuma = null;
      this.syncThemePalette();
    };
    img.src = src;
  }

  resume(): void {
    if (!this.enabled) return;
    if (!this.canvas?.isConnected || !this.gl || this.contextLost) {
      this.start();
      return;
    }
    this.lastTs = 0;
    this.syncThemePalette();
    if (!this.reducedMotion) {
      this.ensureLoop();
    } else {
      this.renderFrame(0);
    }
  }

  private sampleImageLuma(img: HTMLImageElement): number | null {
    try {
      const sample = this.doc.createElement("canvas");
      sample.width = 24;
      sample.height = 24;
      const ctx = sample.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 24, 24);
      const imgData = ctx.getImageData(0, 0, 24, 24);
      return computeRgbaAverageLuma(imgData.data);
    } catch {
      return null;
    }
  }

  private resolveCurrentThemeDark(): boolean {
    const html = this.doc.documentElement;
    const appearance = html.getAttribute("data-ee-lg-appearance");
    if (appearance === "dark") return true;
    if (appearance === "light") return false;
    return html.classList.contains("dark");
  }

  private syncThemePalette(): void {
    if (this.layers.length === 0) return;
    const isDarkTheme = this.resolveCurrentThemeDark();
    const effectiveImgLuma =
      this.rawImageLuma !== null ? this.rawImageLuma * (1 - this.bgDim / 100) : null;

    for (const layer of this.layers) {
      layer.palette = resolveSnowPalette(effectiveImgLuma, isDarkTheme, layer.spec.id);
    }
  }

  private computeViewport(): { cssW: number; cssH: number; dpr: number } {
    const win = typeof window !== "undefined" ? window : null;
    const cssW = Math.max(320, Math.round(win?.innerWidth || 1280));
    const cssH = Math.max(240, Math.round(win?.innerHeight || 720));
    const dpr = clamp(win?.devicePixelRatio || 1, 1, 2);
    return { cssW, cssH, dpr };
  }

  private handleResize(): void {
    if (!this.canvas || !this.gl) return;
    const { cssW, cssH, dpr } = this.computeViewport();
    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    makePerspectiveMat4(50, cssW / Math.max(1, cssH), 1, 1600, this.projMat);
    if (this.reducedMotion) this.renderFrame(0);
  }

  private bindAttr(loc: number, buf: WebGLBuffer, size: number): void {
    if (loc < 0 || !this.gl) return;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buf);
    this.gl.enableVertexAttribArray(loc);
    this.gl.vertexAttribPointer(loc, size, this.gl.FLOAT, false, 0, 0);
  }

  private renderFrame(dtSec: number): void {
    if (!this.gl || !this.program || this.contextLost) return;
    const gl = this.gl;

    this.elapsedSec += dtSec;

    if (this.reducedMotion) {
      this.parallaxX = 0;
      this.parallaxY = 0;
    } else {
      const smooth = clamp(dtSec * 3.8, 0.03, 0.18);
      this.parallaxX += (this.targetParallaxX - this.parallaxX) * smooth;
      this.parallaxY += (this.targetParallaxY - this.parallaxY) * smooth;
    }

    makeLookAtMat4(this.parallaxX * 42, -this.parallaxY * 26, 220, 0, 0, -260, this.viewMat);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.useProgram(this.program);

    gl.uniformMatrix4fv(this.uniforms.projectionMatrix!, false, this.projMat);
    gl.uniformMatrix4fv(this.uniforms.modelViewMatrix!, false, this.viewMat);
    gl.uniform1f(this.uniforms.uTime!, this.elapsedSec);
    gl.uniform1f(this.uniforms.uPixelRatio!, this.dpr);
    gl.uniform1f(this.uniforms.uVolumeW!, VOLUME_W);
    gl.uniform1f(this.uniforms.uVolumeH!, VOLUME_H);

    for (const layer of this.layers) {
      const p = layer.palette;
      const core = hexToRgb(p.coreHex);
      const edge = hexToRgb(p.edgeHex);

      if (p.isBrightBackdrop) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      }

      gl.uniform1f(this.uniforms.uDriftAmp!, layer.spec.driftAmp);
      gl.uniform1f(this.uniforms.uOpacityScale!, p.opacityScale);
      gl.uniform3f(this.uniforms.uCoreColor!, core[0], core[1], core[2]);
      gl.uniform3f(this.uniforms.uEdgeColor!, edge[0], edge[1], edge[2]);
      gl.uniform1f(this.uniforms.uSoftness!, layer.spec.softness);
      gl.uniform1f(this.uniforms.uBokehRing!, layer.spec.bokehRing);
      gl.uniform1f(this.uniforms.uIsBrightBackdrop!, p.isBrightBackdrop ? 1.0 : 0.0);

      this.bindAttr(this.attribs.position!, layer.posBuf, 3);
      this.bindAttr(this.attribs.aSize!, layer.sizeBuf, 1);
      this.bindAttr(this.attribs.aSpeed!, layer.speedBuf, 1);
      this.bindAttr(this.attribs.aPhase!, layer.phaseBuf, 1);
      this.bindAttr(this.attribs.aOpacity!, layer.opacityBuf, 1);

      gl.drawArrays(gl.POINTS, 0, layer.count);
    }
  }

  private ensureLoop(): void {
    if (this.rafId !== null || this.reducedMotion || !this.enabled) return;
    if (typeof requestAnimationFrame !== "function") return;
    this.lastTs = 0;
    const tick = (ts: number) => {
      this.rafId = null;
      if (!this.enabled || this.reducedMotion || this.contextLost) return;
      if (this.doc.visibilityState === "hidden") {
        this.lastTs = 0;
        return;
      }
      const dtSec = this.lastTs > 0 ? clamp((ts - this.lastTs) / 1000, 0.004, 0.05) : 0.016;
      this.lastTs = ts;
      this.renderFrame(dtSec);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private attachEvents(): void {
    if (typeof window !== "undefined") {
      this.boundResize = () => this.handleResize();
      window.addEventListener("resize", this.boundResize, { passive: true });
    }
    this.boundPointerMove = (e: PointerEvent) => {
      if (this.reducedMotion || typeof window === "undefined") return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.targetParallaxX = clamp((e.clientX / w) * 2 - 1, -1, 1);
      this.targetParallaxY = clamp((e.clientY / h) * 2 - 1, -1, 1);
    };
    this.doc.addEventListener("pointermove", this.boundPointerMove, { passive: true });

    if (this.canvas) {
      this.boundContextLost = (e: Event) => {
        e.preventDefault();
        this.contextLost = true;
        this.stopLoop();
      };
      this.boundContextRestored = () => {
        this.contextLost = false;
        if (this.enabled) this.start();
      };
      this.canvas.addEventListener("webglcontextlost", this.boundContextLost);
      this.canvas.addEventListener("webglcontextrestored", this.boundContextRestored);
    }
  }

  private detachEvents(): void {
    if (typeof window !== "undefined" && this.boundResize) {
      window.removeEventListener("resize", this.boundResize);
      this.boundResize = null;
    }
    if (this.boundPointerMove) {
      this.doc.removeEventListener("pointermove", this.boundPointerMove);
      this.boundPointerMove = null;
    }
    if (this.canvas) {
      if (this.boundContextLost) {
        this.canvas.removeEventListener("webglcontextlost", this.boundContextLost);
      }
      if (this.boundContextRestored) {
        this.canvas.removeEventListener("webglcontextrestored", this.boundContextRestored);
      }
    }
    this.boundContextLost = null;
    this.boundContextRestored = null;
  }

  private disposeGl(): void {
    this.stopLoop();
    this.detachEvents();

    if (this.gl) {
      for (const layer of this.layers) {
        for (const buf of layer.buffers) this.gl.deleteBuffer(buf);
      }
      if (this.program) this.gl.deleteProgram(this.program);
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
      this.gl = null;
    }
    this.program = null;
    this.layers = [];
    this.canvas?.remove();
    this.canvas = null;
  }

  dispose(): void {
    this.bgLoadSeq++;
    this.disposeGl();
  }
}

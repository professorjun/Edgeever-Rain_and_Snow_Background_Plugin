/**
 * Transparent Native WebGL Weather Overlay Engine (Zero Fake Procedural Backdrop):
 * - "snow": Single-draw-call 3D depth-of-field snowfall over transparent canvas,
 *           compositing cleanly over plain workspace surface OR user-imported image.
 * - "rain": When the user imports an image (local upload or CORS-enabled URL),
 *           refracts that real image inverted through convex raindrops with condensation
 *           wiping. When no image is loaded, draws pure transparent refractive water beads
 *           with specular highlights & soft shadows—never fake buildings or neon gradients.
 * - "dry":  Clears canvas transparently and pauses animation loop (0 GPU work).
 */

import type { BackgroundFit, RainIntensity, WeatherMode, WindowFog } from "./types";

export const VERTEX_SHADER_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SRC = `
precision highp float;

varying vec2 vUv;

uniform sampler2D uTexSharp;
uniform sampler2D uTexFoggy;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRainAmount;
uniform float uFogAmount;
uniform float uDark;
uniform float uHasImage;
uniform float uDim;
uniform vec2 uPointer;

vec3 N13(float p) {
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
  return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
  return smoothstep(0.0, b, t) * smoothstep(1.0, b, t);
}

vec2 DropLayer(vec2 uv, float t) {
  vec2 UV = uv;
  uv.y += t * 0.72;

  vec2 a = vec2(6.0, 1.0);
  vec2 grid = a * 2.0;
  vec2 id = floor(uv * grid);

  float colShift = N(id.x);
  uv.y += colShift;

  id = floor(uv * grid);
  vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
  vec2 st = fract(uv * grid) - vec2(0.5, 0.0);

  float x = n.x - 0.5;
  float y = UV.y * 20.0;
  float wiggle = sin(y + sin(y));
  x += wiggle * (0.5 - abs(x)) * (n.z - 0.5);
  x *= 0.72;

  float ti = fract(t + n.z);
  y = (Saw(0.85, ti) - 0.5) * 0.9 + 0.5;
  vec2 p = vec2(x, y);

  float d = length((st - p) * a.yx);
  float mainDrop = smoothstep(0.42, 0.0, d);

  float r = sqrt(smoothstep(1.0, y, st.y));
  float cd = abs(st.x - x);
  float trail = smoothstep(0.23 * r, 0.15 * r * r, cd);
  float trailFront = smoothstep(-0.02, 0.02, st.y - y);
  trail *= trailFront * r * r;

  y = UV.y;
  float trail2 = smoothstep(0.2 * r, 0.0, cd);
  float droplets = max(0.0, (sin(y * (1.0 - y) * 120.0) - st.y)) * trail2 * trailFront * n.z;
  y = fract(y * 10.0) + (st.y - 0.5);
  float dd = length(st - vec2(x, y));
  droplets = smoothstep(0.32, 0.0, dd);

  float m = mainDrop + droplets * r * trailFront;
  return vec2(m, trail);
}

float StaticDrops(vec2 uv, float t) {
  uv *= 34.0;
  vec2 id = floor(uv);
  uv = fract(uv) - 0.5;
  vec3 n = N13(id.x * 107.45 + id.y * 3543.654);
  vec2 p = (n.xy - 0.5) * 0.72;
  float d = length(uv - p);
  float fade = Saw(0.025, fract(t + n.z));
  float c = smoothstep(0.32, 0.0, d) * fract(n.z * 10.0) * fade;
  return c;
}

vec2 RainField(vec2 uv, float t, float rainAmount) {
  float s = StaticDrops(uv, t * 0.18) * smoothstep(-0.2, 0.9, rainAmount);
  vec2 layer1 = DropLayer(uv * 1.12, t * 0.24) * smoothstep(0.15, 0.85, rainAmount);
  vec2 layer2 = DropLayer(uv * 1.78 + vec2(3.7, 1.9), t * 0.20) * smoothstep(0.35, 1.0, rainAmount);

  float c = s + layer1.x + layer2.x;
  c = smoothstep(0.28, 1.0, c);
  float trail = max(layer1.y, layer2.y);
  return vec2(c, trail);
}

void main() {
  if (uRainAmount <= 0.01) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 aspectUv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  vec2 texUv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 parallax = (uPointer - 0.5) * 0.010;
  vec2 baseUv = clamp(texUv + parallax, 0.004, 0.996);

  vec2 c = RainField(aspectUv, uTime, uRainAmount);
  vec2 eps = vec2(0.0014, 0.0);
  float cx = RainField(aspectUv + eps.xy, uTime, uRainAmount).x;
  float cy = RainField(aspectUv + eps.yx, uTime, uRainAmount).x;
  vec2 normal = vec2(cx - c.x, cy - c.x);
  float edgeMag = length(normal);

  vec3 N3 = normalize(vec3(normal * 7.5, 1.0));
  vec3 lightTop = normalize(vec3(-0.42, 0.72, 0.56));
  vec3 lightBottom = normalize(vec3(0.28, -0.78, 0.55));
  float dropMask = smoothstep(0.04, 0.28, c.x);
  float specTop = pow(max(dot(N3, lightTop), 0.0), 26.0) * dropMask;
  float causticBottom = pow(max(dot(N3, lightBottom), 0.0), 10.0) * dropMask;
  float rimEdge = smoothstep(0.06, 0.30, edgeMag) * dropMask;
  float undersideShade = smoothstep(0.02, 0.16, -normal.y) * dropMask;

  // Mode A: User imported an image -> refract that real image through convex droplets & wipe mist
  if (uHasImage > 0.5) {
    vec2 refractedUv = clamp(baseUv + normal * 0.28, 0.003, 0.997);
    vec2 disp = normal * 0.016 * smoothstep(0.03, 0.22, edgeMag);
    vec4 sharpCenter = texture2D(uTexSharp, refractedUv);
    vec3 refractedSharp = vec3(
      texture2D(uTexSharp, clamp(refractedUv + disp, 0.003, 0.997)).r,
      sharpCenter.g,
      texture2D(uTexSharp, clamp(refractedUv - disp, 0.003, 0.997)).b
    );
    vec4 fogSample = texture2D(uTexFoggy, baseUv);
    float imgAlpha = max(sharpCenter.a, fogSample.a);
    float clearMask = clamp(max(c.y * 0.92, smoothstep(0.03, 0.25, c.x)), 0.0, 1.0);
    vec3 col = mix(refractedSharp, fogSample.rgb, uFogAmount * (1.0 - clearMask));
    col *= (1.0 - uDim);
    col *= 1.0 - undersideShade * mix(0.14, 0.26, uDark);
    col += vec3(0.95, 0.97, 0.99) * specTop * mix(0.55, 0.78, uDark);
    col += vec3(0.92, 0.95, 0.98) * causticBottom * mix(0.16, 0.28, uDark);
    col += vec3(0.96, 0.98, 1.0) * rimEdge * mix(0.14, 0.22, uDark);
    // Preserve transparency in letterboxed areas (contain mode) so desktop transparency shines through
    float beadAlpha = clamp(specTop * 0.85 + causticBottom * 0.35 + rimEdge * 0.28 + undersideShade * 0.32, 0.0, 0.82);
    float outAlpha = max(imgAlpha, beadAlpha);
    vec3 outCol = clamp(col, 0.0, 1.0);
    gl_FragColor = vec4(outCol * outAlpha, outAlpha);
    return;
  }

  // Mode B: No custom image (or non-CORS image) -> transparent optical water beads over clean surface
  float trailSheen = smoothstep(0.18, 0.88, c.y) * (1.0 - dropMask) * 0.10;
  float highlight = specTop * mix(0.85, 0.95, uDark) + causticBottom * 0.35 + rimEdge * 0.28;
  float shade = undersideShade * mix(0.32, 0.45, uDark);
  float alpha = clamp(highlight + shade + trailSheen, 0.0, 0.82);
  vec3 tint = highlight >= shade
    ? vec3(0.97, 0.98, 1.0)
    : mix(vec3(0.28, 0.34, 0.40), vec3(0.02, 0.04, 0.06), uDark);
  gl_FragColor = vec4(tint * alpha, alpha);
}
`;

/* ---------------- Native WebGL 3D Depth-of-Field Snow Shaders ---------------- */

export const SNOW_VERTEX_SHADER_SRC = `
precision highp float;

attribute vec4 aSeed0; // x0, y0, depth (0.08=near .. 1.0=far), sizeBias
attribute vec4 aSeed1; // fallSpeed, driftFreq, phase, spinSpeed

uniform float uTime;
uniform float uDpr;
uniform float uWind;
uniform vec2 uResolution;
uniform vec2 uPointer;

varying float vBlur;
varying float vAlpha;
varying float vAngle;
varying float vDepth;
varying float vShapeSeed;

void main() {
  float depth = aSeed0.z;
  float invZ = 1.0 / (0.38 + depth * 1.65);

  float gust = sin(uTime * 0.28 + depth * 4.0) * 0.08;
  float sway = sin(uTime * aSeed1.y + aSeed1.z) * (0.045 + 0.04 * aSeed0.w) * invZ;
  float windX = (uWind + gust) * uTime * 0.14 * invZ;
  float fallY = aSeed1.x * uTime * 0.16 * invZ;

  float px = (uPointer.x - 0.5) * -0.18 * invZ;
  float py = (uPointer.y - 0.5) * 0.11 * invZ;

  float x = mod(aSeed0.x + windX + sway + px + 1.25, 2.5) - 1.25;
  float y = mod(aSeed0.y - fallY + py + 1.25, 2.5) - 1.25;

  float nearBlur = smoothstep(0.42, 0.08, depth);
  float farBlur = smoothstep(0.42, 1.0, depth);
  vBlur = clamp(nearBlur * 0.95 + farBlur * 0.35, 0.0, 1.0);
  vDepth = depth;
  vAngle = aSeed1.z + uTime * aSeed1.w;
  vShapeSeed = fract(aSeed0.x * 13.7 + aSeed1.z * 7.3);

  float frameScale = clamp(min(uResolution.x, uResolution.y) / 900.0, 0.75, 1.5);
  float basePx = (1.6 + aSeed0.w * 4.4) * invZ * frameScale;
  float bokehPx = nearBlur * (9.0 + aSeed0.w * 18.0) * frameScale;
  gl_PointSize = clamp((basePx + bokehPx) * uDpr, 1.4, 46.0);

  float baseAlpha = mix(0.86, 0.28, farBlur);
  vAlpha = baseAlpha * (1.0 - nearBlur * 0.56) * (0.65 + 0.35 * aSeed0.w);

  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

export const SNOW_FRAGMENT_SHADER_SRC = `
precision highp float;

uniform float uDark;
uniform float uHasImage;

varying float vBlur;
varying float vAlpha;
varying float vAngle;
varying float vDepth;
varying float vShapeSeed;

float hexPlate(vec2 p) {
  vec2 q = abs(p);
  return max(q.x * 0.866025 + q.y * 0.5, q.y);
}

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float c1 = cos(vAngle);
  float s1 = sin(vAngle);
  vec2 p1 = mat2(c1, -s1, s1, c1) * p;

  float a2 = vAngle * 0.65 + 0.52 + vShapeSeed * 0.8;
  float c2 = cos(a2);
  float s2 = sin(a2);
  vec2 p2 = mat2(c2, -s2, s2, c2) * (p * vec2(1.08, 0.92));

  float facet = min(hexPlate(p1), hexPlate(p2) * 1.06);
  float shapeDist = mix(facet, r, clamp(vBlur * 0.85, 0.0, 1.0));

  float edgeSoft = mix(0.24, 0.72, vBlur);
  float mask = smoothstep(0.96, 0.96 - edgeSoft, shapeDist);
  float core = smoothstep(0.62, 0.0, r) * (1.0 - vBlur * 0.75);
  float bokehRing = smoothstep(0.35, 0.82, r) * smoothstep(1.0, 0.78, r) * vBlur * 0.25;

  float finalAlpha = clamp((mask * 0.84 + core * 0.24 + bokehRing) * vAlpha, 0.0, 0.92);

  // Over dark mode or custom image: bright crisp snow; over plain light canvas: subtle cool-silver flake contrast
  vec3 brightFlake = mix(vec3(0.88, 0.92, 0.96), vec3(1.0, 1.0, 1.0), core + (1.0 - vDepth) * 0.25);
  vec3 daylightFlake = mix(vec3(0.64, 0.70, 0.76), vec3(0.96, 0.98, 1.0), smoothstep(0.80, 0.18, r));
  float useBright = max(uDark, uHasImage * 0.85);
  vec3 col = mix(daylightFlake, brightFlake, useBright);

  gl_FragColor = vec4(col * finalAlpha, finalAlpha);
}
`;

export const MAX_SNOW_PARTICLES = 2800;

const RAIN_AMOUNT_MAP: Record<RainIntensity, number> = {
  off: 0.0,
  light: 0.38,
  medium: 0.74,
  heavy: 1.0,
};

const SNOW_COUNT_MAP: Record<RainIntensity, number> = {
  off: 0,
  light: 900,
  medium: 1850,
  heavy: MAX_SNOW_PARTICLES,
};

const FOG_AMOUNT_MAP: Record<WindowFog, number> = {
  low: 0.34,
  medium: 0.62,
  high: 0.86,
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSnowParticleBuffer(count = MAX_SNOW_PARTICLES): Float32Array {
  const rand = mulberry32(20261222);
  const data = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const o = i * 8;
    const x0 = (rand() - 0.5) * 2.5;
    const y0 = (rand() - 0.5) * 2.5;
    const depth = 0.08 + Math.pow(rand(), 0.78) * 0.92;
    const sizeBias = Math.pow(rand(), 2.2);
    const fallSpeed = 0.55 + rand() * 0.85;
    const driftFreq = 0.45 + rand() * 1.15;
    const phase = rand() * Math.PI * 2;
    const spinSpeed = (rand() - 0.5) * 1.9;

    data[o] = x0;
    data[o + 1] = y0;
    data[o + 2] = depth;
    data[o + 3] = sizeBias;
    data[o + 4] = fallSpeed;
    data[o + 5] = driftFreq;
    data[o + 6] = phase;
    data[o + 7] = spinSpeed;
  }
  return data;
}

/** Rasterizes a loaded user image into viewport-matched sharp & misted textures for rain refraction. */
function rasterizeUserImage(
  doc: Document,
  img: HTMLImageElement,
  fit: BackgroundFit,
  viewW: number,
  viewH: number,
): { sharp: HTMLCanvasElement; foggy: HTMLCanvasElement } {
  const tw = 960;
  const th = Math.max(360, Math.round((tw * viewH) / Math.max(1, viewW)));
  const sharp = doc.createElement("canvas");
  sharp.width = tw;
  sharp.height = th;
  const sCtx = sharp.getContext("2d")!;

  const iw = img.naturalWidth || img.width || tw;
  const ih = img.naturalHeight || img.height || th;
  const scale = fit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (tw - dw) * 0.5;
  const dy = (th - dh) * 0.5;

  // Leave contain-mode letterbox margins transparent instead of filling opaque solid bars
  sCtx.clearRect(0, 0, tw, th);
  sCtx.drawImage(img, dx, dy, dw, dh);

  const foggy = doc.createElement("canvas");
  foggy.width = tw;
  foggy.height = th;
  const fCtx = foggy.getContext("2d")!;
  fCtx.clearRect(0, 0, tw, th);
  fCtx.filter = "blur(14px)";
  fCtx.drawImage(sharp, -18, -18, tw + 36, th + 36);
  fCtx.filter = "none";
  fCtx.globalCompositeOperation = "source-atop";
  fCtx.fillStyle = "rgba(255, 255, 255, 0.06)";
  fCtx.fillRect(0, 0, tw, th);
  fCtx.globalCompositeOperation = "source-over";

  return { sharp, foggy };
}

export class RainWindowGL {
  private readonly doc: Document;
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;

  private bgProgram: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private bgPosLoc = -1;
  private bgUniforms: Record<string, WebGLUniformLocation | null> = {};
  private texSharp: WebGLTexture | null = null;
  private texFoggy: WebGLTexture | null = null;
  private hasGlImageTexture = false;

  private snowProgram: WebGLProgram | null = null;
  private snowBuf: WebGLBuffer | null = null;
  private snowSeed0Loc = -1;
  private snowSeed1Loc = -1;
  private snowUniforms: Record<string, WebGLUniformLocation | null> = {};

  private rafId = 0;
  private startTs = 0;
  private dpr = 1;
  private pointerX = 0.5;
  private pointerY = 0.5;
  private targetPointerX = 0.5;
  private targetPointerY = 0.5;

  private weather: WeatherMode;
  private intensity: RainIntensity;
  private fog: WindowFog;
  private reducedMotion: boolean;
  private bgSrc: string | null = null;
  private bgFit: BackgroundFit = "cover";
  private bgDim = 0;
  private loadedImg: HTMLImageElement | null = null;
  private imageLoadToken = 0;
  private onResizeBound: () => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(
    doc: Document,
    weather: WeatherMode,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ) {
    this.doc = doc;
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    this.onResizeBound = () => this.resize();
    this.onPointerMoveBound = (e: PointerEvent) => {
      if (window.innerWidth > 0 && window.innerHeight > 0) {
        this.targetPointerX = e.clientX / window.innerWidth;
        this.targetPointerY = e.clientY / window.innerHeight;
      }
    };
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    };
    this.onContextRestoredBound = () => {
      this.restoreContext();
    };
  }

  start(): boolean {
    if (typeof window === "undefined") return false;
    if (this.canvas?.isConnected && this.gl && !this.gl.isContextLost()) {
      return true;
    }
    if (this.canvas) {
      this.canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      this.canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      this.canvas.remove();
      this.canvas = null;
    }
    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-rain-window";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;";
    const customBg = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (customBg && customBg.parentElement) {
      customBg.insertAdjacentElement("afterend", canvas);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.onContextLostBound, false);
    canvas.addEventListener("webglcontextrestored", this.onContextRestoredBound, false);

    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      canvas.remove();
      this.canvas = null;
      return false;
    }
    this.gl = gl;
    if (!this.initPipelines(gl)) {
      this.gl = null;
      canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      canvas.remove();
      this.canvas = null;
      return false;
    }

    this.ensureDummyTextures(gl);
    this.resize();
    window.addEventListener("resize", this.onResizeBound, { passive: true });
    window.addEventListener("pointermove", this.onPointerMoveBound, { passive: true });
    this.startTs = performance.now();
    this.renderFrame(12.4);
    this.syncLoop();
    return true;
  }

  setBackgroundImage(src: string | null, fit: BackgroundFit, dim: number): void {
    const srcChanged = src !== this.bgSrc;
    const fitChanged = fit !== this.bgFit;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = dim / 100;

    if (!src) {
      this.imageLoadToken++;
      this.loadedImg = null;
      this.hasGlImageTexture = false;
      if (this.gl) this.ensureDummyTextures(this.gl);
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      return;
    }

    if (!srcChanged && fitChanged && this.loadedImg) {
      this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      return;
    }

    if (!srcChanged) {
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      return;
    }

    const token = ++this.imageLoadToken;
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = img;
      this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    };
    img.onerror = () => {
      // Remote host without CORS headers: CSS <img> still renders it cleanly; WebGL uses transparent rain/snow overlay
      if (token !== this.imageLoadToken) return;
      this.loadedImg = null;
      this.hasGlImageTexture = false;
      if (this.gl) this.ensureDummyTextures(this.gl);
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    };
    img.src = src;
  }

  update(
    weather: WeatherMode,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ): void {
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;

    if (!this.gl || this.gl.isContextLost()) return;
    this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    this.syncLoop();
  }

  /** Re-mounts or resumes WebGL overlay cleanly when returning from screen switch without clearing valid frames. */
  resume(): void {
    if (typeof window === "undefined") return;
    if (!this.canvas || !this.canvas.isConnected) {
      const savedSrc = this.bgSrc;
      const savedFit = this.bgFit;
      const savedDim = Math.round(this.bgDim * 100);
      this.dispose();
      this.start();
      if (savedSrc) this.setBackgroundImage(savedSrc, savedFit, savedDim);
      return;
    }
    if (!this.gl || this.gl.isContextLost()) {
      return;
    }
    this.resize(false);
    this.syncLoop();
  }

  private restoreContext(): void {
    if (!this.canvas) return;
    const gl = this.canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) return;
    this.gl = gl;
    this.texSharp = null;
    this.texFoggy = null;
    this.hasGlImageTexture = false;
    if (!this.initPipelines(gl)) {
      this.gl = null;
      return;
    }
    this.ensureDummyTextures(gl);
    if (this.loadedImg) {
      this.uploadLoadedImageTexture();
    }
    this.resize();
    this.syncLoop();
  }

  private isAnimated(): boolean {
    if (this.reducedMotion) return false;
    if (this.weather === "dry" || this.intensity === "off") return false;
    return true;
  }

  private syncLoop(): void {
    if (!this.isAnimated()) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      return;
    }
    if (!this.rafId && this.canvas && this.gl) {
      this.loop();
    }
  }

  private compileProgram(
    gl: WebGLRenderingContext,
    vsSrc: string,
    fsSrc: string,
  ): WebGLProgram | null {
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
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

  private initPipelines(gl: WebGLRenderingContext): boolean {
    const bgProg = this.compileProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    const snowProg = this.compileProgram(gl, SNOW_VERTEX_SHADER_SRC, SNOW_FRAGMENT_SHADER_SRC);
    if (!bgProg || !snowProg) {
      if (bgProg) gl.deleteProgram(bgProg);
      if (snowProg) gl.deleteProgram(snowProg);
      return false;
    }

    this.bgProgram = bgProg;
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    this.bgPosLoc = gl.getAttribLocation(bgProg, "aPos");
    for (const name of [
      "uTexSharp",
      "uTexFoggy",
      "uResolution",
      "uTime",
      "uRainAmount",
      "uFogAmount",
      "uDark",
      "uHasImage",
      "uDim",
      "uPointer",
    ]) {
      this.bgUniforms[name] = gl.getUniformLocation(bgProg, name);
    }

    this.snowProgram = snowProg;
    this.snowBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, buildSnowParticleBuffer(MAX_SNOW_PARTICLES), gl.STATIC_DRAW);
    this.snowSeed0Loc = gl.getAttribLocation(snowProg, "aSeed0");
    this.snowSeed1Loc = gl.getAttribLocation(snowProg, "aSeed1");
    for (const name of ["uTime", "uDpr", "uWind", "uResolution", "uPointer", "uDark", "uHasImage"]) {
      this.snowUniforms[name] = gl.getUniformLocation(snowProg, name);
    }

    return true;
  }

  private ensureDummyTextures(gl: WebGLRenderingContext): void {
    const pixel = new Uint8Array([128, 128, 128, 255]);
    const make1x1 = () => {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return tex;
    };
    if (this.texSharp) gl.deleteTexture(this.texSharp);
    if (this.texFoggy) gl.deleteTexture(this.texFoggy);
    this.texSharp = make1x1();
    this.texFoggy = make1x1();
  }

  private uploadLoadedImageTexture(): void {
    const gl = this.gl;
    if (!gl || !this.loadedImg) return;
    try {
      const { sharp, foggy } = rasterizeUserImage(
        this.doc,
        this.loadedImg,
        this.bgFit,
        window.innerWidth || 1280,
        window.innerHeight || 800,
      );
      const upload = (source: HTMLCanvasElement) => {
        const tex = gl.createTexture();
        if (!tex) return null;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        return tex;
      };
      const nextSharp = upload(sharp);
      const nextFoggy = upload(foggy);
      if (nextSharp && nextFoggy) {
        if (this.texSharp) gl.deleteTexture(this.texSharp);
        if (this.texFoggy) gl.deleteTexture(this.texFoggy);
        this.texSharp = nextSharp;
        this.texFoggy = nextFoggy;
        this.hasGlImageTexture = true;
      }
    } catch {
      // Tainted canvas security error -> fall back cleanly to transparent droplet pass
      this.hasGlImageTexture = false;
      this.ensureDummyTextures(gl);
    }
  }

  private resize(forceRedraw = true): void {
    if (!this.canvas) return;
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(320, Math.round(window.innerWidth * this.dpr));
    const h = Math.max(240, Math.round(window.innerHeight * this.dpr));
    const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
    if (!sizeChanged) {
      if (forceRedraw && this.gl && !this.gl.isContextLost()) {
        this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      }
      return;
    }
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl && !this.gl.isContextLost()) {
      this.gl.viewport(0, 0, w, h);
      if (this.loadedImg) this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    }
  }

  private renderFrame(elapsedSec: number): void {
    const gl = this.gl;
    if (!gl || !this.canvas) return;

    this.pointerX += (this.targetPointerX - this.pointerX) * 0.08;
    this.pointerY += (this.targetPointerY - this.pointerY) * 0.08;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.weather === "dry" || this.intensity === "off") return;

    const dark = this.doc.documentElement.classList.contains("dark") ? 1.0 : 0.0;

    // Pass A: Real Rain Refraction (transparent beads when no image, full convex refraction when image imported)
    if (this.weather === "rain" && this.bgProgram && this.texSharp && this.texFoggy) {
      const rainAmt = RAIN_AMOUNT_MAP[this.intensity];
      if (rainAmt > 0.01) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.bgProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
        if (this.snowSeed0Loc >= 0) gl.disableVertexAttribArray(this.snowSeed0Loc);
        if (this.snowSeed1Loc >= 0) gl.disableVertexAttribArray(this.snowSeed1Loc);
        gl.enableVertexAttribArray(this.bgPosLoc);
        gl.vertexAttribPointer(this.bgPosLoc, 2, gl.FLOAT, false, 0, 0);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texSharp);
        gl.uniform1i(this.bgUniforms.uTexSharp!, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texFoggy);
        gl.uniform1i(this.bgUniforms.uTexFoggy!, 1);

        gl.uniform2f(this.bgUniforms.uResolution!, this.canvas.width, this.canvas.height);
        gl.uniform1f(this.bgUniforms.uTime!, elapsedSec);
        gl.uniform1f(this.bgUniforms.uRainAmount!, rainAmt);
        gl.uniform1f(this.bgUniforms.uFogAmount!, FOG_AMOUNT_MAP[this.fog]);
        gl.uniform1f(this.bgUniforms.uDark!, dark);
        gl.uniform1f(this.bgUniforms.uHasImage!, this.hasGlImageTexture ? 1.0 : 0.0);
        gl.uniform1f(this.bgUniforms.uDim!, this.bgDim);
        gl.uniform2f(this.bgUniforms.uPointer!, this.pointerX, this.pointerY);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      }
      return;
    }

    // Pass B: Transparent 3D Depth-of-Field Snowfall (single draw call)
    const snowCount = this.weather === "snow" ? SNOW_COUNT_MAP[this.intensity] : 0;
    if (snowCount > 0 && this.snowProgram && this.snowBuf) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.snowProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuf);

      const stride = 8 * 4;
      if (this.bgPosLoc >= 0 && this.bgPosLoc !== this.snowSeed0Loc && this.bgPosLoc !== this.snowSeed1Loc) {
        gl.disableVertexAttribArray(this.bgPosLoc);
      }
      gl.enableVertexAttribArray(this.snowSeed0Loc);
      gl.vertexAttribPointer(this.snowSeed0Loc, 4, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.snowSeed1Loc);
      gl.vertexAttribPointer(this.snowSeed1Loc, 4, gl.FLOAT, false, stride, 4 * 4);

      const wind = this.intensity === "heavy" ? 0.85 : this.intensity === "light" ? 0.32 : 0.55;
      gl.uniform1f(this.snowUniforms.uTime!, elapsedSec);
      gl.uniform1f(this.snowUniforms.uDpr!, this.dpr);
      gl.uniform1f(this.snowUniforms.uWind!, wind);
      gl.uniform2f(this.snowUniforms.uResolution!, this.canvas.width, this.canvas.height);
      gl.uniform2f(this.snowUniforms.uPointer!, this.pointerX, this.pointerY);
      gl.uniform1f(this.snowUniforms.uDark!, dark);
      gl.uniform1f(this.snowUniforms.uHasImage!, this.bgSrc ? 1.0 : 0.0);

      gl.drawArrays(gl.POINTS, 0, snowCount);
      gl.disable(gl.BLEND);
    }
  }

  private loop(): void {
    const tick = (now: number) => {
      if (!this.canvas || !this.gl || !this.isAnimated()) {
        this.rafId = 0;
        return;
      }
      if (this.doc.visibilityState !== "hidden") {
        this.renderFrame((now - this.startTs) / 1000 + 12.4);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.imageLoadToken++;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResizeBound);
      window.removeEventListener("pointermove", this.onPointerMoveBound);
    }
    if (this.gl) {
      if (this.texSharp) this.gl.deleteTexture(this.texSharp);
      if (this.texFoggy) this.gl.deleteTexture(this.texFoggy);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.snowBuf) this.gl.deleteBuffer(this.snowBuf);
      if (this.bgProgram) this.gl.deleteProgram(this.bgProgram);
      if (this.snowProgram) this.gl.deleteProgram(this.snowProgram);
      this.gl = null;
    }
    this.texSharp = null;
    this.texFoggy = null;
    this.quadBuf = null;
    this.snowBuf = null;
    this.bgProgram = null;
    this.snowProgram = null;
    this.hasGlImageTexture = false;
    this.loadedImg = null;
    if (this.canvas) {
      this.canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      this.canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      this.canvas.remove();
    }
    this.canvas = null;
  }
}

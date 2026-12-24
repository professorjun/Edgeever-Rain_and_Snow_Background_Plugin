/**
 * Direct 1:1 TypeScript port of Lucas Bebber's Codrops RainEffect (2015)
 * https://github.com/codrops/RainEffect
 *
 * Uses the authentic original `drop-alpha.png`, `drop-color.png`, and
 * `drop-shine2.png` sprite textures, original `Raindrops` 255-depth metaball
 * simulation & `index.js` curated rain parameters, and the original WebGL
 * `water.frag` refraction shader.
 */

import {
  DROP_ALPHA_DATA_URL,
  DROP_COLOR_DATA_URL,
  DROP_SHINE_DATA_URL,
} from "./codrops-sprites";
import { clamp } from "./optics";
import type { BackgroundFit } from "./types";

export interface RainDrop {
  x: number;
  y: number;
  r: number;
  spreadX: number;
  spreadY: number;
  momentum: number;
  momentumX: number;
  lastSpawn: number;
  nextSpawn: number;
  parent: RainDrop | null;
  isNew: boolean;
  killed: boolean;
  shrink: number;
}

export interface RainSimulationOptions {
  minR: number;
  maxR: number;
  maxDrops: number;
  rainChance: number;
  rainLimit: number;
  dropletsRate: number;
  dropletsSize: [number, number];
  dropletsCleaningRadiusMultiplier: number;
  globalTimeScale: number;
  trailRate: number;
  autoShrink: boolean;
  spawnArea: [number, number];
  trailScaleRange: [number, number];
  collisionRadius: number;
  collisionRadiusIncrease: number;
  dropFallMultiplier: number;
  collisionBoostMultiplier: number;
  collisionBoost: number;
}

/**
 * Exact Codrops RainEffect Demo 1 (`src/index.js` -> `weatherData.rain`) parameters.
 */
export const OPTIMAL_RAIN_OPTIONS: Readonly<RainSimulationOptions> = {
  minR: 20,
  maxR: 50,
  maxDrops: 900,
  rainChance: 0.35,
  rainLimit: 6,
  dropletsRate: 50,
  dropletsSize: [3, 5.5],
  dropletsCleaningRadiusMultiplier: 0.28,
  globalTimeScale: 1,
  trailRate: 1,
  autoShrink: true,
  spawnArea: [-0.1, 0.95],
  trailScaleRange: [0.25, 0.35],
  collisionRadius: 0.45,
  collisionRadiusIncrease: 0.0002,
  dropFallMultiplier: 1,
  collisionBoostMultiplier: 0.05,
  collisionBoost: 1,
};

export const CODROPS_VERTEX_SHADER = `
precision mediump float;

attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * Exact Codrops `src/shaders/water.frag`, with transparent-canvas Demo 2
 * fallback when no custom background image is loaded (`u_hasImage < 0.5`).
 */
export const CODROPS_FRAGMENT_SHADER = `
precision mediump float;

uniform sampler2D u_waterMap;
uniform sampler2D u_textureShine;
uniform sampler2D u_textureFg;
uniform sampler2D u_textureBg;

uniform vec2 u_resolution;
uniform vec2 u_parallax;
uniform float u_parallaxFg;
uniform float u_parallaxBg;
uniform float u_textureRatio;
uniform float u_hasImage;
uniform float u_renderShine;
uniform float u_renderShadow;
uniform float u_minRefraction;
uniform float u_refractionDelta;
uniform float u_brightness;
uniform float u_alphaMultiply;
uniform float u_alphaSubtract;

vec4 blend(vec4 bg, vec4 fg) {
  vec3 bgm = bg.rgb * bg.a;
  vec3 fgm = fg.rgb * fg.a;
  float ia = 1.0 - fg.a;
  float a = (fg.a + bg.a * ia);
  vec3 rgb;
  if (a != 0.0) {
    rgb = (fgm + bgm * ia) / a;
  } else {
    rgb = vec3(0.0, 0.0, 0.0);
  }
  return vec4(rgb, a);
}

vec2 pixel() {
  return vec2(1.0, 1.0) / u_resolution;
}

vec2 parallax(float v) {
  return u_parallax * pixel() * v;
}

vec2 texCoord() {
  return vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y) / u_resolution;
}

vec2 scaledTexCoord() {
  float ratio = u_resolution.x / u_resolution.y;
  vec2 scale = vec2(1.0, 1.0);
  vec2 offset = vec2(0.0, 0.0);
  float ratioDelta = ratio - u_textureRatio;
  if (ratioDelta >= 0.0) {
    scale.y = (1.0 + ratioDelta);
    offset.y = ratioDelta / 2.0;
  } else {
    scale.x = (1.0 - ratioDelta);
    offset.x = -ratioDelta / 2.0;
  }
  return (texCoord() + offset) / scale;
}

vec4 fgColor(float x, float y) {
  float p2 = u_parallaxFg * 2.0;
  vec2 scale = vec2(
    (u_resolution.x + p2) / u_resolution.x,
    (u_resolution.y + p2) / u_resolution.y
  );

  vec2 sc = texCoord() / scale;
  vec2 offset = vec2(
    (1.0 - (1.0 / scale.x)) / 2.0,
    (1.0 - (1.0 / scale.y)) / 2.0
  );

  return texture2D(
    u_waterMap,
    (sc + offset) + (pixel() * vec2(x, y)) + parallax(u_parallaxFg)
  );
}

void main() {
  vec4 cur = fgColor(0.0, 0.0);

  float d = cur.b; // "thickness"
  float x = cur.g;
  float y = cur.r;

  float a = clamp(cur.a * u_alphaMultiply - u_alphaSubtract, 0.0, 1.0);
  vec2 refraction = (vec2(x, y) - 0.5) * 2.0;

  if (u_hasImage > 0.5) {
    // Exact Codrops Demo 1 (Rain) shader path over imported background image
    vec4 bg = texture2D(u_textureBg, scaledTexCoord() + parallax(u_parallaxBg));
    vec2 refractionParallax = parallax(u_parallaxBg - u_parallaxFg);
    vec2 refractionPos = scaledTexCoord()
      + (pixel() * refraction * (u_minRefraction + (d * u_refractionDelta)))
      + refractionParallax;

    vec4 tex = texture2D(u_textureFg, refractionPos);

    if (u_renderShine > 0.5) {
      float maxShine = 490.0;
      float minShine = maxShine * 0.18;
      vec2 shinePos = vec2(0.5, 0.5) + ((1.0 / 512.0) * refraction) * -(minShine + ((maxShine - minShine) * d));
      vec4 shine = texture2D(u_textureShine, shinePos);
      tex = blend(tex, shine);
    }

    vec4 fg = vec4(tex.rgb * u_brightness, a);

    if (u_renderShadow > 0.5) {
      float borderAlpha = fgColor(0.0, 0.0 - (d * 6.0)).a;
      borderAlpha = borderAlpha * u_alphaMultiply - (u_alphaSubtract + 0.5);
      borderAlpha = clamp(borderAlpha, 0.0, 1.0);
      borderAlpha *= 0.2;
      vec4 border = vec4(0.0, 0.0, 0.0, borderAlpha);
      fg = blend(border, fg);
    }

    gl_FragColor = blend(bg, fg);
    return;
  }

  // Exact Codrops Demo 2 shine + shadow composited transparently over plain canvas / native Mica
  vec4 fg = vec4(0.0);
  if (a > 0.001) {
    float maxShine = 490.0;
    float minShine = maxShine * 0.18;
    vec2 shinePos = vec2(0.5, 0.5) + ((1.0 / 512.0) * refraction) * -(minShine + ((maxShine - minShine) * d));
    vec4 shine = texture2D(u_textureShine, clamp(shinePos, vec2(0.0), vec2(1.0)));
    fg = vec4(shine.rgb, shine.a * a);
  }

  float borderAlpha = fgColor(0.0, 0.0 - (d * 6.0)).a;
  borderAlpha = borderAlpha * u_alphaMultiply - (u_alphaSubtract + 0.5);
  borderAlpha = clamp(borderAlpha, 0.0, 1.0) * 0.2;
  if (borderAlpha > 0.001) {
    fg = blend(vec4(0.0, 0.0, 0.0, borderAlpha), fg);
  }

  gl_FragColor = vec4(fg.rgb * fg.a, fg.a);
}
`;

function rand(from = 0, to = 1, interpolation?: (n: number) => number): number {
  const n = interpolation ? interpolation(Math.random()) : Math.random();
  return from + n * (to - from);
}

function chance(probability: number): boolean {
  return Math.random() <= probability;
}

const DROP_SIZE = 64;

/**
 * Exact 1:1 port of Codrops `src/raindrops.js` simulation logic.
 */
export class RaindropSimulation {
  readonly options: RainSimulationOptions;
  width: number;
  height: number;
  scale: number;
  drops: RainDrop[] = [];
  dropletsCounter = 0;

  constructor(
    width: number,
    height: number,
    scale = 1,
    options: Partial<RainSimulationOptions> = {},
  ) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.scale = Math.max(0.5, scale);
    this.options = { ...OPTIMAL_RAIN_OPTIONS, ...options };
  }

  get deltaR(): number {
    return Math.max(1, this.options.maxR - this.options.minR);
  }

  get logicalWidth(): number {
    return this.width / this.scale;
  }

  get logicalHeight(): number {
    return this.height / this.scale;
  }

  get areaMultiplier(): number {
    const area = (this.width * this.height) / Math.max(0.25, this.scale * this.scale);
    return Math.sqrt(area / (1024 * 768));
  }

  resize(width: number, height: number, scale: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.scale = Math.max(0.5, scale);
  }

  createDrop(partial: Partial<RainDrop>): RainDrop | null {
    if (this.drops.length >= this.options.maxDrops * this.areaMultiplier) return null;
    return {
      x: 0,
      y: 0,
      r: 0,
      spreadX: 0,
      spreadY: 0,
      momentum: 0,
      momentumX: 0,
      lastSpawn: 0,
      nextSpawn: 0,
      parent: null,
      isNew: true,
      killed: false,
      shrink: 0,
      ...partial,
    };
  }

  step(
    rawTimeScale: number,
    callbacks?: {
      onSpawnDroplet?: (x: number, y: number, r: number) => void;
      onClearDroplets?: (x: number, y: number, r: number) => void;
      onDrawDrop?: (drop: RainDrop) => void;
    },
  ): void {
    const timeScale = Math.min(1.1, Math.max(0, rawTimeScale)) * this.options.globalTimeScale;
    const lw = this.logicalWidth;
    const lh = this.logicalHeight;
    const areaMul = this.areaMultiplier;

    // 1. Update droplets (micro-beads layer)
    if (this.options.dropletsRate > 0) {
      this.dropletsCounter += this.options.dropletsRate * timeScale * areaMul;
      while (this.dropletsCounter >= 1) {
        this.dropletsCounter -= 1;
        callbacks?.onSpawnDroplet?.(
          rand(0, lw),
          rand(0, lh),
          rand(this.options.dropletsSize[0], this.options.dropletsSize[1], (n) => n * n),
        );
      }
    }

    // 2. Spawn new falling raindrops
    const newDrops: RainDrop[] = [];
    const limit = this.options.rainLimit * timeScale * areaMul;
    let count = 0;
    while (chance(this.options.rainChance * timeScale * areaMul) && count < limit) {
      count++;
      const r = rand(this.options.minR, this.options.maxR, (n) => n * n * n);
      const rainDrop = this.createDrop({
        x: rand(0, lw),
        y: rand(lh * this.options.spawnArea[0], lh * this.options.spawnArea[1]),
        r,
        momentum: 1 + (r - this.options.minR) * 0.1 + rand(0, 2),
        spreadX: 1.5,
        spreadY: 1.5,
      });
      if (rainDrop) newDrops.push(rainDrop);
    }

    // 3. Spatial row-major sort (exact Codrops order)
    this.drops.sort((a, b) => {
      const va = a.y * lw + a.x;
      const vb = b.y * lw + b.x;
      return va > vb ? 1 : va === vb ? 0 : -1;
    });

    // 4. Advance drops (exact Codrops physics)
    const maxR = this.options.maxR;
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i]!;
      if (drop.killed) continue;

      if (
        chance(
          (drop.r - this.options.minR * this.options.dropFallMultiplier) *
            (0.1 / this.deltaR) *
            timeScale,
        )
      ) {
        drop.momentum += rand(0, (drop.r / maxR) * 4);
      }

      if (this.options.autoShrink && drop.r <= this.options.minR && chance(0.05 * timeScale)) {
        drop.shrink += 0.01;
      }

      drop.r -= drop.shrink * timeScale;
      if (drop.r <= 0) {
        drop.killed = true;
        continue;
      }

      drop.lastSpawn += drop.momentum * timeScale * this.options.trailRate;
      if (drop.lastSpawn > drop.nextSpawn) {
        const trailDrop = this.createDrop({
          x: drop.x + rand(-drop.r, drop.r) * 0.1,
          y: drop.y - drop.r * 0.01,
          r: drop.r * rand(this.options.trailScaleRange[0], this.options.trailScaleRange[1]),
          spreadY: drop.momentum * 0.1,
          parent: drop,
        });

        if (trailDrop) {
          newDrops.push(trailDrop);
          drop.r *= Math.pow(0.97, timeScale);
          drop.lastSpawn = 0;
          drop.nextSpawn =
            rand(this.options.minR, maxR) -
            drop.momentum * 2 * this.options.trailRate +
            (maxR - drop.r);
        }
      }

      drop.spreadX *= Math.pow(0.4, timeScale);
      drop.spreadY *= Math.pow(0.7, timeScale);

      const moved = drop.momentum > 0;
      if (moved && !drop.killed) {
        drop.y += drop.momentum * this.options.globalTimeScale;
        drop.x += drop.momentumX * this.options.globalTimeScale;
        if (drop.y > lh + drop.r) {
          drop.killed = true;
        }
      }

      const checkCollision = (moved || drop.isNew) && !drop.killed;
      drop.isNew = false;

      if (checkCollision) {
        const upper = Math.min(this.drops.length, i + 70);
        for (let j = i + 1; j < upper; j++) {
          const drop2 = this.drops[j]!;
          if (
            drop !== drop2 &&
            drop.r > drop2.r &&
            drop.parent !== drop2 &&
            drop2.parent !== drop &&
            !drop2.killed
          ) {
            const dx = drop2.x - drop.x;
            const dy = drop2.y - drop.y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (
              d <
              (drop.r + drop2.r) *
                (this.options.collisionRadius +
                  drop.momentum * this.options.collisionRadiusIncrease * timeScale)
            ) {
              const pi = Math.PI;
              const a1 = pi * drop.r * drop.r;
              const a2 = pi * drop2.r * drop2.r;
              const targetR = Math.min(maxR, Math.sqrt((a1 + a2 * 0.8) / pi));
              drop.r = targetR;
              drop.momentumX += dx * 0.1;
              drop.spreadX = 0;
              drop.spreadY = 0;
              drop2.killed = true;
              drop.momentum = Math.max(
                drop2.momentum,
                Math.min(
                  40,
                  drop.momentum +
                    targetR * this.options.collisionBoostMultiplier +
                    this.options.collisionBoost,
                ),
              );
            }
          }
        }
      }

      drop.momentum -= Math.max(1, this.options.minR * 0.5 - drop.momentum) * 0.1 * timeScale;
      if (drop.momentum < 0) drop.momentum = 0;
      drop.momentumX *= Math.pow(0.7, timeScale);

      if (!drop.killed) {
        newDrops.push(drop);
        if (moved && this.options.dropletsRate > 0) {
          callbacks?.onClearDroplets?.(
            drop.x,
            drop.y,
            drop.r * this.options.dropletsCleaningRadiusMultiplier,
          );
        }
        callbacks?.onDrawDrop?.(drop);
      }
    }

    this.drops = newDrops;
  }

  clear(): void {
    this.drops = [];
    this.dropletsCounter = 0;
  }
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  if (!vs) return null;
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!fs) {
    gl.deleteShader(vs);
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
  return program;
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  tw: number,
  th: number,
  fit: BackgroundFit,
  dim: number,
  blurPx: number,
): void {
  const iw = img.naturalWidth || img.width || tw;
  const ih = img.naturalHeight || img.height || th;
  const scale = fit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (tw - dw) * 0.5;
  const dy = (th - dh) * 0.5;

  ctx.save();
  ctx.clearRect(0, 0, tw, th);
  ctx.fillStyle = "#121519";
  ctx.fillRect(0, 0, tw, th);
  if (blurPx > 0 && "filter" in ctx) {
    const pad = blurPx * 1.5;
    ctx.filter = `blur(${blurPx}px)`;
    ctx.drawImage(img, dx - pad, dy - pad, dw + pad * 2, dh + pad * 2);
    ctx.filter = "none";
  } else {
    ctx.drawImage(img, dx, dy, dw, dh);
  }
  if (dim > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${(clamp(dim, 0, 65) / 100).toFixed(3)})`;
    ctx.fillRect(0, 0, tw, th);
  }
  ctx.restore();
}

export class CodropsRainEffect {
  private readonly doc: Document;
  private enabled: boolean;
  private reducedMotion: boolean;

  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private quadBuffer: WebGLBuffer | null = null;
  private waterTex: WebGLTexture | null = null;
  private shineTex: WebGLTexture | null = null;
  private fgTex: WebGLTexture | null = null;
  private bgTex: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private waterCanvas: HTMLCanvasElement | null = null;
  private waterCtx: CanvasRenderingContext2D | null = null;
  private dropletsCanvas: HTMLCanvasElement | null = null;
  private dropletsCtx: CanvasRenderingContext2D | null = null;
  private dropsGfx: HTMLCanvasElement[] = [];
  private clearDropletsGfx: HTMLCanvasElement | null = null;

  private spriteAlphaImg: HTMLImageElement | null = null;
  private spriteColorImg: HTMLImageElement | null = null;
  private spriteShineImg: HTMLImageElement | null = null;
  private spriteLoadSeq = 0;

  private sim: RaindropSimulation | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private contextLost = false;

  // Smooth Quint-like mouse parallax (matches Codrops TweenLite parallax)
  private targetParallaxX = 0;
  private targetParallaxY = 0;
  private parallaxX = 0;
  private parallaxY = 0;

  // Custom background image state
  private bgSrc: string | null = null;
  private bgFit: BackgroundFit = "cover";
  private bgDim = 0;
  private hasImageTexture = false;
  private bgTextureRatio = 16 / 9;
  private bgLoadSeq = 0;
  private loadedImg: HTMLImageElement | null = null;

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
    if (this.canvas?.isConnected && this.gl && !this.contextLost) {
      this.ensureLoop();
      return true;
    }

    this.disposeGlAndCanvas();

    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-codrops-rain";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1;display:block;";

    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    }) as WebGLRenderingContext | null;

    if (!gl) return false;

    const program = createProgram(gl, CODROPS_VERTEX_SHADER, CODROPS_FRAGMENT_SHADER);
    if (!program) return false;

    this.canvas = canvas;
    this.gl = gl;
    this.program = program;
    this.contextLost = false;

    const bgRoot = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (bgRoot && bgRoot.parentNode) {
      bgRoot.parentNode.insertBefore(canvas, bgRoot.nextSibling);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }

    this.initCanvasesAndSim();
    this.initGlResources(gl, program);
    this.resizeCanvas();
    this.uploadBackgroundTextures();
    this.attachEvents();
    this.ensureSpritesLoaded();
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

    if (this.reducedMotion) {
      this.stopLoop();
      this.parallaxX = 0;
      this.parallaxY = 0;
      this.renderSingleFrame(0);
    } else {
      this.ensureLoop();
    }
  }

  setBackgroundImage(src: string | null, fit: BackgroundFit, dim: number): void {
    const srcChanged = this.bgSrc !== src;
    const styleChanged = this.bgFit !== fit || this.bgDim !== dim;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = clamp(Math.round(dim), 0, 65);

    if (!src) {
      this.bgLoadSeq++;
      this.loadedImg = null;
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
      this.renderSingleFrame(0);
      return;
    }

    if (!srcChanged && this.loadedImg && styleChanged) {
      this.uploadBackgroundTextures();
      this.renderSingleFrame(0);
      return;
    }

    if (srcChanged && typeof Image !== "undefined") {
      const seq = ++this.bgLoadSeq;
      const img = new Image();
      if (!src.startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => {
        if (seq !== this.bgLoadSeq) return;
        this.loadedImg = img;
        this.uploadBackgroundTextures();
        this.renderSingleFrame(0);
      };
      img.onerror = () => {
        if (seq !== this.bgLoadSeq) return;
        this.loadedImg = null;
        this.hasImageTexture = false;
        this.uploadFallbackTextures();
        this.renderSingleFrame(0);
      };
      img.src = src;
    }
  }

  resume(): void {
    if (!this.enabled) return;
    if (!this.canvas?.isConnected || !this.gl || this.contextLost) {
      this.start();
      return;
    }
    this.lastFrameTs = 0;
    if (!this.reducedMotion) {
      this.ensureLoop();
    } else {
      this.renderSingleFrame(0);
    }
  }

  private ensureSpritesLoaded(): void {
    if (this.spriteAlphaImg && this.spriteColorImg && this.spriteShineImg) {
      this.buildDropsGfxFromSprites();
      this.uploadShineTexture();
      this.renderSingleFrame(0);
      this.ensureLoop();
      return;
    }

    const seq = ++this.spriteLoadSeq;
    void Promise.all([
      loadImageElement(DROP_ALPHA_DATA_URL),
      loadImageElement(DROP_COLOR_DATA_URL),
      loadImageElement(DROP_SHINE_DATA_URL),
    ]).then(([alphaImg, colorImg, shineImg]) => {
      if (seq !== this.spriteLoadSeq || !this.enabled || !this.gl || !this.canvas?.isConnected) {
        return;
      }
      this.spriteAlphaImg = alphaImg;
      this.spriteColorImg = colorImg;
      this.spriteShineImg = shineImg;
      if (alphaImg && colorImg) {
        this.buildDropsGfxFromSprites();
      }
      this.uploadShineTexture();
      this.renderSingleFrame(0);
      this.ensureLoop();
    });
  }

  /**
   * Exact 1:1 port of Codrops `Raindrops.prototype.renderDropsGfx`.
   */
  private buildDropsGfxFromSprites(): void {
    if (!this.spriteAlphaImg || !this.spriteColorImg) return;
    const dropBuffer = this.doc.createElement("canvas");
    dropBuffer.width = DROP_SIZE;
    dropBuffer.height = DROP_SIZE;
    const dropBufferCtx = dropBuffer.getContext("2d");
    if (!dropBufferCtx) return;

    const gfx: HTMLCanvasElement[] = [];
    for (let i = 0; i < 255; i++) {
      const drop = this.doc.createElement("canvas");
      drop.width = DROP_SIZE;
      drop.height = DROP_SIZE;
      const dropCtx = drop.getContext("2d");
      if (!dropCtx) continue;

      dropBufferCtx.clearRect(0, 0, DROP_SIZE, DROP_SIZE);

      // color (original Codrops drop-color.png)
      dropBufferCtx.globalCompositeOperation = "source-over";
      dropBufferCtx.drawImage(this.spriteColorImg, 0, 0, DROP_SIZE, DROP_SIZE);

      // blue overlay for depth
      dropBufferCtx.globalCompositeOperation = "screen";
      dropBufferCtx.fillStyle = `rgba(0,0,${i},1)`;
      dropBufferCtx.fillRect(0, 0, DROP_SIZE, DROP_SIZE);

      // alpha (original Codrops drop-alpha.png)
      dropCtx.globalCompositeOperation = "source-over";
      dropCtx.drawImage(this.spriteAlphaImg, 0, 0, DROP_SIZE, DROP_SIZE);

      dropCtx.globalCompositeOperation = "source-in";
      dropCtx.drawImage(dropBuffer, 0, 0, DROP_SIZE, DROP_SIZE);
      gfx.push(drop);
    }
    this.dropsGfx = gfx;
  }

  private uploadShineTexture(): void {
    const gl = this.gl;
    if (!gl || gl.isContextLost() || !this.shineTex || !this.spriteShineImg) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shineTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.spriteShineImg);
  }

  private initCanvasesAndSim(): void {
    const clearCanvas = this.doc.createElement("canvas");
    clearCanvas.width = 128;
    clearCanvas.height = 128;
    const clearCtx = clearCanvas.getContext("2d");
    if (clearCtx) {
      clearCtx.fillStyle = "#000";
      clearCtx.beginPath();
      clearCtx.arc(64, 64, 64, 0, Math.PI * 2);
      clearCtx.fill();
    }
    this.clearDropletsGfx = clearCanvas;

    const waterCanvas = this.doc.createElement("canvas");
    const dropletsCanvas = this.doc.createElement("canvas");
    this.waterCanvas = waterCanvas;
    this.waterCtx = waterCanvas.getContext("2d");
    this.dropletsCanvas = dropletsCanvas;
    this.dropletsCtx = dropletsCanvas.getContext("2d");

    const { glW, glH, dpi } = this.computeDimensions();
    waterCanvas.width = glW;
    waterCanvas.height = glH;
    dropletsCanvas.width = glW;
    dropletsCanvas.height = glH;

    this.sim = new RaindropSimulation(glW, glH, dpi);
  }

  private computeDimensions(): {
    cssW: number;
    cssH: number;
    glW: number;
    glH: number;
    dpi: number;
  } {
    const win = typeof window !== "undefined" ? window : null;
    const cssW = Math.max(320, Math.round(win?.innerWidth || 1280));
    const cssH = Math.max(240, Math.round(win?.innerHeight || 720));
    const dpi = clamp(win?.devicePixelRatio || 1, 1, 2);
    const glW = Math.round(cssW * dpi);
    const glH = Math.round(cssH * dpi);
    return { cssW, cssH, glW, glH, dpi };
  }

  private initGlResources(gl: WebGLRenderingContext, program: WebGLProgram): void {
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    this.quadBuffer = quad;

    const posLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const names = [
      "u_waterMap",
      "u_textureShine",
      "u_textureFg",
      "u_textureBg",
      "u_resolution",
      "u_parallax",
      "u_parallaxFg",
      "u_parallaxBg",
      "u_textureRatio",
      "u_hasImage",
      "u_renderShine",
      "u_renderShadow",
      "u_minRefraction",
      "u_refractionDelta",
      "u_brightness",
      "u_alphaMultiply",
      "u_alphaSubtract",
    ];
    this.uniforms = {};
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }

    const createTex = (unit: number): WebGLTexture | null => {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 0]),
      );
      return tex;
    };

    this.waterTex = createTex(0);
    this.shineTex = createTex(1);
    this.fgTex = createTex(2);
    this.bgTex = createTex(3);

    gl.useProgram(program);
    gl.uniform1i(this.uniforms.u_waterMap!, 0);
    gl.uniform1i(this.uniforms.u_textureShine!, 1);
    gl.uniform1i(this.uniforms.u_textureFg!, 2);
    gl.uniform1i(this.uniforms.u_textureBg!, 3);
    // Exact Codrops index.js RainRenderer defaults
    gl.uniform1f(this.uniforms.u_parallaxBg!, 5.0);
    gl.uniform1f(this.uniforms.u_parallaxFg!, 20.0);
    gl.uniform1f(this.uniforms.u_renderShine!, 0.0);
    gl.uniform1f(this.uniforms.u_renderShadow!, 0.0);
    gl.uniform1f(this.uniforms.u_minRefraction!, 256.0);
    gl.uniform1f(this.uniforms.u_refractionDelta!, 256.0);
    gl.uniform1f(this.uniforms.u_brightness!, 1.04);
    gl.uniform1f(this.uniforms.u_alphaMultiply!, 6.0);
    gl.uniform1f(this.uniforms.u_alphaSubtract!, 3.0);
  }

  private uploadFallbackTextures(): void {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    const blank = new Uint8Array([0, 0, 0, 0]);
    for (const [unit, tex] of [
      [2, this.fgTex],
      [3, this.bgTex],
    ] as const) {
      if (!tex) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
    }
  }

  private uploadBackgroundTextures(): void {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    if (!this.loadedImg) {
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
      return;
    }

    const { cssW, cssH } = this.computeDimensions();
    const aspect = cssW / Math.max(1, cssH);
    this.bgTextureRatio = aspect;

    // Sharp foreground texture (refracted sharply through each drop)
    const fgW = Math.min(1280, Math.max(640, Math.round(cssW)));
    const fgH = Math.max(360, Math.round(fgW / aspect));
    const fgCanvas = this.doc.createElement("canvas");
    fgCanvas.width = fgW;
    fgCanvas.height = fgH;
    const fgCtx = fgCanvas.getContext("2d");

    // Soft-focus out-of-focus background texture (Codrops signature misty rain glass depth)
    const bgW = 512;
    const bgH = Math.max(256, Math.round(bgW / aspect));
    const bgCanvas = this.doc.createElement("canvas");
    bgCanvas.width = bgW;
    bgCanvas.height = bgH;
    const bgCtx = bgCanvas.getContext("2d");

    if (!fgCtx || !bgCtx) {
      this.hasImageTexture = false;
      return;
    }

    try {
      drawFittedImage(fgCtx, this.loadedImg, fgW, fgH, this.bgFit, this.bgDim, 0);
      drawFittedImage(bgCtx, this.loadedImg, bgW, bgH, this.bgFit, this.bgDim, 8);

      if (this.fgTex) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fgCanvas);
      }
      if (this.bgTex) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bgCanvas);
      }
      this.hasImageTexture = true;
    } catch {
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
    }
  }

  private resizeCanvas(): void {
    if (!this.canvas || !this.gl || !this.waterCanvas || !this.dropletsCanvas || !this.sim) {
      return;
    }
    const { glW, glH, dpi } = this.computeDimensions();
    if (this.canvas.width !== glW || this.canvas.height !== glH) {
      this.canvas.width = glW;
      this.canvas.height = glH;
      this.gl.viewport(0, 0, glW, glH);
    }
    if (this.waterCanvas.width !== glW || this.waterCanvas.height !== glH) {
      this.waterCanvas.width = glW;
      this.waterCanvas.height = glH;
      this.dropletsCanvas.width = glW;
      this.dropletsCanvas.height = glH;
      this.sim.resize(glW, glH, dpi);
      if (this.loadedImg) {
        this.uploadBackgroundTextures();
      }
    }
  }

  /**
   * Exact 1:1 port of Codrops `Raindrops.prototype.drawDrop`.
   */
  private drawDropTo(ctx: CanvasRenderingContext2D, drop: RainDrop): void {
    if (!this.sim || this.dropsGfx.length === 0) return;
    const x = drop.x;
    const y = drop.y;
    const r = drop.r;
    const spreadX = drop.spreadX;
    const spreadY = drop.spreadY;

    const scaleX = 1;
    const scaleY = 1.5;

    let d = Math.max(0, Math.min(1, ((r - this.sim.options.minR) / this.sim.deltaR) * 0.9));
    d *= 1 / ((spreadX + spreadY) * 0.5 + 1);

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    const idx = Math.floor(d * (this.dropsGfx.length - 1));
    ctx.drawImage(
      this.dropsGfx[idx]!,
      (x - r * scaleX * (spreadX + 1)) * this.sim.scale,
      (y - r * scaleY * (spreadY + 1)) * this.sim.scale,
      r * 2 * scaleX * (spreadX + 1) * this.sim.scale,
      r * 2 * scaleY * (spreadY + 1) * this.sim.scale,
    );
  }

  private clearDropletsAt(x: number, y: number, r: number): void {
    if (!this.dropletsCtx || !this.clearDropletsGfx || !this.sim) return;
    const scale = this.sim.scale;
    this.dropletsCtx.globalCompositeOperation = "destination-out";
    this.dropletsCtx.drawImage(
      this.clearDropletsGfx,
      (x - r) * scale,
      (y - r) * scale,
      r * 2 * scale,
      r * 2 * scale * 1.5,
    );
  }

  private renderSingleFrame(rawTimeScale: number): void {
    const gl = this.gl;
    if (
      !gl ||
      !this.program ||
      !this.canvas ||
      !this.waterCanvas ||
      !this.waterCtx ||
      !this.dropletsCanvas ||
      !this.sim ||
      this.contextLost ||
      gl.isContextLost()
    ) {
      return;
    }

    const wCtx = this.waterCtx;
    wCtx.clearRect(0, 0, this.waterCanvas.width, this.waterCanvas.height);
    wCtx.globalCompositeOperation = "source-over";
    wCtx.drawImage(this.dropletsCanvas, 0, 0, this.waterCanvas.width, this.waterCanvas.height);

    if (rawTimeScale > 0) {
      this.sim.step(rawTimeScale, {
        onSpawnDroplet: (x, y, r) => {
          if (!this.dropletsCtx) return;
          this.drawDropTo(this.dropletsCtx, {
            x,
            y,
            r,
            spreadX: 0,
            spreadY: 0,
            momentum: 0,
            momentumX: 0,
            lastSpawn: 0,
            nextSpawn: 0,
            parent: null,
            isNew: false,
            killed: false,
            shrink: 0,
          });
        },
        onClearDroplets: (x, y, r) => this.clearDropletsAt(x, y, r),
        onDrawDrop: (drop) => this.drawDropTo(wCtx, drop),
      });
    } else {
      for (const drop of this.sim.drops) {
        if (!drop.killed) this.drawDropTo(wCtx, drop);
      }
    }

    if (this.reducedMotion) {
      this.parallaxX = 0;
      this.parallaxY = 0;
    } else {
      const lerp = clamp(0.08 * Math.max(0.5, rawTimeScale), 0.04, 0.2);
      this.parallaxX += (this.targetParallaxX - this.parallaxX) * lerp;
      this.parallaxY += (this.targetParallaxY - this.parallaxY) * lerp;
    }

    gl.useProgram(this.program);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.waterTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.waterTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.waterCanvas);
    }

    gl.uniform2f(this.uniforms.u_resolution!, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.u_parallax!, this.parallaxX, this.parallaxY);
    gl.uniform1f(
      this.uniforms.u_textureRatio!,
      this.hasImageTexture ? this.bgTextureRatio : this.canvas.width / Math.max(1, this.canvas.height),
    );
    gl.uniform1f(this.uniforms.u_hasImage!, this.hasImageTexture ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_alphaMultiply!, this.hasImageTexture ? 6.0 : 7.0);
    gl.uniform1f(this.uniforms.u_alphaSubtract!, 3.0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private ensureLoop(): void {
    if (this.rafId !== null || this.reducedMotion || !this.enabled) return;
    if (typeof requestAnimationFrame !== "function") return;
    this.lastFrameTs = 0;
    const tick = (ts: number) => {
      this.rafId = null;
      if (!this.enabled || this.reducedMotion || this.contextLost) return;
      if (this.doc.visibilityState === "hidden") {
        this.lastFrameTs = 0;
        return;
      }
      const deltaMs = this.lastFrameTs > 0 ? ts - this.lastFrameTs : 16.67;
      this.lastFrameTs = ts;
      const timeScale = clamp(deltaMs / 16.6667, 0.1, 1.1);
      this.renderSingleFrame(timeScale);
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
      this.boundResize = () => this.resizeCanvas();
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

  private disposeGlAndCanvas(): void {
    this.spriteLoadSeq++;
    this.stopLoop();
    this.detachEvents();

    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.waterTex) gl.deleteTexture(this.waterTex);
      if (this.shineTex) gl.deleteTexture(this.shineTex);
      if (this.fgTex) gl.deleteTexture(this.fgTex);
      if (this.bgTex) gl.deleteTexture(this.bgTex);
      if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer);
      if (this.program) gl.deleteProgram(this.program);
    }

    this.waterTex = null;
    this.shineTex = null;
    this.fgTex = null;
    this.bgTex = null;
    this.quadBuffer = null;
    this.program = null;
    this.gl = null;
    this.uniforms = {};
    this.canvas?.remove();
    this.canvas = null;
    this.waterCanvas = null;
    this.waterCtx = null;
    this.dropletsCanvas = null;
    this.dropletsCtx = null;
    this.dropsGfx = [];
    this.clearDropletsGfx = null;
    this.sim?.clear();
    this.sim = null;
  }

  dispose(): void {
    this.bgLoadSeq++;
    this.hasImageTexture = false;
    this.disposeGlAndCanvas();
  }
}

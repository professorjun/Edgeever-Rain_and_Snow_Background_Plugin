/**
 * Original MIT-licensed HTML5 Canvas 2D Raindrop Merging Engine ("rainyday style").
 * Simulates discrete water droplets condensing on glass, jittering under gravity,
 * colliding and coalescing with area conservation (r = sqrt(r1^2 + r2^2)), leaving
 * trailing micro-beads, and refracting the user's imported background image inverted
 * through each spherical/teardrop lens. Zero external dependencies, zero GPL code.
 */

import type { BackgroundFit, RainIntensity, WindowFog } from "./types";

export interface MergeDrop {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  /** Distance traveled since last trail micro-drop spawn. */
  trailDist: number;
  /** Small static beads cannot move until merged large enough to overcome surface tension. */
  stickyThreshold: number;
  wobblePhase: number;
}

export interface MergeStepConfig {
  dt: number;
  width: number;
  height: number;
  intensity: RainIntensity;
  maxDrops?: number;
}

const INTENSITY_CONFIG: Record<
  RainIntensity,
  { spawnPerSec: number; maxDrops: number; gravityScale: number }
> = {
  off: { spawnPerSec: 0, maxDrops: 0, gravityScale: 0 },
  light: { spawnPerSec: 4, maxDrops: 65, gravityScale: 0.85 },
  medium: { spawnPerSec: 10, maxDrops: 120, gravityScale: 1.0 },
  heavy: { spawnPerSec: 22, maxDrops: 190, gravityScale: 1.25 },
};

const FOG_ALPHA_MAP: Record<WindowFog, number> = {
  low: 0.16,
  medium: 0.30,
  high: 0.46,
};

const MIN_DROP_RADIUS = 1.6;
const MAX_DROP_RADIUS = 15.5;

export function createMergeDrop(
  x: number,
  y: number,
  r: number,
  rand: () => number = Math.random,
): MergeDrop {
  return {
    x,
    y,
    r: Math.max(MIN_DROP_RADIUS, Math.min(MAX_DROP_RADIUS, r)),
    vx: 0,
    vy: 0,
    trailDist: 0,
    stickyThreshold: 3.4 + rand() * 2.2,
    wobblePhase: rand() * Math.PI * 2,
  };
}

/**
 * Merges two colliding droplets conserving projected surface area:
 *   r_new = sqrt(r1^2 + r2^2)
 * Momentum and position are weighted by area so smaller beads pull gently into larger ones.
 */
export function coalesceDrops(a: MergeDrop, b: MergeDrop): MergeDrop {
  const areaA = a.r * a.r;
  const areaB = b.r * b.r;
  const totalArea = areaA + areaB;
  const mergedRadius = Math.min(MAX_DROP_RADIUS, Math.sqrt(totalArea));
  return {
    x: (a.x * areaA + b.x * areaB) / totalArea,
    y: (a.y * areaA + b.y * areaB) / totalArea,
    r: mergedRadius,
    vx: (a.vx * areaA + b.vx * areaB) / totalArea,
    vy: Math.max(a.vy, b.vy) * 1.04,
    trailDist: Math.max(a.trailDist, b.trailDist),
    stickyThreshold: Math.min(a.stickyThreshold, b.stickyThreshold),
    wobblePhase: a.wobblePhase,
  };
}

/**
 * Pure simulation step for discrete raindrop physics:
 * condensation spawning, surface-tension stalling, gravity acceleration,
 * pairwise collision merging, trailing micro-beads, and bounds pruning.
 */
export function stepMergeDrops(
  drops: MergeDrop[],
  cfg: MergeStepConfig,
  rand: () => number = Math.random,
): MergeDrop[] {
  const profile = INTENSITY_CONFIG[cfg.intensity];
  if (cfg.intensity === "off" || cfg.width <= 0 || cfg.height <= 0) {
    return [];
  }

  const dt = Math.max(0, Math.min(0.05, cfg.dt));
  const maxDrops = cfg.maxDrops ?? profile.maxDrops;
  const next: MergeDrop[] = drops.map((d) => ({ ...d }));

  // 1. Condense new droplets randomly across the glass pane
  const expectedSpawns = profile.spawnPerSec * dt;
  const wholeSpawns = Math.floor(expectedSpawns);
  const extraSpawn = rand() < expectedSpawns - wholeSpawns ? 1 : 0;
  const toSpawn = wholeSpawns + extraSpawn;
  for (let i = 0; i < toSpawn && next.length < maxDrops; i++) {
    const isHeavySeed = rand() < 0.14;
    const r = isHeavySeed ? 4.4 + rand() * 3.2 : 1.8 + rand() * 2.2;
    const x = rand() * cfg.width;
    const y = isHeavySeed ? rand() * (cfg.height * 0.45) : rand() * cfg.height;
    next.push(createMergeDrop(x, y, r, rand));
  }

  // 2. Integrate surface tension, gravity, lateral wobble & trailing micro-beads
  const spawnedTrails: MergeDrop[] = [];
  for (const d of next) {
    d.wobblePhase += dt * (2.5 + d.r * 0.25);
    if (d.r >= d.stickyThreshold) {
      const gravity = (18 + d.r * d.r * 2.1) * profile.gravityScale;
      d.vy = Math.min(260, d.vy + gravity * dt);
      // Slight friction jitter so droplets meander realistically down glass
      d.vx += Math.sin(d.wobblePhase) * (14 + d.r * 1.4) * dt;
      d.vx *= 0.88;
      if (rand() < 0.025) {
        d.vy *= 0.62;
      }
      const dy = d.vy * dt;
      d.x += d.vx * dt;
      d.y += dy;
      d.trailDist += Math.abs(dy);

      const trailSpacing = Math.max(12, d.r * 2.4);
      if (d.r >= 5.0 && d.trailDist >= trailSpacing && next.length + spawnedTrails.length < maxDrops) {
        d.trailDist = 0;
        const beadR = Math.max(MIN_DROP_RADIUS, Math.min(3.1, d.r * 0.26));
        spawnedTrails.push(
          createMergeDrop(
            d.x + (rand() - 0.5) * d.r * 0.6,
            d.y - d.r * 1.15,
            beadR,
            rand,
          ),
        );
        // Shed a tiny bit of mass into the trail bead
        d.r = Math.max(MIN_DROP_RADIUS, Math.sqrt(Math.max(1, d.r * d.r - beadR * beadR * 0.45)));
      }
    } else {
      // Static condensed micro-bead stays pinned until hit by a larger falling drop
      d.vx = 0;
      d.vy = 0;
    }
  }

  for (const trail of spawnedTrails) next.push(trail);

  // 3. Sweep-and-prune collision detection & area-conserving merging (sorted by x)
  next.sort((u, v) => u.x - v.x);
  const removed = new Uint8Array(next.length);
  for (let i = 0; i < next.length; i++) {
    if (removed[i]) continue;
    let a = next[i]!;
    const maxReach = a.r + MAX_DROP_RADIUS;
    for (let j = i + 1; j < next.length; j++) {
      if (removed[j]) continue;
      const b = next[j]!;
      const dx = b.x - a.x;
      if (dx > maxReach) break;
      const dy = a.y - b.y;
      const minDist = (a.r + b.r) * 0.88;
      if (dx * dx + dy * dy <= minDist * minDist) {
        a = coalesceDrops(a, b);
        next[i] = a;
        removed[j] = 1;
      }
    }
  }

  // 4. Filter merged & out-of-bounds droplets
  const alive: MergeDrop[] = [];
  for (let i = 0; i < next.length; i++) {
    if (removed[i]) continue;
    const d = next[i]!;
    if (d.y - d.r <= cfg.height + 24 && d.x + d.r >= -24 && d.x - d.r <= cfg.width + 24) {
      alive.push(d);
    }
  }
  return alive;
}

export class RaindropMergeEngine {
  private readonly doc: Document;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sharpCanvas: HTMLCanvasElement | null = null;
  private foggyCanvas: HTMLCanvasElement | null = null;
  private drops: MergeDrop[] = [];

  private active = false;
  private intensity: RainIntensity;
  private fog: WindowFog;
  private reducedMotion: boolean;
  private bgSrc: string | null = null;
  private bgFit: BackgroundFit = "cover";
  private bgDim = 0;
  private loadedImg: HTMLImageElement | null = null;
  private imageLoadToken = 0;

  private rafId = 0;
  private lastTs = 0;
  private lastDrawTs = 0;
  private width = 1280;
  private height = 720;
  private dpr = 1;
  private onResizeBound: () => void;

  constructor(
    doc: Document,
    active: boolean,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ) {
    this.doc = doc;
    this.active = active;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    this.onResizeBound = () => this.resize();
  }

  start(): boolean {
    if (typeof window === "undefined") return false;
    if (this.canvas?.isConnected && this.ctx) {
      this.syncLoop();
      return true;
    }
    this.canvas?.remove();
    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-raindrop-merge";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;";
    const glCanvas = this.doc.getElementById("edgeever-liquid-glass-rain-window");
    const customBg = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (glCanvas?.parentElement) {
      glCanvas.insertAdjacentElement("afterend", canvas);
    } else if (customBg?.parentElement) {
      customBg.insertAdjacentElement("afterend", canvas);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.remove();
      return false;
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.resize();
    this.seedInitialDrops();
    window.addEventListener("resize", this.onResizeBound, { passive: true });
    this.lastTs = performance.now();
    this.renderFrame();
    this.syncLoop();
    return true;
  }

  update(
    active: boolean,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ): void {
    const activated = active && !this.active;
    this.active = active;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;

    if (!this.ctx || !this.canvas) return;
    if (!active || intensity === "off") {
      this.clearCanvas();
      this.syncLoop();
      return;
    }
    if (activated && this.drops.length === 0) {
      this.seedInitialDrops();
    }
    this.renderFrame();
    this.syncLoop();
  }

  setBackgroundImage(src: string | null, fit: BackgroundFit, dim: number): void {
    const srcChanged = src !== this.bgSrc;
    const fitChanged = fit !== this.bgFit;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = Math.max(0, Math.min(0.65, dim / 100));

    if (!src) {
      this.imageLoadToken++;
      this.loadedImg = null;
      this.sharpCanvas = null;
      this.foggyCanvas = null;
      if (this.active) this.renderFrame();
      return;
    }

    if (!srcChanged && fitChanged && this.loadedImg) {
      this.rebuildBackdropCaches();
      if (this.active) this.renderFrame();
      return;
    }

    if (!srcChanged) {
      if (this.active) this.renderFrame();
      return;
    }

    const token = ++this.imageLoadToken;
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = img;
      this.rebuildBackdropCaches();
      if (this.active) this.renderFrame();
    };
    img.onerror = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = null;
      this.sharpCanvas = null;
      this.foggyCanvas = null;
      if (this.active) this.renderFrame();
    };
    img.src = src;
  }

  resume(): void {
    if (typeof window === "undefined") return;
    if (!this.canvas || !this.canvas.isConnected) {
      this.start();
      return;
    }
    this.resize(false);
    this.syncLoop();
  }

  private seedInitialDrops(): void {
    if (this.intensity === "off") {
      this.drops = [];
      return;
    }
    const target = Math.min(55, INTENSITY_CONFIG[this.intensity].maxDrops);
    const list: MergeDrop[] = [];
    for (let i = 0; i < target; i++) {
      const r = i % 6 === 0 ? 4.8 + Math.random() * 3.0 : 1.9 + Math.random() * 2.4;
      list.push(createMergeDrop(Math.random() * this.width, Math.random() * this.height, r));
    }
    this.drops = list;
  }

  private rebuildBackdropCaches(): void {
    if (!this.loadedImg || !this.canvas) return;
    try {
      const tw = Math.max(320, Math.min(960, Math.round(this.width)));
      const th = Math.max(200, Math.round((tw * this.height) / Math.max(1, this.width)));

      const sharp = this.doc.createElement("canvas");
      sharp.width = tw;
      sharp.height = th;
      const sCtx = sharp.getContext("2d");
      if (!sCtx) return;

      const iw = this.loadedImg.naturalWidth || this.loadedImg.width || tw;
      const ih = this.loadedImg.naturalHeight || this.loadedImg.height || th;
      const scale =
        this.bgFit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (tw - dw) * 0.5;
      const dy = (th - dh) * 0.5;

      sCtx.clearRect(0, 0, tw, th);
      sCtx.drawImage(this.loadedImg, dx, dy, dw, dh);

      const foggy = this.doc.createElement("canvas");
      foggy.width = tw;
      foggy.height = th;
      const fCtx = foggy.getContext("2d");
      if (fCtx) {
        fCtx.filter = "blur(8px)";
        fCtx.drawImage(sharp, -12, -12, tw + 24, th + 24);
        fCtx.filter = "none";
      }

      this.sharpCanvas = sharp;
      this.foggyCanvas = foggy;
    } catch {
      this.sharpCanvas = null;
      this.foggyCanvas = null;
    }
  }

  private resize(forceRedraw = true): void {
    if (!this.canvas || !this.ctx) return;
    const nextW = Math.max(320, window.innerWidth || 1280);
    const nextH = Math.max(240, window.innerHeight || 720);
    const nextDpr = Math.min(1.5, window.devicePixelRatio || 1);
    const changed =
      this.width !== nextW || this.height !== nextH || this.dpr !== nextDpr;
    if (!changed) {
      if (forceRedraw && this.active) this.renderFrame();
      return;
    }
    this.width = nextW;
    this.height = nextH;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextW * nextDpr);
    this.canvas.height = Math.round(nextH * nextDpr);
    this.ctx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);
    if (this.loadedImg) this.rebuildBackdropCaches();
    if (this.active) this.renderFrame();
  }

  private isAnimated(): boolean {
    return (
      this.active &&
      this.intensity !== "off" &&
      !this.reducedMotion &&
      this.doc.visibilityState !== "hidden"
    );
  }

  private syncLoop(): void {
    if (!this.isAnimated()) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      return;
    }
    if (!this.rafId && this.canvas && this.ctx) {
      this.lastTs = performance.now();
      this.loop();
    }
  }

  private loop(): void {
    const tick = (now: number) => {
      if (!this.canvas || !this.ctx || !this.isAnimated()) {
        this.rafId = 0;
        return;
      }
      // Cap Canvas 2D merge loop to ~30fps to cut GC & CPU churn on high-refresh screens
      if (now - this.lastDrawTs >= 33) {
        const dt = Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000));
        this.lastTs = now;
        this.lastDrawTs = now;
        this.drops = stepMergeDrops(this.drops, {
          dt,
          width: this.width,
          height: this.height,
          intensity: this.intensity,
        });
        this.renderFrame();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private clearCanvas(): void {
    if (!this.ctx || !this.canvas) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  private traceDropPath(ctx: CanvasRenderingContext2D, d: MergeDrop): void {
    const stretch = d.r >= d.stickyThreshold ? 1.0 + Math.min(0.32, d.vy / 520) : 1.02;
    const rx = d.r * (1 / Math.sqrt(stretch));
    const ry = d.r * stretch;
    ctx.beginPath();
    ctx.ellipse(d.x, d.y, rx, ry, 0, 0, Math.PI * 2);
  }

  private renderFrame(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.clearCanvas();
    if (!this.active || this.intensity === "off") return;

    const isDark = this.doc.documentElement.classList.contains("dark");
    const hasBackdrop = Boolean(this.sharpCanvas);

    // Subtle mist veil over imported background so raindrops carve crisp clear lenses
    if (hasBackdrop && this.foggyCanvas) {
      ctx.save();
      ctx.globalAlpha = FOG_ALPHA_MAP[this.fog];
      ctx.drawImage(this.foggyCanvas, 0, 0, this.width, this.height);
      ctx.restore();
    }

    for (const d of this.drops) {
      // Soft contact shadow directly underneath each water bead
      ctx.save();
      ctx.fillStyle = isDark ? "rgba(0, 0, 0, 0.34)" : "rgba(28, 38, 48, 0.16)";
      ctx.beginPath();
      ctx.ellipse(d.x + d.r * 0.10, d.y + d.r * 0.24, d.r * 0.96, d.r * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Clip droplet body for convex inverted image refraction or pure optical transparency
      ctx.save();
      this.traceDropPath(ctx, d);
      ctx.clip();

      if (hasBackdrop && this.sharpCanvas) {
        const sx = (d.x / this.width) * this.sharpCanvas.width;
        const sy = (d.y / this.height) * this.sharpCanvas.height;
        const sampleR = Math.max(4, d.r * 1.45);
        // Invert & slightly magnify backdrop inside droplet like a real convex water lens
        ctx.translate(d.x, d.y);
        ctx.scale(-1, -1);
        ctx.drawImage(
          this.sharpCanvas,
          sx - sampleR,
          sy - sampleR,
          sampleR * 2,
          sampleR * 2,
          -d.r * 1.25,
          -d.r * 1.25,
          d.r * 2.5,
          d.r * 2.5,
        );
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        if (this.bgDim > 0) {
          ctx.fillStyle = `rgba(0, 0, 0, ${(this.bgDim * 0.72).toFixed(2)})`;
          ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
        }
      } else {
        // Pure transparent water-bead gradient when no custom image is loaded
        const bodyGrad = ctx.createRadialGradient(
          d.x - d.r * 0.30,
          d.y - d.r * 0.34,
          d.r * 0.1,
          d.x,
          d.y,
          d.r * 1.15,
        );
        if (isDark) {
          bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.24)");
          bodyGrad.addColorStop(0.55, "rgba(210, 224, 238, 0.08)");
          bodyGrad.addColorStop(1, "rgba(8, 12, 18, 0.36)");
        } else {
          bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.72)");
          bodyGrad.addColorStop(0.58, "rgba(215, 226, 236, 0.14)");
          bodyGrad.addColorStop(1, "rgba(42, 56, 70, 0.26)");
        }
        ctx.fillStyle = bodyGrad;
        ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
      }

      // Bottom internal caustic glow
      const caustic = ctx.createRadialGradient(
        d.x + d.r * 0.14,
        d.y + d.r * 0.45,
        0,
        d.x + d.r * 0.14,
        d.y + d.r * 0.45,
        d.r * 0.75,
      );
      caustic.addColorStop(0, isDark ? "rgba(240, 248, 255, 0.36)" : "rgba(255, 255, 255, 0.62)");
      caustic.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = caustic;
      ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
      ctx.restore();

      // Crisp specular highlight at top-left & delicate glass rim
      ctx.save();
      this.traceDropPath(ctx, d);
      ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.68)";
      ctx.lineWidth = Math.max(0.6, Math.min(1.2, d.r * 0.12));
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.90)";
      ctx.beginPath();
      ctx.ellipse(d.x - d.r * 0.30, d.y - d.r * 0.32, d.r * 0.24, d.r * 0.14, -0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  dispose(): void {
    this.imageLoadToken++;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResizeBound);
    }
    this.drops = [];
    this.loadedImg = null;
    this.sharpCanvas = null;
    this.foggyCanvas = null;
    this.ctx = null;
    this.canvas?.remove();
    this.canvas = null;
  }
}

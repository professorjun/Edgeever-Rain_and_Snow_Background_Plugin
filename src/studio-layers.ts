import { getObjectPresetDataUrl, OBJECT_WIDGET_SIZE_PX } from "./canvas-presets";
import { mountFluidEngine } from "./fluid-engine";
import { clamp } from "./optics";
import type {
  CustomObjectAsset,
  LiquidGlassSettings,
  MountedEffectHandle,
  ObjectEffectId,
} from "./types";
import { mountWaveEngine } from "./wave-engine";
import { mountWebGpuObjectEngine } from "./webgpu-object-engine";

const PHYSICS_ROOT_ID = "edgeever-liquid-glass-physics-layer";
const WIDGET_ROOT_ID = "edgeever-liquid-glass-webgpu-widget";

function resolveThemeDark(doc: Document): boolean {
  const html = doc.documentElement;
  const appearance = html.getAttribute("data-ee-lg-appearance");
  if (appearance === "dark") return true;
  if (appearance === "light") return false;
  return html.classList.contains("dark");
}

/**
 * Fullscreen Ping-Pong FBO pointer trail layer (7-Pass Sumi-e Navier-Stokes Fluid &
 * 2D Wave Equation Ripples). Both trails run on independent transparent canvases so
 * they can be enabled simultaneously and stacked over rain/snow backdrops.
 */
export class PhysicsAtmosphereController {
  private readonly doc: Document;
  private root: HTMLDivElement | null = null;
  private waveCanvas: HTMLCanvasElement | null = null;
  private waveHandle: MountedEffectHandle | null = null;
  private fluidCanvas: HTMLCanvasElement | null = null;
  private fluidHandle: MountedEffectHandle | null = null;
  private paused = false;
  private lastSettings: LiquidGlassSettings | null = null;
  private lastReducedMotion = false;
  private resizeHandler: (() => void) | null = null;

  constructor(doc: Document) {
    this.doc = doc;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.teardownEngines();
    } else if (this.lastSettings) {
      this.update(this.lastSettings, this.lastReducedMotion);
    }
  }

  resume(): void {
    this.setPaused(false);
    this.waveHandle?.resize?.();
    this.fluidHandle?.resize?.();
  }

  triggerBurst(): void {
    this.waveHandle?.triggerAction?.(0.5, 0.5);
    this.fluidHandle?.triggerAction?.(0.5, 0.5);
  }

  update(settings: LiquidGlassSettings, reducedMotion: boolean): void {
    this.lastSettings = settings;
    this.lastReducedMotion = reducedMotion;
    const wantFluid = settings.pointerFluid && !reducedMotion && !this.paused;
    const wantWave = settings.pointerWave && !reducedMotion && !this.paused;
    const anyDesired = settings.pointerFluid || settings.pointerWave;

    if (!wantFluid && !wantWave) {
      this.teardownEngines();
      if (!anyDesired) {
        this.root?.remove();
        this.root = null;
      }
      return;
    }

    const dark = resolveThemeDark(this.doc);
    const opacity = clamp(Math.round(settings.physicsOpacity), 10, 100) / 100;

    if (!this.root?.isConnected) {
      const root = this.doc.createElement("div");
      root.id = PHYSICS_ROOT_ID;
      root.setAttribute("aria-hidden", "true");
      (this.doc.body ?? this.doc.documentElement).appendChild(root);
      this.root = root;
    }

    if (this.root) {
      this.root.style.cssText = [
        "position:fixed",
        "inset:0",
        "width:100vw",
        "height:100vh",
        "pointer-events:none",
        "overflow:hidden",
        "z-index:35",
        `opacity:${opacity.toFixed(3)}`,
      ].join(";");
    }

    if (wantWave) {
      if (this.waveHandle) {
        this.waveHandle.updateOptions?.({
          intensity: settings.physicsIntensity,
          isDark: dark,
        });
      } else if (this.root) {
        this.waveCanvas?.remove();
        const freshWave = this.doc.createElement("canvas");
        freshWave.dataset.eeLgTrail = "wave";
        freshWave.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:1;";
        this.root.appendChild(freshWave);
        const handle = mountWaveEngine(freshWave, {
          intensity: settings.physicsIntensity,
          isDark: dark,
        });
        if (handle) {
          this.waveCanvas = freshWave;
          this.waveHandle = handle;
        } else {
          freshWave.remove();
          this.waveCanvas = null;
        }
      }
    } else {
      this.teardownWave();
    }

    if (wantFluid) {
      if (this.fluidHandle) {
        this.fluidHandle.updateOptions?.({
          palette: settings.fluidPalette,
          intensity: settings.physicsIntensity,
          isDark: dark,
        });
      } else if (this.root) {
        this.fluidCanvas?.remove();
        const freshFluid = this.doc.createElement("canvas");
        freshFluid.dataset.eeLgTrail = "fluid";
        freshFluid.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:2;";
        this.root.appendChild(freshFluid);
        const handle = mountFluidEngine(freshFluid, {
          palette: settings.fluidPalette,
          intensity: settings.physicsIntensity,
          isDark: dark,
        });
        if (handle) {
          this.fluidCanvas = freshFluid;
          this.fluidHandle = handle;
        } else {
          freshFluid.remove();
          this.fluidCanvas = null;
        }
      }
    } else {
      this.teardownFluid();
    }

    if (!this.resizeHandler && typeof window !== "undefined") {
      this.resizeHandler = () => {
        this.waveHandle?.resize?.();
        this.fluidHandle?.resize?.();
      };
      window.addEventListener("resize", this.resizeHandler, { passive: true });
    }
  }

  private teardownWave(): void {
    this.waveHandle?.destroy();
    this.waveHandle = null;
    this.waveCanvas?.remove();
    this.waveCanvas = null;
  }

  private teardownFluid(): void {
    this.fluidHandle?.destroy();
    this.fluidHandle = null;
    this.fluidCanvas?.remove();
    this.fluidCanvas = null;
  }

  private teardownEngines(): void {
    this.teardownWave();
    this.teardownFluid();
  }

  dispose(): void {
    if (this.resizeHandler && typeof window !== "undefined") {
      window.removeEventListener("resize", this.resizeHandler);
      this.resizeHandler = null;
    }
    this.teardownEngines();
    this.root?.remove();
    this.root = null;
    this.lastSettings = null;
  }
}

/**
 * Draggable floating WebGPU/TSL 3D corner widget coexisting with Liquid Glass.
 */
export class FloatingWebGpuWidgetController {
  private readonly doc: Document;
  private readonly onCloseRequested: () => void;
  private readonly onOpenStudioRequested: () => void;
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private handle: MountedEffectHandle | null = null;
  private activeKey = "";
  private paused = false;
  private lastSettings: LiquidGlassSettings | null = null;
  private customAsset: CustomObjectAsset | null = null;
  private dragCleanup: (() => void) | null = null;

  constructor(
    doc: Document,
    callbacks: { onCloseRequested: () => void; onOpenStudioRequested: () => void },
  ) {
    this.doc = doc;
    this.onCloseRequested = callbacks.onCloseRequested;
    this.onOpenStudioRequested = callbacks.onOpenStudioRequested;
  }

  setCustomAsset(asset: CustomObjectAsset | null): void {
    this.customAsset = asset;
    if (this.lastSettings) this.update(this.lastSettings);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.handle?.destroy();
      this.handle = null;
      this.activeKey = "";
    } else if (this.lastSettings) {
      this.update(this.lastSettings);
    }
  }

  resize(): void {
    this.clampPositionToViewport();
    this.handle?.resize?.();
  }

  private clampPositionToViewport(): void {
    if (!this.root || typeof window === "undefined") return;
    if (!this.root.style.left || this.root.style.left === "auto") return;
    const curLeft = Number.parseFloat(this.root.style.left);
    const curTop = Number.parseFloat(this.root.style.top);
    if (!Number.isFinite(curLeft) || !Number.isFinite(curTop)) return;
    const maxLeft = Math.max(8, window.innerWidth - this.root.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - this.root.offsetHeight - 8);
    this.root.style.left = `${clamp(curLeft, 8, maxLeft)}px`;
    this.root.style.top = `${clamp(curTop, 8, maxTop)}px`;
  }

  update(settings: LiquidGlassSettings): void {
    this.lastSettings = settings;
    const effect = settings.objectWidgetEffect;
    if (effect === "off" || this.paused) {
      this.handle?.destroy();
      this.handle = null;
      this.activeKey = "";
      if (effect === "off") {
        this.dragCleanup?.();
        this.dragCleanup = null;
        this.root?.remove();
        this.root = null;
        this.canvas = null;
      }
      return;
    }

    const dark = resolveThemeDark(this.doc);
    const sizePx = OBJECT_WIDGET_SIZE_PX[settings.objectWidgetSize] ?? 220;
    const src = this.customAsset?.src || getObjectPresetDataUrl(settings.objectWidgetPreset);
    const nextKey = `${effect}|${settings.inkBlueprintStyle}|${src}|${dark ? "d" : "l"}`;

    if (!this.root?.isConnected) {
      const root = this.doc.createElement("div");
      root.id = WIDGET_ROOT_ID;
      root.className = "ee-lg-webgpu-widget";
      root.setAttribute("role", "region");
      root.setAttribute("aria-label", "WebGPU 3D 悬浮挂件");

      const bar = this.doc.createElement("div");
      bar.className = "ee-lg-webgpu-widget__bar";
      bar.innerHTML = `
        <span class="ee-lg-webgpu-widget__drag" title="拖动挂件位置">⠿ WebGPU 3D</span>
        <div class="ee-lg-webgpu-widget__actions">
          <button type="button" data-action="studio" aria-label="在光学工坊中编辑 3D 挂件" title="编辑">工坊</button>
          <button type="button" data-action="close" aria-label="关闭 3D 悬浮挂件" title="关闭">×</button>
        </div>
      `;

      bar.querySelector('[data-action="studio"]')?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onOpenStudioRequested();
      });
      bar.querySelector('[data-action="close"]')?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onCloseRequested();
      });

      root.append(bar);
      (this.doc.body ?? this.doc.documentElement).appendChild(root);
      this.root = root;
      this.attachDrag(root, bar);
    }

    if (this.root) {
      this.root.style.width = `${sizePx}px`;
      this.root.style.height = `${sizePx + 32}px`;
      this.clampPositionToViewport();
    }

    if (nextKey !== this.activeKey && this.root) {
      this.handle?.destroy();
      this.handle = null;
      this.canvas?.remove();
      const freshCanvas = this.doc.createElement("canvas");
      freshCanvas.className = "ee-lg-webgpu-widget__canvas";
      freshCanvas.setAttribute("aria-label", "交互式 WebGPU 3D 渲染画布");
      this.root.appendChild(freshCanvas);
      this.canvas = freshCanvas;

      this.handle = mountWebGpuObjectEngine(effect as ObjectEffectId, freshCanvas, src, {
        autoRotate: true,
        isDark: dark,
        inkStyle: settings.inkBlueprintStyle,
      });
      this.activeKey = nextKey;
    } else {
      this.handle?.resize?.();
    }
  }

  private attachDrag(root: HTMLDivElement, handleEl: HTMLElement): void {
    this.dragCleanup?.();
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const onDown = (ev: PointerEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("button")) return;
      dragging = true;
      const rect = root.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = ev.clientX;
      startY = ev.clientY;
      root.style.right = "auto";
      root.style.bottom = "auto";
      root.style.left = `${origLeft}px`;
      root.style.top = `${origTop}px`;
      handleEl.setPointerCapture?.(ev.pointerId);
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragging) return;
      const maxLeft = Math.max(8, (window.innerWidth || 1200) - root.offsetWidth - 8);
      const maxTop = Math.max(8, (window.innerHeight || 800) - root.offsetHeight - 8);
      root.style.left = `${clamp(origLeft + (ev.clientX - startX), 8, maxLeft)}px`;
      root.style.top = `${clamp(origTop + (ev.clientY - startY), 8, maxTop)}px`;
    };

    const onUp = () => {
      dragging = false;
    };

    const onResize = () => {
      this.clampPositionToViewport();
      this.handle?.resize?.();
    };

    handleEl.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    this.dragCleanup = () => {
      handleEl.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("resize", onResize);
    };
  }

  dispose(): void {
    this.handle?.destroy();
    this.handle = null;
    this.activeKey = "";
    this.dragCleanup?.();
    this.dragCleanup = null;
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.lastSettings = null;
  }
}

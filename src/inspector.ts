/**
 * Optical Studio ("液态玻璃 · 光学与 WebGPU 工坊").
 * Monochrome, pure-glass studio integrating transparency clarity, 5-way window
 * atmosphere (Rain / Snow / Sumi-e Fluid / Wave Ripples), background import,
 * and 5 WebGPU/TSL 3D floating widgets.
 */

import { mountBackgroundImportDialog } from "./background-dialog";
import {
  FLUID_PALETTE_LABELS,
  getObjectPresetDataUrl,
  INK_STYLE_LABELS,
  OBJECT_EFFECTS,
  OBJECT_PRESET_LABELS,
} from "./canvas-presets";
import type { EdgeEverGlassEnhancer } from "./enhancer";
import { clamp } from "./optics";
import {
  CLARITY_OPACITY_PRESETS,
  TEXT_BG_OPACITY_PRESETS,
  type AtmosphereEffect,
  type CustomBackgroundConfig,
  type CustomObjectAsset,
  type FluidPalette,
  type GlassClarity,
  type InkBlueprintStyle,
  type LiquidGlassSettings,
  type MountedEffectHandle,
  type ObjectEffectId,
  type ObjectPresetKey,
  type ObjectWidgetSize,
  type OverlayIntensity,
  type PluginContext,
  type SurfaceMode,
} from "./types";
import { mountWebGpuObjectEngine } from "./webgpu-object-engine";

export interface InspectorDeps {
  context: PluginContext;
  enhancer: EdgeEverGlassEnhancer;
  getSettings: () => LiquidGlassSettings;
  getBackground: () => CustomBackgroundConfig;
  getCustomObjectAsset?: () => CustomObjectAsset | null;
  onPreviewSettings?: (patch: Partial<LiquidGlassSettings>) => void;
  onPatchSettings: (patch: Partial<LiquidGlassSettings>) => Promise<void>;
  onPreviewOpacity: (opacity: number) => void;
  onPreviewNoteTextBgOpacity?: (opacity: number) => void;
  onOpenBackgroundWindow: () => void;
  onUpdateBackground?: (next: CustomBackgroundConfig) => Promise<void>;
  onPreviewBackground?: (next: CustomBackgroundConfig) => void;
  onSelectCustomObjectAsset?: (asset: CustomObjectAsset | null) => Promise<void>;
  onTriggerPhysicsBurst?: () => void;
  onTriggerScan: (target: HTMLElement | null) => void;
  subscribe?: (onUpdate: () => void) => () => void;
  initialTab?: "appearance" | "background" | "webgpu";
}

const TABS = [
  { id: "notes", label: "笔记" },
  { id: "search", label: "检索" },
  { id: "graph", label: "导图" },
  { id: "glass", label: "玻璃" },
];

const ATMOSPHERE_OPTIONS: Array<{ value: AtmosphereEffect; label: string }> = [
  { value: "off", label: "关闭" },
  { value: "rain", label: "玻璃雨滴" },
  { value: "snow", label: "柔和飘雪" },
];

const CLARITY_OPTIONS: Array<{ value: GlassClarity; label: string }> = [
  { value: "ultra-clear", label: "全透 0%" },
  { value: "crystal", label: "纯净水晶" },
  { value: "balanced", label: "柔雾护眼" },
];

const TEXT_BG_OPTIONS: Array<{ value: keyof typeof TEXT_BG_OPACITY_PRESETS; label: string }> = [
  { value: "clear", label: "无底 0%" },
  { value: "veil", label: "轻纱 35%" },
  { value: "paper", label: "护眼 70%" },
];

const INTENSITY_OPTIONS: Array<{ value: OverlayIntensity; label: string }> = [
  { value: "subtle", label: "轻柔" },
  { value: "balanced", label: "均衡" },
  { value: "vivid", label: "浓郁" },
];

const SIZE_OPTIONS: Array<{ value: ObjectWidgetSize; label: string }> = [
  { value: "sm", label: "小 (160px)" },
  { value: "md", label: "中 (220px)" },
  { value: "lg", label: "大 (300px)" },
];

export function mountOpticalInspector(container: HTMLElement, deps: InspectorDeps): () => void {
  let current = deps.getSettings();
  let previewMode: SurfaceMode = current.surfaceMode;
  let stageTone: "dark" | "light" = document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
  let activeIndex = 0;
  let selectedObjectId: ObjectEffectId =
    current.objectWidgetEffect !== "off" ? current.objectWidgetEffect : "compute-particles";
  let objectHandle: MountedEffectHandle | null = null;
  let pendingTimer = 0;
  let mountSeq = 0;
  let webgpuResizeObs: ResizeObserver | null = null;
  let disposed = false;

  container.classList.add("ee-lg-inspector-root");
  container.innerHTML = `
    <div class="ee-lg-inspector">
      <header class="ee-lg-inspector__header">
        <div>
          <h2 class="ee-lg-inspector__title">液态玻璃 · 光学与 WebGPU 工坊</h2>
          <p class="ee-lg-inspector__subtitle">
            0%–85% 无色玻璃透明调节、雨雪 / 7-Pass 水墨流体 / 干涉水波氛围，以及 5 种 WebGPU/TSL 3D 挂件。
          </p>
        </div>
        <div class="ee-lg-inspector__badges" data-role="badges"></div>
      </header>

      <div class="ee-lg-studio-tabs" role="tablist" aria-label="液态玻璃设置分页">
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="appearance" aria-selected="true">外观与氛围</button>
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="background" aria-selected="false">背景图片</button>
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="webgpu" aria-selected="false">WebGPU 3D 挂件 (5)</button>
      </div>

      <div data-studio-pane="appearance">
        <div class="ee-lg-inspector__toolbar">
          <div class="ee-lg-control-row">
            <span class="ee-lg-control-label">窗景特效</span>
            <div class="ee-lg-seg" role="group" aria-label="窗景氛围特效三选一">
              ${ATMOSPHERE_OPTIONS.map(
                (o) =>
                  `<button type="button" class="ee-lg-seg__btn" data-atmosphere-pick="${o.value}">${o.label}</button>`,
              ).join("")}
            </div>
            <button type="button" class="ee-lg-btn-solid" data-action="open-bg-window">
              背景图片…
            </button>
            <span class="ee-lg-slider-hint" data-role="bg-status"></span>
          </div>

          <div class="ee-lg-control-row">
            <span class="ee-lg-control-label">鼠标指针拖影</span>
            <div class="ee-lg-seg" role="group" aria-label="鼠标指针拖影多选开关">
              <button type="button" class="ee-lg-seg__btn" data-pointer-toggle="fluid" aria-pressed="false">水墨流体</button>
              <button type="button" class="ee-lg-seg__btn" data-pointer-toggle="wave" aria-pressed="false">干涉水波</button>
            </div>
            <button type="button" class="ee-lg-btn-solid" data-action="physics-burst" hidden>
              泼墨 / 落水滴
            </button>
            <span class="ee-lg-slider-hint">可同时开启，支持与雨雪叠加</span>
          </div>

          <div class="ee-lg-physics-bar" data-role="physics-controls" hidden>
            <div class="ee-lg-control-row" data-role="fluid-palette-row">
              <span class="ee-lg-control-label">水墨配色</span>
              <div class="ee-lg-seg" role="group" aria-label="流体配色主题">
                ${(Object.keys(FLUID_PALETTE_LABELS) as FluidPalette[])
                  .map(
                    (k) =>
                      `<button type="button" class="ee-lg-seg__btn" data-fluid-palette="${k}">${FLUID_PALETTE_LABELS[k]}</button>`,
                  )
                  .join("")}
              </div>
            </div>
            <div class="ee-lg-control-row ee-lg-slider-row">
              <label class="ee-lg-control-label" for="ee-lg-physics-opacity">拖影浓度</label>
              <div class="ee-lg-slider-wrap">
                <input
                  id="ee-lg-physics-opacity"
                  type="range"
                  class="ee-lg-slider"
                  min="10"
                  max="100"
                  step="2"
                  value="${current.physicsOpacity}"
                  aria-label="调节鼠标指针拖影不透明度"
                />
                <output class="ee-lg-slider-value" data-role="physics-opacity-val">${current.physicsOpacity}%</output>
              </div>
              <div class="ee-lg-seg" role="group" aria-label="鼠标指针拖影强度">
                ${INTENSITY_OPTIONS.map(
                  (o) =>
                    `<button type="button" class="ee-lg-seg__btn" data-physics-intensity="${o.value}">${o.label}</button>`,
                ).join("")}
              </div>
            </div>
          </div>

          <div class="ee-lg-control-row ee-lg-slider-row">
            <label class="ee-lg-control-label" for="ee-lg-opacity-range">透明浓度</label>
            <div class="ee-lg-slider-wrap">
              <span class="ee-lg-slider-hint">全透 0%</span>
              <input
                id="ee-lg-opacity-range"
                type="range"
                class="ee-lg-slider"
                min="0"
                max="85"
                step="1"
                value="${current.glassOpacity}"
                aria-label="调节玻璃面板透明度百分比（0% 为全透明）"
              />
              <span class="ee-lg-slider-hint">柔雾</span>
              <output class="ee-lg-slider-value" data-role="opacity-value">${current.glassOpacity}%</output>
            </div>
            <div class="ee-lg-seg" role="group" aria-label="玻璃透明快捷预设">
              ${CLARITY_OPTIONS.map(
                (o) => `<button type="button" class="ee-lg-seg__btn" data-clarity-pick="${o.value}">${o.label}</button>`,
              ).join("")}
            </div>
          </div>

          <div class="ee-lg-control-row ee-lg-slider-row">
            <label class="ee-lg-control-label" for="ee-lg-text-bg-opacity-range">文字背景</label>
            <div class="ee-lg-slider-wrap">
              <span class="ee-lg-slider-hint">无底 0%</span>
              <input
                id="ee-lg-text-bg-opacity-range"
                type="range"
                class="ee-lg-slider"
                min="0"
                max="90"
                step="1"
                value="${current.noteTextBgOpacity}"
                aria-label="调节笔记文字背景透明度百分比（0% 为无底全透明）"
              />
              <span class="ee-lg-slider-hint">护眼实底</span>
              <output class="ee-lg-slider-value" data-role="text-bg-opacity-value">${current.noteTextBgOpacity}%</output>
            </div>
            <div class="ee-lg-seg" role="group" aria-label="笔记文字背景快捷预设">
              ${TEXT_BG_OPTIONS.map(
                (o) => `<button type="button" class="ee-lg-seg__btn" data-text-bg-pick="${o.value}">${o.label}</button>`,
              ).join("")}
            </div>
          </div>

          <details class="ee-lg-advanced">
            <summary>高级光学调试（开发预览）</summary>
            <div class="ee-lg-control-row">
              <span class="ee-lg-control-label">光学对比</span>
              <div class="ee-lg-seg" role="group" aria-label="同位置折射对比">
                <button type="button" class="ee-lg-seg__btn" data-action="mode-clear">清透折射（SVG）</button>
                <button type="button" class="ee-lg-seg__btn" data-action="mode-frosted">校准磨砂（降级）</button>
              </div>
              <div class="ee-lg-seg" role="group" aria-label="测试底片明暗">
                <button type="button" class="ee-lg-seg__btn" data-action="stage-dark">暗夜网格</button>
                <button type="button" class="ee-lg-seg__btn" data-action="stage-light">阴雨银灰网格</button>
              </div>
            </div>
            <section class="ee-lg-stage" data-scene="${stageTone}" aria-label="无色液态玻璃折射验证画布">
              <div class="ee-lg-stage__backdrop" aria-hidden="true"></div>
              <div class="ee-lg-stage__top">
                <div class="ee-lg-demo-search" data-ee-lg-surface="search">
                  <span aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    class="ee-lg-demo-search__input"
                    placeholder="检验纯净无色胶囊搜索框与焦点环…"
                    aria-label="液态玻璃搜索框验收输入"
                  />
                </div>
                <button type="button" class="ee-lg-demo-btn" data-ee-lg-surface="clear-button" data-action="run-scan">
                  银白光学扫面
                </button>
              </div>
              <div class="ee-lg-stage__dock">
                <nav
                  class="ee-lg-demo-bar"
                  data-ee-lg-surface="clear-bar"
                  role="tablist"
                  aria-label="可拖动液态玻璃胶囊底栏"
                >
                  <div class="ee-lg-demo-bar__thumb" aria-hidden="true"></div>
                  ${TABS.map(
                    (tab, idx) => `
                    <button
                      type="button"
                      role="tab"
                      class="ee-lg-demo-bar__tab"
                      data-tab-index="${idx}"
                      aria-selected="${idx === 0 ? "true" : "false"}"
                      tabindex="${idx === 0 ? "0" : "-1"}"
                    >${tab.label}</button>
                  `,
                  ).join("")}
                </nav>
              </div>
            </section>
          </details>
        </div>
      </div>

      <div data-studio-pane="background" hidden></div>

      <div data-studio-pane="webgpu" hidden>
        <div class="ee-lg-webgpu-pane">
          <div class="ee-lg-webgpu-list" role="group" aria-label="5 种 WebGPU 3D 渲染器">
            ${OBJECT_EFFECTS.map(
              (ef) => `
              <button type="button" class="ee-lg-webgpu-item" data-webgpu-id="${ef.id}" aria-pressed="false">
                <strong>${ef.zhName}</strong>
                <span>${ef.techBadge}</span>
              </button>`,
            ).join("")}
          </div>
          <div class="ee-lg-webgpu-stage-col">
            <div class="ee-lg-webgpu-head">
              <div>
                <strong data-role="webgpu-title">GPU 粒子雕塑</strong>
                <p class="ee-lg-slider-hint" data-role="webgpu-desc"></p>
              </div>
              <div class="ee-lg-webgpu-actions">
                <button type="button" class="ee-lg-btn-solid" data-action="pin-webgpu">钉到右下角</button>
                <button type="button" class="ee-lg-seg__btn" data-action="unpin-webgpu">关闭挂件</button>
              </div>
            </div>
            <div class="ee-lg-webgpu-stage" data-role="webgpu-stage"></div>
            <div class="ee-lg-control-row" data-role="ink-style-row" hidden>
              <span class="ee-lg-control-label">子风格</span>
              <div class="ee-lg-seg" role="group" aria-label="MRT 版画蓝图子风格">
                ${(Object.keys(INK_STYLE_LABELS) as InkBlueprintStyle[])
                  .map(
                    (k) =>
                      `<button type="button" class="ee-lg-seg__btn" data-ink-style="${k}">${INK_STYLE_LABELS[k]}</button>`,
                  )
                  .join("")}
              </div>
            </div>
            <div class="ee-lg-control-row">
              <div class="ee-lg-seg" role="group" aria-label="内置矢量图形">
                ${(Object.keys(OBJECT_PRESET_LABELS) as ObjectPresetKey[])
                  .map(
                    (k) =>
                      `<button type="button" class="ee-lg-seg__btn" data-object-preset="${k}">${OBJECT_PRESET_LABELS[k]}</button>`,
                  )
                  .join("")}
              </div>
              <label class="ee-lg-btn-solid ee-lg-file-label">
                上传 SVG / 图片 / GLB
                <input type="file" class="ee-lg-sr-only" accept=".glb,.gltf,.svg,.png,.jpg,.jpeg,.webp,.gif" data-role="webgpu-file" />
              </label>
              <button type="button" class="ee-lg-seg__btn" data-action="clear-webgpu-asset" hidden>
                恢复内置
              </button>
              <div class="ee-lg-seg" role="group" aria-label="悬浮挂件尺寸">
                ${SIZE_OPTIONS.map(
                  (s) => `<button type="button" class="ee-lg-seg__btn" data-widget-size="${s.value}">${s.label}</button>`,
                ).join("")}
              </div>
            </div>
            <p class="ee-lg-slider-hint" data-role="webgpu-asset-status"></p>
          </div>
        </div>
      </div>
    </div>
  `;

  const badgesEl = container.querySelector<HTMLElement>('[data-role="badges"]')!;
  const bgStatusEl = container.querySelector<HTMLElement>('[data-role="bg-status"]')!;
  const physicsControlsEl = container.querySelector<HTMLElement>('[data-role="physics-controls"]')!;
  const fluidPaletteRowEl = container.querySelector<HTMLElement>('[data-role="fluid-palette-row"]')!;
  const physicsBurstBtn = container.querySelector<HTMLButtonElement>('[data-action="physics-burst"]')!;
  const physicsOpacityInput = container.querySelector<HTMLInputElement>("#ee-lg-physics-opacity")!;
  const physicsOpacityValEl = container.querySelector<HTMLElement>('[data-role="physics-opacity-val"]')!;
  const opacityInput = container.querySelector<HTMLInputElement>("#ee-lg-opacity-range")!;
  const opacityValueEl = container.querySelector<HTMLElement>('[data-role="opacity-value"]')!;
  const textBgOpacityInput = container.querySelector<HTMLInputElement>("#ee-lg-text-bg-opacity-range")!;
  const textBgOpacityValueEl = container.querySelector<HTMLElement>('[data-role="text-bg-opacity-value"]')!;
  const stageEl = container.querySelector<HTMLElement>(".ee-lg-stage")!;
  const barEl = container.querySelector<HTMLElement>(".ee-lg-demo-bar")!;
  const thumbEl = container.querySelector<HTMLElement>(".ee-lg-demo-bar__thumb")!;
  const tabButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".ee-lg-demo-bar__tab"));
  const surfaceEls = Array.from(container.querySelectorAll<HTMLElement>("[data-ee-lg-surface]"));

  const appearancePane = container.querySelector<HTMLElement>('[data-studio-pane="appearance"]')!;
  const backgroundPane = container.querySelector<HTMLElement>('[data-studio-pane="background"]')!;
  const webgpuPane = container.querySelector<HTMLElement>('[data-studio-pane="webgpu"]')!;
  const webgpuStageEl = container.querySelector<HTMLElement>('[data-role="webgpu-stage"]')!;
  const studioTabs = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-studio-tab]"));
  let disposeBgDialog: (() => void) | null = null;
  let activeStudioTab: "appearance" | "background" | "webgpu" = deps.initialTab ?? "appearance";

  const cancelPendingWebGpu = () => {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = 0;
    }
  };

  const unmountWebGpuPreview = () => {
    mountSeq++;
    cancelPendingWebGpu();
    objectHandle?.destroy();
    objectHandle = null;
  };

  const mountWebGpuPreview = () => {
    unmountWebGpuPreview();
    if (activeStudioTab !== "webgpu") return;
    const meta = OBJECT_EFFECTS.find((o) => o.id === selectedObjectId);
    const titleEl = container.querySelector<HTMLElement>('[data-role="webgpu-title"]');
    const descEl = container.querySelector<HTMLElement>('[data-role="webgpu-desc"]');
    const inkRow = container.querySelector<HTMLElement>('[data-role="ink-style-row"]');
    const statusEl = container.querySelector<HTMLElement>('[data-role="webgpu-asset-status"]');
    const clearBtn = container.querySelector<HTMLButtonElement>('[data-action="clear-webgpu-asset"]');
    const custom = deps.getCustomObjectAsset?.() ?? null;
    const src = custom?.src || getObjectPresetDataUrl(current.objectWidgetPreset);

    if (titleEl && meta) titleEl.textContent = `${meta.zhName}（${meta.name}）`;
    if (descEl && meta) descEl.textContent = meta.description;
    if (inkRow) inkRow.hidden = selectedObjectId !== "ink-blueprint";
    if (clearBtn) clearBtn.hidden = !custom;
    if (statusEl) {
      statusEl.textContent = custom
        ? `当前素材：${custom.fileName}（支持鼠标拖拽 360° 旋转交互）`
        : `当前素材：内置矢量「${OBJECT_PRESET_LABELS[current.objectWidgetPreset]}」（支持拖拽旋转或上传 .glb / .svg / 图片）`;
    }

    const seq = ++mountSeq;
    pendingTimer = window.setTimeout(() => {
      pendingTimer = 0;
      if (disposed || seq !== mountSeq || activeStudioTab !== "webgpu" || !webgpuStageEl.isConnected) {
        return;
      }
      webgpuStageEl.innerHTML = "";
      const freshCanvas = document.createElement("canvas");
      freshCanvas.className = "ee-lg-webgpu-canvas";
      freshCanvas.setAttribute("aria-label", "WebGPU 3D 渲染预览画布");
      webgpuStageEl.appendChild(freshCanvas);

      objectHandle = mountWebGpuObjectEngine(selectedObjectId, freshCanvas, src, {
        autoRotate: true,
        isDark: document.documentElement.classList.contains("dark"),
        inkStyle: current.inkBlueprintStyle,
      });
    }, 60);
  };

  const setStudioTab = (tab: "appearance" | "background" | "webgpu") => {
    activeStudioTab = tab;
    appearancePane.hidden = tab !== "appearance";
    backgroundPane.hidden = tab !== "background";
    webgpuPane.hidden = tab !== "webgpu";
    studioTabs.forEach((t) => {
      t.setAttribute("aria-selected", String(t.dataset.studioTab === tab));
    });
    if (tab === "background" && !disposeBgDialog && deps.onUpdateBackground && deps.onPreviewBackground) {
      disposeBgDialog = mountBackgroundImportDialog(backgroundPane, {
        context: deps.context,
        getBackground: deps.getBackground,
        onUpdateBackground: deps.onUpdateBackground,
        onPreviewBackground: deps.onPreviewBackground,
      });
    }
    if (tab === "webgpu") {
      mountWebGpuPreview();
    } else {
      unmountWebGpuPreview();
    }
  };

  const renderState = () => {
    current = deps.getSettings();
    previewMode = current.surfaceMode;
    const bg = deps.getBackground();

    const effectTagMap: Record<AtmosphereEffect, string> = {
      off: "纯净玻璃",
      rain: "玻璃雨滴",
      snow: "柔和飘雪",
    };

    const trailTags: string[] = [];
    if (current.pointerFluid) trailTags.push("水墨流体");
    if (current.pointerWave) trailTags.push("干涉水波");

    badgesEl.innerHTML = `
      <span class="ee-lg-badge">${effectTagMap[current.atmosphereEffect]}</span>
      ${trailTags.length ? `<span class="ee-lg-badge">拖影：${trailTags.join(" + ")}</span>` : ""}
      <span class="ee-lg-badge">透明度：${current.glassOpacity}%</span>
      ${current.noteTextBgOpacity > 0 ? `<span class="ee-lg-badge">文字背景：${current.noteTextBgOpacity}%</span>` : ""}
    `;

    stageEl.setAttribute("data-scene", stageTone);
    for (const el of surfaceEls) {
      el.setAttribute("data-ee-lg-override-mode", previewMode);
    }

    container.querySelectorAll<HTMLButtonElement>("[data-atmosphere-pick]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.atmospherePick === current.atmosphereEffect));
    });

    container.querySelectorAll<HTMLButtonElement>("[data-pointer-toggle]").forEach((btn) => {
      const pressed = btn.dataset.pointerToggle === "fluid" ? current.pointerFluid : current.pointerWave;
      btn.setAttribute("aria-pressed", String(pressed));
    });

    const isPhysics = current.pointerFluid || current.pointerWave;
    physicsControlsEl.hidden = !isPhysics;
    physicsBurstBtn.hidden = !isPhysics;
    fluidPaletteRowEl.hidden = !current.pointerFluid;
    physicsOpacityInput.value = String(current.physicsOpacity);
    physicsOpacityValEl.textContent = `${current.physicsOpacity}%`;

    container.querySelectorAll<HTMLButtonElement>("[data-fluid-palette]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.fluidPalette === current.fluidPalette));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-physics-intensity]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.physicsIntensity === current.physicsIntensity));
    });

    bgStatusEl.textContent = bg.src
      ? `已导入：${bg.fileName || "自定义图片"}`
      : "当前无背景（纯净素底）";

    container.querySelectorAll<HTMLButtonElement>("[data-clarity-pick]").forEach((btn) => {
      const presetKey = btn.dataset.clarityPick as GlassClarity;
      const matches = CLARITY_OPACITY_PRESETS[presetKey] === current.glassOpacity;
      btn.setAttribute("aria-pressed", String(matches));
    });
    opacityInput.value = String(current.glassOpacity);
    opacityValueEl.textContent = `${current.glassOpacity}%`;

    container.querySelectorAll<HTMLButtonElement>("[data-text-bg-pick]").forEach((btn) => {
      const presetKey = btn.dataset.textBgPick as keyof typeof TEXT_BG_OPACITY_PRESETS;
      const matches = TEXT_BG_OPACITY_PRESETS[presetKey] === current.noteTextBgOpacity;
      btn.setAttribute("aria-pressed", String(matches));
    });
    textBgOpacityInput.value = String(current.noteTextBgOpacity);
    textBgOpacityValueEl.textContent = `${current.noteTextBgOpacity}%`;

    container.querySelectorAll<HTMLButtonElement>("[data-webgpu-id]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.webgpuId === selectedObjectId));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-ink-style]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.inkStyle === current.inkBlueprintStyle));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-object-preset]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.objectPreset === current.objectWidgetPreset));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-widget-size]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.widgetSize === current.objectWidgetSize));
    });

    container
      .querySelector('[data-action="mode-clear"]')
      ?.setAttribute("aria-pressed", String(previewMode === "clear"));
    container
      .querySelector('[data-action="mode-frosted"]')
      ?.setAttribute("aria-pressed", String(previewMode === "frosted"));
    container
      .querySelector('[data-action="stage-dark"]')
      ?.setAttribute("aria-pressed", String(stageTone === "dark"));
    container
      .querySelector('[data-action="stage-light"]')
      ?.setAttribute("aria-pressed", String(stageTone === "light"));

    if (activeStudioTab === "appearance") deps.enhancer.scan();
  };

  const setActiveTab = (index: number, focus = false) => {
    activeIndex = clamp(index, 0, TABS.length - 1);
    tabButtons.forEach((btn, i) => {
      const selected = i === activeIndex;
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focus) btn.focus();
    });
    const pct = (activeIndex / TABS.length) * 100;
    thumbEl.style.width = `calc(${(100 / TABS.length).toFixed(4)}% - 8px)`;
    thumbEl.style.left = `calc(${pct.toFixed(4)}% + 4px)`;
    thumbEl.style.transform = "translate3d(0, 0, 0)";
  };

  let dragging = false;
  let dragStartX = 0;
  let dragStartIndex = 0;
  let dragOffsetPx = 0;

  const finishDrag = (commit: boolean) => {
    if (!dragging) return;
    dragging = false;
    barEl.removeAttribute("data-dragging");
    thumbEl.style.removeProperty("transition");
    if (commit) {
      const tabWidth = Math.max(1, barEl.clientWidth / TABS.length);
      setActiveTab(dragStartIndex + Math.round(dragOffsetPx / tabWidth), false);
    } else {
      setActiveTab(dragStartIndex, false);
    }
    dragOffsetPx = 0;
  };

  const onBarPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartIndex = activeIndex;
    dragOffsetPx = 0;
    barEl.setAttribute("data-dragging", "true");
    thumbEl.style.transition = "none";
  };

  const onWindowPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const maxLeft = -dragStartIndex * (barEl.clientWidth / TABS.length);
    const maxRight = (TABS.length - 1 - dragStartIndex) * (barEl.clientWidth / TABS.length);
    dragOffsetPx = clamp(dx, maxLeft, maxRight);
    const stretch = 1 + clamp(Math.abs(dx) / 260, 0, 0.08);
    thumbEl.style.transform = `translate3d(${dragOffsetPx.toFixed(1)}px, 0, 0) scaleX(${stretch.toFixed(3)}) scaleY(0.96)`;
  };

  const onWindowPointerUp = () => finishDrag(true);
  const onWindowPointerCancel = () => finishDrag(false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && dragging) {
      e.preventDefault();
      finishDrag(false);
      return;
    }
    if (!barEl.contains(document.activeElement)) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab((activeIndex + 1) % TABS.length, true);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab((activeIndex - 1 + TABS.length) % TABS.length, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTab(0, true);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTab(TABS.length - 1, true);
    }
  };

  const onContainerClick = (e: Event) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button");
    if (!btn) return;

    if (btn.dataset.atmospherePick) {
      void deps
        .onPatchSettings({ atmosphereEffect: btn.dataset.atmospherePick as AtmosphereEffect })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.pointerToggle === "fluid") {
      void deps
        .onPatchSettings({ pointerFluid: !deps.getSettings().pointerFluid })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.pointerToggle === "wave") {
      void deps
        .onPatchSettings({ pointerWave: !deps.getSettings().pointerWave })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.fluidPalette) {
      void deps
        .onPatchSettings({ fluidPalette: btn.dataset.fluidPalette as FluidPalette })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.physicsIntensity) {
      void deps
        .onPatchSettings({ physicsIntensity: btn.dataset.physicsIntensity as OverlayIntensity })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.clarityPick) {
      const preset = btn.dataset.clarityPick as GlassClarity;
      const presetOpacity = CLARITY_OPACITY_PRESETS[preset];
      void deps
        .onPatchSettings({ glassClarity: preset, glassOpacity: presetOpacity })
        .then(() => renderState());
      return;
    }

    if (btn.dataset.textBgPick) {
      const preset = btn.dataset.textBgPick as keyof typeof TEXT_BG_OPACITY_PRESETS;
      const presetOpacity = TEXT_BG_OPACITY_PRESETS[preset];
      void deps.onPatchSettings({ noteTextBgOpacity: presetOpacity }).then(() => renderState());
      return;
    }

    if (btn.dataset.webgpuId) {
      selectedObjectId = btn.dataset.webgpuId as ObjectEffectId;
      renderState();
      mountWebGpuPreview();
      return;
    }

    if (btn.dataset.inkStyle) {
      void deps
        .onPatchSettings({ inkBlueprintStyle: btn.dataset.inkStyle as InkBlueprintStyle })
        .then(() => {
          renderState();
          mountWebGpuPreview();
        });
      return;
    }

    if (btn.dataset.objectPreset) {
      const preset = btn.dataset.objectPreset as ObjectPresetKey;
      void Promise.resolve(deps.onSelectCustomObjectAsset?.(null))
        .then(() => deps.onPatchSettings({ objectWidgetPreset: preset }))
        .then(() => {
          renderState();
          mountWebGpuPreview();
        });
      return;
    }

    if (btn.dataset.widgetSize) {
      void deps
        .onPatchSettings({ objectWidgetSize: btn.dataset.widgetSize as ObjectWidgetSize })
        .then(() => renderState());
      return;
    }

    if (
      btn.dataset.studioTab === "appearance" ||
      btn.dataset.studioTab === "background" ||
      btn.dataset.studioTab === "webgpu"
    ) {
      setStudioTab(btn.dataset.studioTab);
      return;
    }

    const action = btn.dataset.action;
    if (action === "physics-burst") {
      deps.onTriggerPhysicsBurst?.();
    } else if (action === "pin-webgpu") {
      void deps.onPatchSettings({ objectWidgetEffect: selectedObjectId }).then(() => renderState());
    } else if (action === "unpin-webgpu") {
      void deps.onPatchSettings({ objectWidgetEffect: "off" }).then(() => renderState());
    } else if (action === "clear-webgpu-asset") {
      void Promise.resolve(deps.onSelectCustomObjectAsset?.(null)).then(() => {
        renderState();
        mountWebGpuPreview();
      });
    } else if (action === "mode-clear") {
      previewMode = "clear";
      void deps.onPatchSettings({ surfaceMode: "clear" }).then(() => renderState());
    } else if (action === "mode-frosted") {
      previewMode = "frosted";
      void deps.onPatchSettings({ surfaceMode: "frosted" }).then(() => renderState());
    } else if (action === "stage-dark") {
      stageTone = "dark";
      renderState();
    } else if (action === "stage-light") {
      stageTone = "light";
      renderState();
    } else if (action === "open-bg-window") {
      if (deps.onUpdateBackground && deps.onPreviewBackground) {
        setStudioTab("background");
      } else {
        deps.onOpenBackgroundWindow();
      }
    } else if (action === "run-scan") {
      deps.onTriggerScan(stageEl);
    } else if (btn.dataset.tabIndex !== undefined) {
      setActiveTab(Number(btn.dataset.tabIndex), false);
    }
  };

  const onOpacityInput = () => {
    const raw = Number(opacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 24, 0, 85);
    opacityValueEl.textContent = `${val}%`;
    deps.onPreviewOpacity(val);
  };

  const onOpacityChange = () => {
    const raw = Number(opacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 24, 0, 85);
    opacityValueEl.textContent = `${val}%`;
    void deps.onPatchSettings({ glassOpacity: val }).then(() => renderState());
  };

  const onTextBgOpacityInput = () => {
    const raw = Number(textBgOpacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 0, 0, 90);
    textBgOpacityValueEl.textContent = `${val}%`;
    if (deps.onPreviewNoteTextBgOpacity) {
      deps.onPreviewNoteTextBgOpacity(val);
    } else {
      deps.onPreviewSettings?.({ noteTextBgOpacity: val });
    }
  };

  const onTextBgOpacityChange = () => {
    const raw = Number(textBgOpacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 0, 0, 90);
    textBgOpacityValueEl.textContent = `${val}%`;
    void deps.onPatchSettings({ noteTextBgOpacity: val }).then(() => renderState());
  };

  const onPhysicsOpacityInput = () => {
    const val = clamp(Math.round(Number(physicsOpacityInput.value) || 78), 10, 100);
    physicsOpacityValEl.textContent = `${val}%`;
    deps.onPreviewSettings?.({ physicsOpacity: val });
  };

  const onPhysicsOpacityChange = () => {
    const val = clamp(Math.round(Number(physicsOpacityInput.value) || 78), 10, 100);
    physicsOpacityValEl.textContent = `${val}%`;
    void deps.onPatchSettings({ physicsOpacity: val }).then(() => renderState());
  };

  const fileInput = container.querySelector<HTMLInputElement>('[data-role="webgpu-file"]');
  const onFileChange = () => {
    const file = fileInput?.files?.[0];
    if (!file || !deps.onSelectCustomObjectAsset) return;
    if (file.size <= 350 * 1024 && !/\.(glb|gltf)$/i.test(file.name)) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          void deps
            .onSelectCustomObjectAsset!({ src: reader.result, fileName: file.name, isObjectUrl: false })
            .then(() => {
              renderState();
              mountWebGpuPreview();
            });
        }
      };
      reader.readAsDataURL(file);
    } else {
      const url = URL.createObjectURL(file);
      void deps
        .onSelectCustomObjectAsset({ src: url, fileName: file.name, isObjectUrl: true })
        .then(() => {
          renderState();
          mountWebGpuPreview();
        });
    }
    if (fileInput) fileInput.value = "";
  };

  if (typeof ResizeObserver !== "undefined") {
    webgpuResizeObs = new ResizeObserver(() => {
      if (activeStudioTab === "webgpu") objectHandle?.resize?.();
    });
    webgpuResizeObs.observe(webgpuStageEl);
  }

  opacityInput.addEventListener("input", onOpacityInput);
  opacityInput.addEventListener("change", onOpacityChange);
  textBgOpacityInput.addEventListener("input", onTextBgOpacityInput);
  textBgOpacityInput.addEventListener("change", onTextBgOpacityChange);
  physicsOpacityInput.addEventListener("input", onPhysicsOpacityInput);
  physicsOpacityInput.addEventListener("change", onPhysicsOpacityChange);
  fileInput?.addEventListener("change", onFileChange);
  barEl.addEventListener("pointerdown", onBarPointerDown);
  container.addEventListener("click", onContainerClick);
  container.addEventListener("keydown", onKeyDown);
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
  window.addEventListener("pointerup", onWindowPointerUp);
  window.addEventListener("pointercancel", onWindowPointerCancel);

  setActiveTab(0, false);
  renderState();
  setStudioTab(activeStudioTab);
  const unsubscribeExternal = deps.subscribe ? deps.subscribe(() => renderState()) : null;

  return () => {
    disposed = true;
    webgpuResizeObs?.disconnect();
    webgpuResizeObs = null;
    unmountWebGpuPreview();
    unsubscribeExternal?.();
    disposeBgDialog?.();
    disposeBgDialog = null;
    opacityInput.removeEventListener("input", onOpacityInput);
    opacityInput.removeEventListener("change", onOpacityChange);
    textBgOpacityInput.removeEventListener("input", onTextBgOpacityInput);
    textBgOpacityInput.removeEventListener("change", onTextBgOpacityChange);
    physicsOpacityInput.removeEventListener("input", onPhysicsOpacityInput);
    physicsOpacityInput.removeEventListener("change", onPhysicsOpacityChange);
    fileInput?.removeEventListener("change", onFileChange);
    barEl.removeEventListener("pointerdown", onBarPointerDown);
    container.removeEventListener("click", onContainerClick);
    container.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onWindowPointerUp);
    window.removeEventListener("pointercancel", onWindowPointerCancel);
    container.classList.remove("ee-lg-inspector-root");
  };
}

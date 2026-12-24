/**
 * Optical & Real Rain Window Studio ("液态玻璃 · 雨窗光学工坊").
 * Monochrome, pure-glass verification panel for testing raindrop density,
 * glass condensation fog, transparency clarity, and clear SVG vs. frost refraction.
 */

import { mountBackgroundImportDialog } from "./background-dialog";
import type { EdgeEverGlassEnhancer } from "./enhancer";
import { clamp } from "./optics";
import {
  CLARITY_OPACITY_PRESETS,
  type CustomBackgroundConfig,
  type GlassClarity,
  type LiquidGlassSettings,
  type PluginContext,
  type RainIntensity,
  type SurfaceMode,
  type WeatherMode,
  type WindowFog,
} from "./types";

export interface InspectorDeps {
  context: PluginContext;
  enhancer: EdgeEverGlassEnhancer;
  getSettings: () => LiquidGlassSettings;
  getBackground: () => CustomBackgroundConfig;
  onPatchSettings: (patch: Partial<LiquidGlassSettings>) => Promise<void>;
  onPreviewOpacity: (opacity: number) => void;
  onOpenBackgroundWindow: () => void;
  onUpdateBackground?: (next: CustomBackgroundConfig) => Promise<void>;
  onPreviewBackground?: (next: CustomBackgroundConfig) => void;
  onTriggerScan: (target: HTMLElement | null) => void;
  subscribe?: (onUpdate: () => void) => () => void;
}

const TABS = [
  { id: "notes", label: "笔记" },
  { id: "search", label: "检索" },
  { id: "graph", label: "导图" },
  { id: "window", label: "雨窗" },
];

const WEATHER_OPTIONS: Array<{ value: WeatherMode; label: string }> = [
  { value: "snow", label: "3D 景深雪景" },
  { value: "rain", label: "真实雨窗" },
  { value: "merge", label: "水珠融合" },
  { value: "dry", label: "干燥玻璃" },
];

const RAIN_OPTIONS: Array<{ value: RainIntensity; label: string }> = [
  { value: "off", label: "暂停" },
  { value: "light", label: "轻柔" },
  { value: "medium", label: "自然" },
  { value: "heavy", label: "浓郁" },
];

const FOG_OPTIONS: Array<{ value: WindowFog; label: string }> = [
  { value: "low", label: "微雾" },
  { value: "medium", label: "自然凝雾" },
  { value: "high", label: "浓郁雨雾" },
];

const CLARITY_OPTIONS: Array<{ value: GlassClarity; label: string }> = [
  { value: "ultra-clear", label: "全透 0%" },
  { value: "crystal", label: "纯净水晶" },
  { value: "balanced", label: "柔雾护眼" },
];

export function mountOpticalInspector(container: HTMLElement, deps: InspectorDeps): () => void {
  let current = deps.getSettings();
  let previewMode: SurfaceMode = current.surfaceMode;
  let stageTone: "dark" | "light" = document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
  let activeIndex = 0;

  container.classList.add("ee-lg-inspector-root");
  container.innerHTML = `
    <div class="ee-lg-inspector">
      <header class="ee-lg-inspector__header">
        <div>
          <h2 class="ee-lg-inspector__title">液态玻璃 · 雨雪窗光学工坊</h2>
          <p class="ee-lg-inspector__subtitle">
            一键切换「3D 景深雪景 / 真实雨窗 / 水珠融合 / 干燥玻璃」，并用 0% 全透明滑条实时微调玻璃质感。
          </p>
        </div>
        <div class="ee-lg-inspector__badges" data-role="badges"></div>
      </header>

      <div class="ee-lg-studio-tabs" role="tablist" aria-label="液态玻璃设置分页">
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="appearance" aria-selected="true">外观与雨雪</button>
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="background" aria-selected="false">背景图片</button>
      </div>

      <div data-studio-pane="appearance">
      <div class="ee-lg-inspector__toolbar">
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">天气模式</span>
          <div class="ee-lg-seg" role="group" aria-label="玻璃天气模式">
            ${WEATHER_OPTIONS.map(
              (o) => `<button type="button" class="ee-lg-seg__btn" data-weather-pick="${o.value}">${o.label}</button>`,
            ).join("")}
          </div>
          <span class="ee-lg-control-label">雨雪密度</span>
          <div class="ee-lg-seg" role="group" aria-label="雨雪密度">
            ${RAIN_OPTIONS.map(
              (o) => `<button type="button" class="ee-lg-seg__btn" data-rain-pick="${o.value}">${o.label}</button>`,
            ).join("")}
          </div>
        </div>

        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">自定义背景</span>
          <button type="button" class="ee-lg-btn-solid" data-action="open-bg-window">
            切换至背景图片…
          </button>
          <span class="ee-lg-slider-hint" data-role="bg-status"></span>
          <span class="ee-lg-control-label">玻璃凝雾</span>
          <div class="ee-lg-seg" role="group" aria-label="玻璃凝雾浓度">
            ${FOG_OPTIONS.map(
              (o) => `<button type="button" class="ee-lg-seg__btn" data-fog-pick="${o.value}">${o.label}</button>`,
            ).join("")}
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
      <div data-studio-pane="background" hidden></div>
    </div>
  `;

  const badgesEl = container.querySelector<HTMLElement>('[data-role="badges"]')!;
  const bgStatusEl = container.querySelector<HTMLElement>('[data-role="bg-status"]')!;
  const opacityInput = container.querySelector<HTMLInputElement>("#ee-lg-opacity-range")!;
  const opacityValueEl = container.querySelector<HTMLElement>('[data-role="opacity-value"]')!;
  const stageEl = container.querySelector<HTMLElement>(".ee-lg-stage")!;
  const barEl = container.querySelector<HTMLElement>(".ee-lg-demo-bar")!;
  const thumbEl = container.querySelector<HTMLElement>(".ee-lg-demo-bar__thumb")!;
  const tabButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".ee-lg-demo-bar__tab"));
  const surfaceEls = Array.from(container.querySelectorAll<HTMLElement>("[data-ee-lg-surface]"));

  const appearancePane = container.querySelector<HTMLElement>('[data-studio-pane="appearance"]')!;
  const backgroundPane = container.querySelector<HTMLElement>('[data-studio-pane="background"]')!;
  const studioTabs = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-studio-tab]"));
  let disposeBgDialog: (() => void) | null = null;
  let activeStudioTab: "appearance" | "background" = "appearance";

  const setStudioTab = (tab: "appearance" | "background") => {
    activeStudioTab = tab;
    appearancePane.hidden = tab !== "appearance";
    backgroundPane.hidden = tab !== "background";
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
  };

  const renderState = () => {
    current = deps.getSettings();
    previewMode = current.surfaceMode;
    const weatherTag =
      current.weatherMode === "snow"
        ? "3D 雪景"
        : current.weatherMode === "rain"
          ? "真实雨窗"
          : current.weatherMode === "merge"
            ? "水珠融合"
            : "干燥玻璃";

    badgesEl.innerHTML = `
      <span class="ee-lg-badge">${weatherTag}</span>
      <span class="ee-lg-badge">透明度：${current.glassOpacity}%</span>
    `;

    stageEl.setAttribute("data-scene", stageTone);
    for (const el of surfaceEls) {
      el.setAttribute("data-ee-lg-override-mode", previewMode);
    }

    container.querySelectorAll<HTMLButtonElement>("[data-weather-pick]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.weatherPick === current.weatherMode));
    });

    const bg = deps.getBackground();
    const isDry = current.weatherMode === "dry";
    const fogApplies = current.weatherMode === "rain" || current.weatherMode === "merge";
    bgStatusEl.textContent = bg.src
      ? `已导入：${bg.fileName || "自定义图片"}`
      : fogApplies
        ? "当前无背景（导入图片后可体验折射效果）"
        : "当前无背景（纯净素底）";

    container.querySelectorAll<HTMLButtonElement>("[data-rain-pick]").forEach((btn) => {
      btn.disabled = isDry;
      btn.setAttribute("aria-disabled", String(isDry));
      btn.setAttribute("aria-pressed", String(btn.dataset.rainPick === current.rainIntensity));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-fog-pick]").forEach((btn) => {
      btn.disabled = !fogApplies;
      btn.setAttribute("aria-disabled", String(!fogApplies));
      btn.setAttribute("aria-pressed", String(btn.dataset.fogPick === current.windowFog));
    });
    container.querySelectorAll<HTMLButtonElement>("[data-clarity-pick]").forEach((btn) => {
      const presetKey = btn.dataset.clarityPick as GlassClarity;
      const matches = CLARITY_OPACITY_PRESETS[presetKey] === current.glassOpacity;
      btn.setAttribute("aria-pressed", String(matches));
    });
    opacityInput.value = String(current.glassOpacity);
    opacityValueEl.textContent = `${current.glassOpacity}%`;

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

    if (btn.dataset.weatherPick) {
      void deps
        .onPatchSettings({ weatherMode: btn.dataset.weatherPick as WeatherMode })
        .then(() => renderState());
      return;
    }
    if (btn.dataset.rainPick) {
      void deps
        .onPatchSettings({ rainIntensity: btn.dataset.rainPick as RainIntensity })
        .then(() => renderState());
      return;
    }
    if (btn.dataset.fogPick) {
      void deps
        .onPatchSettings({ windowFog: btn.dataset.fogPick as WindowFog })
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

    if (btn.dataset.studioTab === "appearance" || btn.dataset.studioTab === "background") {
      setStudioTab(btn.dataset.studioTab);
      return;
    }

    const action = btn.dataset.action;
    if (action === "mode-clear") {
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

  opacityInput.addEventListener("input", onOpacityInput);
  opacityInput.addEventListener("change", onOpacityChange);
  barEl.addEventListener("pointerdown", onBarPointerDown);
  container.addEventListener("click", onContainerClick);
  container.addEventListener("keydown", onKeyDown);
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
  window.addEventListener("pointerup", onWindowPointerUp);
  window.addEventListener("pointercancel", onWindowPointerCancel);

  setActiveTab(0, false);
  renderState();
  const unsubscribeExternal = deps.subscribe ? deps.subscribe(() => renderState()) : null;

  return () => {
    unsubscribeExternal?.();
    disposeBgDialog?.();
    disposeBgDialog = null;
    opacityInput.removeEventListener("input", onOpacityInput);
    opacityInput.removeEventListener("change", onOpacityChange);
    barEl.removeEventListener("pointerdown", onBarPointerDown);
    container.removeEventListener("click", onContainerClick);
    container.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onWindowPointerUp);
    window.removeEventListener("pointercancel", onWindowPointerCancel);
    container.classList.remove("ee-lg-inspector-root");
  };
}

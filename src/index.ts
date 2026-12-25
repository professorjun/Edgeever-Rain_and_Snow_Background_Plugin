/**
 * EdgeEver Liquid Glass Appearance Plugin
 * - Zero fake procedural backdrop: clean neutral surface by default
 * - Dedicated "Import Background Image" window (local upload/drop or image URL)
 * - Continuous 0% (fully transparent) to 85% glass opacity slider
 */

import { mountBackgroundImportDialog } from "./background-dialog";
import {
  CustomBackgroundLayer,
  loadCustomBackground,
  saveCustomBackground,
} from "./background-manager";
import { CodropsRainEffect } from "./codrops-rain";
import { EdgeEverGlassEnhancer } from "./enhancer";
import { readEnvironmentState, watchEnvironment, type EnvironmentState } from "./env";
import { mountOpticalInspector } from "./inspector";
import { clamp } from "./optics";
import { ReadingEnhancer } from "./reading-enhancer";
import { OpticalScanController } from "./scan-effect";
import { ThreeBokehSnowEffect } from "./three-snow";
import {
  CLARITY_OPACITY_PRESETS,
  DEFAULT_SETTINGS,
  parseGlassOpacity,
  type AppearanceMode,
  type AtmosphereEffect,
  type CustomBackgroundConfig,
  type DesktopMaterialMode,
  type EdgeEverPlugin,
  type FontPreset,
  type GlassClarity,
  type LiquidGlassSettings,
  type MaterialPalette,
  type MemoListStyle,
  type PluginContext,
  type ReadingWidth,
  type RefractionStrength,
  type SurfaceMode,
} from "./types";

declare const __EE_LG_INLINE_CSS__: string | undefined;

const PLUGIN_ID = "com.stylekit.edgeever.liquid-glass";
const INSPECTOR_PANEL_ID = "liquid-glass-inspector";
const BACKGROUND_PANEL_ID = "liquid-glass-background";
const FALLBACK_STYLE_ID = "ee-lg-inline-styles";

/**
 * Fallback stylesheet injector for raw Manifest installs where the host skips
 * styles.css because raw.githubusercontent.com serves Content-Type: text/plain.
 */
function ensureFallbackStyles(pluginId: string): HTMLStyleElement | null {
  if (typeof document === "undefined") return null;
  const hostStyle = document.querySelector(`style[data-edgeever-plugin-style="${pluginId}"]`);
  if (hostStyle) return null;
  const css = typeof __EE_LG_INLINE_CSS__ === "string" ? __EE_LG_INLINE_CSS__ : "";
  if (!css) return null;
  let styleEl = document.getElementById(FALLBACK_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = FALLBACK_STYLE_ID;
    styleEl.dataset.eeLgFallbackStyle = "true";
    (document.head ?? document.documentElement).appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
  return styleEl;
}

async function loadSettings(context: PluginContext): Promise<LiquidGlassSettings> {
  const [
    surfaceMode,
    refractionStrength,
    atmosphereEffect,
    glassClarity,
    glassOpacity,
    opticalScan,
    desktopWindowMaterial,
    desktopMaterialMode,
    appearanceMode,
    materialPalette,
    oledDark,
    readingWidth,
    fontPreset,
    autoHideScrollbar,
    memoListStyle,
    floatingOutline,
    readingProgress,
  ] = await Promise.all([
    context.settings.get("surface_mode").catch(() => null),
    context.settings.get("refraction_strength").catch(() => null),
    context.settings.get("atmosphere_effect").catch(() => null),
    context.settings.get("glass_clarity").catch(() => null),
    context.settings.get("glass_opacity").catch(() => null),
    context.settings.get("optical_scan").catch(() => null),
    context.settings.get("desktop_window_material").catch(() => null),
    context.settings.get("desktop_material_mode").catch(() => null),
    context.settings.get("appearance_mode").catch(() => null),
    context.settings.get("material_palette").catch(() => null),
    context.settings.get("oled_dark").catch(() => null),
    context.settings.get("reading_width").catch(() => null),
    context.settings.get("font_preset").catch(() => null),
    context.settings.get("auto_hide_scrollbar").catch(() => null),
    context.settings.get("memo_list_style").catch(() => null),
    context.settings.get("floating_outline").catch(() => null),
    context.settings.get("reading_progress").catch(() => null),
  ]);

  const resolvedClarity: GlassClarity =
    glassClarity === "ultra-clear" || glassClarity === "crystal" || glassClarity === "balanced"
      ? (glassClarity as GlassClarity)
      : DEFAULT_SETTINGS.glassClarity;

  const resolvedOpacity = parseGlassOpacity(
    glassOpacity,
    CLARITY_OPACITY_PRESETS[resolvedClarity],
  );

  const resolvedMaterialMode: DesktopMaterialMode =
    desktopMaterialMode === "mica" ||
    desktopMaterialMode === "glass" ||
    desktopMaterialMode === "none"
      ? (desktopMaterialMode as DesktopMaterialMode)
      : desktopWindowMaterial === false
        ? "none"
        : DEFAULT_SETTINGS.desktopMaterialMode;

  return {
    surfaceMode:
      surfaceMode === "clear" || surfaceMode === "frosted"
        ? (surfaceMode as SurfaceMode)
        : DEFAULT_SETTINGS.surfaceMode,
    refractionStrength:
      refractionStrength === "subtle" ||
      refractionStrength === "balanced" ||
      refractionStrength === "pronounced"
        ? (refractionStrength as RefractionStrength)
        : DEFAULT_SETTINGS.refractionStrength,
    atmosphereEffect:
      atmosphereEffect === "off" || atmosphereEffect === "rain" || atmosphereEffect === "snow"
        ? (atmosphereEffect as AtmosphereEffect)
        : DEFAULT_SETTINGS.atmosphereEffect,
    glassClarity: resolvedClarity,
    glassOpacity: resolvedOpacity,
    opticalScan: typeof opticalScan === "boolean" ? opticalScan : DEFAULT_SETTINGS.opticalScan,
    desktopWindowMaterial: resolvedMaterialMode !== "none",
    desktopMaterialMode: resolvedMaterialMode,
    appearanceMode:
      appearanceMode === "auto" || appearanceMode === "light" || appearanceMode === "dark"
        ? (appearanceMode as AppearanceMode)
        : DEFAULT_SETTINGS.appearanceMode,
    materialPalette:
      materialPalette === "marble" ||
      materialPalette === "champagne" ||
      materialPalette === "slate"
        ? (materialPalette as MaterialPalette)
        : DEFAULT_SETTINGS.materialPalette,
    oledDark: typeof oledDark === "boolean" ? oledDark : DEFAULT_SETTINGS.oledDark,
    readingWidth:
      readingWidth === "focus" ||
      readingWidth === "balanced" ||
      readingWidth === "wide" ||
      readingWidth === "full"
        ? (readingWidth as ReadingWidth)
        : DEFAULT_SETTINGS.readingWidth,
    fontPreset:
      fontPreset === "system" || fontPreset === "serif" || fontPreset === "relaxed"
        ? (fontPreset as FontPreset)
        : DEFAULT_SETTINGS.fontPreset,
    autoHideScrollbar:
      typeof autoHideScrollbar === "boolean"
        ? autoHideScrollbar
        : DEFAULT_SETTINGS.autoHideScrollbar,
    memoListStyle:
      memoListStyle === "cards" || memoListStyle === "lines"
        ? (memoListStyle as MemoListStyle)
        : DEFAULT_SETTINGS.memoListStyle,
    floatingOutline:
      typeof floatingOutline === "boolean" ? floatingOutline : DEFAULT_SETTINGS.floatingOutline,
    readingProgress:
      typeof readingProgress === "boolean" ? readingProgress : DEFAULT_SETTINGS.readingProgress,
  };
}

let activeDispose: (() => void) | null = null;

const plugin: EdgeEverPlugin = {
  async activate(context: PluginContext) {
    if (activeDispose) {
      activeDispose();
      activeDispose = null;
    }

    const fallbackStyleEl = ensureFallbackStyles(PLUGIN_ID);

    let [settings, customBg] = await Promise.all([
      loadSettings(context),
      loadCustomBackground(context),
    ]);
    let env: EnvironmentState = readEnvironmentState();

    const bgLayer = new CustomBackgroundLayer(document, customBg);
    bgLayer.start();

    const scanCtrl = new OpticalScanController(document, settings.opticalScan, env.reducedMotion);
    const rainEffectCtrl = new CodropsRainEffect(
      document,
      settings.atmosphereEffect === "rain",
      env.reducedMotion,
    );
    const snowEffectCtrl = new ThreeBokehSnowEffect(
      document,
      settings.atmosphereEffect === "snow",
      env.reducedMotion,
    );
    if (settings.atmosphereEffect === "rain") {
      rainEffectCtrl.start();
    } else if (settings.atmosphereEffect === "snow") {
      snowEffectCtrl.start();
    }
    rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
    snowEffectCtrl.setBackgroundImage(customBg.src, customBg.dim);

    const enhancer = new EdgeEverGlassEnhancer(document, settings, env, (overlayEl) => {
      if (settings.opticalScan) scanCtrl.triggerOnElement(overlayEl);
    });
    enhancer.start();

    const readingEnhancer = new ReadingEnhancer(
      document,
      settings.floatingOutline,
      settings.readingProgress,
    );
    readingEnhancer.start();

    let desktopMaterialApplied: string | null = null;
    let cachedSupportsMaterial: boolean | null = null;
    let matReqSeq = 0;
    let lastReassertTs = 0;
    const syncDesktopWindowMaterial = async (force = false) => {
      if (!context.ui.window) return;
      if (cachedSupportsMaterial === false) return;
      const desired: DesktopMaterialMode =
        env.reducedTransparency ? "none" : settings.desktopMaterialMode;
      if (!force && desktopMaterialApplied === desired) return;
      const reqSeq = ++matReqSeq;
      try {
        if (cachedSupportsMaterial === null) {
          const caps = await context.ui.window.getCapabilities();
          if (reqSeq !== matReqSeq) return;
          cachedSupportsMaterial = Boolean(caps.supportsMaterial);
          if (!cachedSupportsMaterial) return;
        }
        if (desired !== "none") {
          const res = await context.ui.window.setMaterial({
            material: desired,
            transparentBackground: true,
          });
          if (reqSeq === matReqSeq) desktopMaterialApplied = res.applied ? desired : "none";
        } else {
          await context.ui.window.setMaterial({ material: "none", transparentBackground: false });
          if (reqSeq === matReqSeq) desktopMaterialApplied = "none";
        }
      } catch {
        // Web host or runtime without native window material bridge.
      }
    };

    void syncDesktopWindowMaterial(true);

    const uiSubscribers = new Set<() => void>();
    const notifyUi = () => {
      for (const fn of uiSubscribers) {
        try {
          fn();
        } catch {
          // Ignore UI subscriber errors
        }
      }
    };

    const applyAll = () => {
      bgLayer.update(customBg);
      enhancer.update(settings, env);
      rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      snowEffectCtrl.setBackgroundImage(customBg.src, customBg.dim);
      // Dispose inactive engine before activating the selected one to avoid concurrent WebGL contexts
      if (settings.atmosphereEffect !== "rain") {
        rainEffectCtrl.update(false, env.reducedMotion);
      }
      if (settings.atmosphereEffect !== "snow") {
        snowEffectCtrl.update(false, env.reducedMotion);
      }
      if (settings.atmosphereEffect === "rain") {
        rainEffectCtrl.update(true, env.reducedMotion);
      } else if (settings.atmosphereEffect === "snow") {
        snowEffectCtrl.update(true, env.reducedMotion);
      }
      readingEnhancer.update(settings.floatingOutline, settings.readingProgress);
      scanCtrl.update(settings.opticalScan, env.reducedMotion);
      notifyUi();
      void syncDesktopWindowMaterial();
    };

    const applyBackground = (next: CustomBackgroundConfig) => {
      customBg = next;
      bgLayer.update(customBg);
      rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      snowEffectCtrl.setBackgroundImage(customBg.src, customBg.dim);
      notifyUi();
    };

    let settingsLoadSeq = 0;
    let internalSettingWrites = 0;

    const patchSettings = async (patch: Partial<LiquidGlassSettings>) => {
      const mapping: Array<[keyof LiquidGlassSettings, string]> = [
        ["surfaceMode", "surface_mode"],
        ["refractionStrength", "refraction_strength"],
        ["atmosphereEffect", "atmosphere_effect"],
        ["glassClarity", "glass_clarity"],
        ["glassOpacity", "glass_opacity"],
        ["opticalScan", "optical_scan"],
        ["desktopWindowMaterial", "desktop_window_material"],
        ["desktopMaterialMode", "desktop_material_mode"],
        ["appearanceMode", "appearance_mode"],
        ["materialPalette", "material_palette"],
        ["oledDark", "oled_dark"],
        ["readingWidth", "reading_width"],
        ["fontPreset", "font_preset"],
        ["autoHideScrollbar", "auto_hide_scrollbar"],
        ["memoListStyle", "memo_list_style"],
        ["floatingOutline", "floating_outline"],
        ["readingProgress", "reading_progress"],
      ];
      settingsLoadSeq++;
      settings = { ...settings, ...patch };
      applyAll();
      internalSettingWrites++;
      try {
        for (const [prop, key] of mapping) {
          if (patch[prop] !== undefined) {
            await context.settings.set(key, patch[prop] as string | number | boolean);
          }
        }
      } finally {
        internalSettingWrites = Math.max(0, internalSettingWrites - 1);
      }
    };

    const unwatchEnv = watchEnvironment((nextEnv) => {
      env = nextEnv;
      applyAll();
    });

    const unwatchSettings = context.events.on("settings.changed", ({ key }) => {
      if (internalSettingWrites > 0) return;
      const seq = ++settingsLoadSeq;
      const prevOpacity = settings.glassOpacity;
      const prevClarity = settings.glassClarity;
      void loadSettings(context).then(async (next) => {
        if (seq !== settingsLoadSeq) return;
        if (key === "glass_clarity" && next.glassClarity !== prevClarity) {
          const presetVal = CLARITY_OPACITY_PRESETS[next.glassClarity];
          next.glassOpacity = presetVal;
          internalSettingWrites++;
          try {
            await context.settings.set("glass_opacity", presetVal);
          } finally {
            internalSettingWrites = Math.max(0, internalSettingWrites - 1);
          }
        } else if (key !== "glass_opacity") {
          // Never lose current transparency when switching refraction or other settings
          next.glassOpacity = prevOpacity;
        }
        if (seq !== settingsLoadSeq) return;
        settings = next;
        applyAll();
      });
    });

    let isReasserting = false;
    const reassertTransparency = (forceDesktopMaterial = false) => {
      if (isReasserting) return;
      const now = Date.now();
      if (forceDesktopMaterial && now - lastReassertTs < 250) return;
      if (forceDesktopMaterial) lastReassertTs = now;
      isReasserting = true;
      try {
        bgLayer.reassert();
        enhancer.reassert();
        if (settings.atmosphereEffect === "rain") {
          rainEffectCtrl.resume();
        } else if (settings.atmosphereEffect === "snow") {
          snowEffectCtrl.resume();
        }
        if (forceDesktopMaterial) {
          const html = document.documentElement;
          const shouldHaveNativeTransparent =
            settings.desktopMaterialMode !== "none" && !env.reducedTransparency;
          const alreadyTransparent =
            html.getAttribute("data-edgeever-window-transparent") === "true";
          // Only re-call host setMaterial when the transparent flag was actually dropped,
          // preventing Win11 DWM acrylic flash / color shift on every window focus click.
          if (shouldHaveNativeTransparent && !alreadyTransparent) {
            void syncDesktopWindowMaterial(true);
          }
        }
      } finally {
        isReasserting = false;
      }
    };

    const unwatchTheme = context.events.on("theme.changed", () => {
      applyAll();
      // Host theme switch may re-apply opaque inline tokens after tick; re-assert CSS once next frame.
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => reassertTransparency(false));
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reassertTransparency(true);
      }
    };
    const onWindowFocus = () => reassertTransparency(true);
    const onPageShow = () => reassertTransparency(true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onWindowFocus);
      window.addEventListener("pageshow", onPageShow);
    }

    let lastIsDark = document.documentElement.classList.contains("dark");
    const darkObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver((records) => {
            if (isReasserting) return;
            const html = document.documentElement;
            const classChanged = records.some((r) => r.attributeName === "class");
            if (classChanged) {
              const nextIsDark = html.classList.contains("dark");
              if (nextIsDark !== lastIsDark) {
                lastIsDark = nextIsDark;
                applyAll();
              }
              return;
            }
            const curCanvas = html.style.getPropertyValue("--workspace-canvas").trim();
            if (curCanvas !== "transparent") {
              reassertTransparency(false);
            }
          })
        : null;
    darkObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    const disposeBgPanel = context.ui.panels.register({
      id: BACKGROUND_PANEL_ID,
      title: "导入背景图片",
      purpose: "workflow",
      presentation: "dialog",
      mount(container) {
        return mountBackgroundImportDialog(container, {
          context,
          getBackground: () => customBg,
          onPreviewBackground: (next) => applyBackground(next),
          onUpdateBackground: async (next) => {
            const prev = customBg;
            await saveCustomBackground(context, next);
            if (prev.src !== next.src || prev.fit !== next.fit || prev.dim !== next.dim || prev.fileName !== next.fileName) {
              applyBackground(next);
            }
          },
        });
      },
    });

    const disposePanel = context.ui.panels.register({
      id: INSPECTOR_PANEL_ID,
      title: "液态玻璃 · 光学工坊",
      purpose: "preview",
      presentation: "dialog",
      mount(container) {
        return mountOpticalInspector(container, {
          context,
          enhancer,
          getSettings: () => settings,
          getBackground: () => customBg,
          onPatchSettings: patchSettings,
          onPreviewOpacity: (opacity) => {
            settings = { ...settings, glassOpacity: clamp(Math.round(opacity), 0, 85) };
            enhancer.update(settings, env);
          },
          onOpenBackgroundWindow: () => {
            void context.ui.panels.open(BACKGROUND_PANEL_ID);
          },
          onPreviewBackground: (next) => applyBackground(next),
          onUpdateBackground: async (next) => {
            await saveCustomBackground(context, next);
            applyBackground(next);
          },
          onTriggerScan: (el) => {
            scanCtrl.update(true, env.reducedMotion);
            scanCtrl.triggerOnElement(el);
          },
          subscribe: (fn) => {
            uiSubscribers.add(fn);
            return () => uiSubscribers.delete(fn);
          },
        });
      },
    });

    const disposeBgCmd = context.commands.register({
      id: "open-background-import",
      title: "导入 / 管理背景图片",
      run: () => context.ui.panels.open(BACKGROUND_PANEL_ID),
    });

    const disposeInspectorCmd = context.commands.register({
      id: "open-optical-inspector",
      title: "打开液态玻璃光学工坊",
      run: () => context.ui.panels.open(INSPECTOR_PANEL_ID),
    });

    const disposeCycleAtmosphereCmd = context.commands.register({
      id: "cycle-atmosphere-effect",
      title: "切换窗景氛围特效（关闭 / 玻璃雨滴 / 柔和飘雪）",
      run: async () => {
        const order: AtmosphereEffect[] = ["off", "rain", "snow"];
        const next = order[(order.indexOf(settings.atmosphereEffect) + 1) % order.length]!;
        await patchSettings({ atmosphereEffect: next });
        const labels: Record<AtmosphereEffect, string> = {
          off: "已关闭窗景氛围特效（纯净玻璃）",
          rain: "已切换为玻璃雨滴特效（Codrops）",
          snow: "已切换为柔和飘雪特效（Three.js）",
        };
        context.ui.showNotice(labels[next]);
      },
    });

    let disposeSidebarItem: (() => void) | null = null;
    try {
      const reg = context.ui.sidebar?.registerItem?.({
        id: "liquid-glass-studio",
        label: "液态玻璃",
        icon: "sparkles",
        onClick: () => context.ui.panels.open(INSPECTOR_PANEL_ID),
      });
      if (typeof reg === "function") {
        disposeSidebarItem = reg;
      } else if (reg && typeof reg.dispose === "function") {
        disposeSidebarItem = () => reg.dispose?.();
      }
    } catch {
      // Host without sidebar item registration API
    }

    const cleanup = () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onWindowFocus);
        window.removeEventListener("pageshow", onPageShow);
      }
      uiSubscribers.clear();
      disposeSidebarItem?.();
      darkObserver?.disconnect();
      unwatchEnv();
      unwatchSettings();
      unwatchTheme();
      disposeBgPanel();
      disposePanel();
      disposeBgCmd();
      disposeInspectorCmd();
      disposeCycleAtmosphereCmd();
      scanCtrl.dispose();
      readingEnhancer.dispose();
      enhancer.dispose();
      rainEffectCtrl.dispose();
      snowEffectCtrl.dispose();
      bgLayer.dispose();
      fallbackStyleEl?.remove();
      if (desktopMaterialApplied && desktopMaterialApplied !== "none" && context.ui.window) {
        void context.ui.window
          .setMaterial({ material: "none", transparentBackground: false })
          .catch(() => undefined);
        desktopMaterialApplied = "none";
      }
      if (activeDispose === cleanup) activeDispose = null;
    };

    activeDispose = cleanup;
    return cleanup;
  },

  deactivate() {
    if (activeDispose) {
      activeDispose();
      activeDispose = null;
    }
  },
};

export default plugin;

/**
 * EdgeEver Liquid Glass Appearance Plugin (v4.0.2)
 * - Clean colorless Liquid Glass + custom background import
 * - 5-way mutually exclusive window atmosphere: Off, Codrops Rain, Bokeh Snow,
 *   7-Pass Sumi-e Navier-Stokes Fluid, and 2D Wave Equation Ripples
 * - 5 cinematic WebGPU/TSL 3D floating widgets (with automatic WebGL2 fallback)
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
import {
  FloatingWebGpuWidgetController,
  PhysicsAtmosphereController,
} from "./studio-layers";
import { ThreeBokehSnowEffect } from "./three-snow";
import {
  CLARITY_OPACITY_PRESETS,
  DEFAULT_SETTINGS,
  parseGlassOpacity,
  parseNoteTextBgOpacity,
  type AppearanceMode,
  type AtmosphereEffect,
  type CustomBackgroundConfig,
  type CustomObjectAsset,
  type DesktopMaterialMode,
  type EdgeEverPlugin,
  type FluidPalette,
  type FontPreset,
  type GlassClarity,
  type InkBlueprintStyle,
  type LiquidGlassSettings,
  type MaterialPalette,
  type MemoListStyle,
  type ObjectPresetKey,
  type ObjectWidgetEffect,
  type ObjectWidgetSize,
  type OverlayIntensity,
  type PluginContext,
  type ReadingWidth,
  type RefractionStrength,
  type SurfaceMode,
} from "./types";

declare const __EE_LG_INLINE_CSS__: string | undefined;

const PLUGIN_ID = "com.stylekit.edgeever.liquid-glass";
const INSPECTOR_PANEL_ID = "liquid-glass-inspector";
const BACKGROUND_PANEL_ID = "liquid-glass-background";
const WEBGPU_PANEL_ID = "liquid-glass-webgpu-studio";
const FALLBACK_STYLE_ID = "ee-lg-inline-styles";
const CUSTOM_OBJECT_STORAGE_KEY = "custom_webgpu_object_asset_v1";

const VALID_ATMOSPHERES = new Set<AtmosphereEffect>(["off", "rain", "snow"]);
const VALID_FLUID_PALETTES = new Set<FluidPalette>(["ink", "aurora", "gold", "prism"]);
const VALID_INTENSITIES = new Set<OverlayIntensity>(["subtle", "balanced", "vivid"]);
const VALID_WIDGETS = new Set<ObjectWidgetEffect>([
  "off",
  "compute-particles",
  "dispersion-glass",
  "liquid-chrome",
  "shape-ascii",
  "ink-blueprint",
]);
const VALID_INK_STYLES = new Set<InkBlueprintStyle>(["ink", "blueprint", "topo"]);
const VALID_PRESETS = new Set<ObjectPresetKey>(["prism", "starburst", "rings"]);
const VALID_SIZES = new Set<ObjectWidgetSize>(["sm", "md", "lg"]);

function parseRangedNumber(raw: unknown, fallback: number, min: number, max: number): number {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim() !== ""
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(num)) return clamp(Math.round(fallback), min, max);
  return clamp(Math.round(num), min, max);
}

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
    pointerFluid,
    pointerWave,
    fluidPalette,
    physicsOpacity,
    physicsIntensity,
    objectWidgetEffect,
    inkBlueprintStyle,
    objectWidgetPreset,
    objectWidgetSize,
    glassClarity,
    glassOpacity,
    noteTextBgOpacity,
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
    context.settings.get("pointer_fluid").catch(() => null),
    context.settings.get("pointer_wave").catch(() => null),
    context.settings.get("fluid_palette").catch(() => null),
    context.settings.get("physics_opacity").catch(() => null),
    context.settings.get("physics_intensity").catch(() => null),
    context.settings.get("object_widget_effect").catch(() => null),
    context.settings.get("ink_blueprint_style").catch(() => null),
    context.settings.get("object_widget_preset").catch(() => null),
    context.settings.get("object_widget_size").catch(() => null),
    context.settings.get("glass_clarity").catch(() => null),
    context.settings.get("glass_opacity").catch(() => null),
    context.settings.get("note_text_bg_opacity").catch(() => null),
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
      typeof atmosphereEffect === "string" && VALID_ATMOSPHERES.has(atmosphereEffect as AtmosphereEffect)
        ? (atmosphereEffect as AtmosphereEffect)
        : DEFAULT_SETTINGS.atmosphereEffect,
    pointerFluid:
      typeof pointerFluid === "boolean"
        ? pointerFluid
        : atmosphereEffect === "fluid"
          ? true
          : DEFAULT_SETTINGS.pointerFluid,
    pointerWave:
      typeof pointerWave === "boolean"
        ? pointerWave
        : atmosphereEffect === "wave-ripple"
          ? true
          : DEFAULT_SETTINGS.pointerWave,
    fluidPalette:
      typeof fluidPalette === "string" && VALID_FLUID_PALETTES.has(fluidPalette as FluidPalette)
        ? (fluidPalette as FluidPalette)
        : DEFAULT_SETTINGS.fluidPalette,
    physicsOpacity: parseRangedNumber(physicsOpacity, DEFAULT_SETTINGS.physicsOpacity, 10, 100),
    physicsIntensity:
      typeof physicsIntensity === "string" && VALID_INTENSITIES.has(physicsIntensity as OverlayIntensity)
        ? (physicsIntensity as OverlayIntensity)
        : DEFAULT_SETTINGS.physicsIntensity,
    objectWidgetEffect:
      typeof objectWidgetEffect === "string" && VALID_WIDGETS.has(objectWidgetEffect as ObjectWidgetEffect)
        ? (objectWidgetEffect as ObjectWidgetEffect)
        : DEFAULT_SETTINGS.objectWidgetEffect,
    inkBlueprintStyle:
      typeof inkBlueprintStyle === "string" && VALID_INK_STYLES.has(inkBlueprintStyle as InkBlueprintStyle)
        ? (inkBlueprintStyle as InkBlueprintStyle)
        : DEFAULT_SETTINGS.inkBlueprintStyle,
    objectWidgetPreset:
      typeof objectWidgetPreset === "string" && VALID_PRESETS.has(objectWidgetPreset as ObjectPresetKey)
        ? (objectWidgetPreset as ObjectPresetKey)
        : DEFAULT_SETTINGS.objectWidgetPreset,
    objectWidgetSize:
      typeof objectWidgetSize === "string" && VALID_SIZES.has(objectWidgetSize as ObjectWidgetSize)
        ? (objectWidgetSize as ObjectWidgetSize)
        : DEFAULT_SETTINGS.objectWidgetSize,
    glassClarity: resolvedClarity,
    glassOpacity: resolvedOpacity,
    noteTextBgOpacity: parseNoteTextBgOpacity(noteTextBgOpacity, DEFAULT_SETTINGS.noteTextBgOpacity),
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
    let customObjectAsset: CustomObjectAsset | null = null;

    try {
      const savedObj = await context.storage?.get<{ src: string; fileName: string }>(
        CUSTOM_OBJECT_STORAGE_KEY,
      );
      if (savedObj && typeof savedObj.src === "string" && savedObj.src.startsWith("data:")) {
        customObjectAsset = {
          src: savedObj.src,
          fileName: savedObj.fileName || "custom",
          isObjectUrl: false,
        };
      }
    } catch {
      // Optional storage unavailable
    }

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
    const physicsEffectCtrl = new PhysicsAtmosphereController(document);
    const webgpuWidgetCtrl = new FloatingWebGpuWidgetController(document, {
      onCloseRequested: () => {
        void patchSettings({ objectWidgetEffect: "off" });
      },
      onOpenStudioRequested: () => {
        void context.ui.panels.open(WEBGPU_PANEL_ID);
      },
    });
    if (customObjectAsset) {
      webgpuWidgetCtrl.setCustomAsset(customObjectAsset);
    }

    if (settings.atmosphereEffect === "rain") {
      rainEffectCtrl.start();
    } else if (settings.atmosphereEffect === "snow") {
      snowEffectCtrl.start();
    }
    physicsEffectCtrl.update(settings, env.reducedMotion);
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

    webgpuWidgetCtrl.update(settings);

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

      // Rain and snow are mutually exclusive window backdrops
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

      // Pointer trails (fluid & wave) are independent and stackable with rain/snow
      physicsEffectCtrl.update(settings, env.reducedMotion);

      webgpuWidgetCtrl.update(settings);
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

    const selectCustomObjectAsset = async (next: CustomObjectAsset | null) => {
      if (customObjectAsset?.isObjectUrl && customObjectAsset.src !== next?.src) {
        URL.revokeObjectURL(customObjectAsset.src);
      }
      customObjectAsset = next;
      webgpuWidgetCtrl.setCustomAsset(next);
      try {
        if (next && !next.isObjectUrl) {
          await context.storage?.set(CUSTOM_OBJECT_STORAGE_KEY, {
            src: next.src,
            fileName: next.fileName,
          });
        } else if (!next) {
          await context.storage?.remove(CUSTOM_OBJECT_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      notifyUi();
    };

    let settingsLoadSeq = 0;
    let internalSettingWrites = 0;

    const previewSettings = (patch: Partial<LiquidGlassSettings>) => {
      settings = { ...settings, ...patch };
      applyAll();
    };

    const patchSettings = async (patch: Partial<LiquidGlassSettings>) => {
      const mapping: Array<[keyof LiquidGlassSettings, string]> = [
        ["surfaceMode", "surface_mode"],
        ["refractionStrength", "refraction_strength"],
        ["atmosphereEffect", "atmosphere_effect"],
        ["pointerFluid", "pointer_fluid"],
        ["pointerWave", "pointer_wave"],
        ["fluidPalette", "fluid_palette"],
        ["physicsOpacity", "physics_opacity"],
        ["physicsIntensity", "physics_intensity"],
        ["objectWidgetEffect", "object_widget_effect"],
        ["inkBlueprintStyle", "ink_blueprint_style"],
        ["objectWidgetPreset", "object_widget_preset"],
        ["objectWidgetSize", "object_widget_size"],
        ["glassClarity", "glass_clarity"],
        ["glassOpacity", "glass_opacity"],
        ["noteTextBgOpacity", "note_text_bg_opacity"],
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
        if (settings.pointerFluid || settings.pointerWave) {
          physicsEffectCtrl.resume();
        }
        webgpuWidgetCtrl.setPaused(false);
        webgpuWidgetCtrl.resize();
        if (forceDesktopMaterial) {
          const html = document.documentElement;
          const shouldHaveNativeTransparent =
            settings.desktopMaterialMode !== "none" && !env.reducedTransparency;
          const alreadyTransparent =
            html.getAttribute("data-edgeever-window-transparent") === "true";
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
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => reassertTransparency(false));
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reassertTransparency(true);
      } else {
        physicsEffectCtrl.setPaused(true);
        webgpuWidgetCtrl.setPaused(true);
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
            if (
              prev.src !== next.src ||
              prev.fit !== next.fit ||
              prev.dim !== next.dim ||
              prev.fileName !== next.fileName
            ) {
              applyBackground(next);
            }
          },
        });
      },
    });

    const createInspectorMount = (initialTab: "appearance" | "background" | "webgpu") => (
      container: HTMLElement,
    ) =>
      mountOpticalInspector(container, {
        context,
        enhancer,
        getSettings: () => settings,
        getBackground: () => customBg,
        getCustomObjectAsset: () => customObjectAsset,
        onPreviewSettings: previewSettings,
        onPatchSettings: patchSettings,
        onPreviewOpacity: (opacity) => {
          settings = { ...settings, glassOpacity: clamp(Math.round(opacity), 0, 85) };
          enhancer.update(settings, env);
        },
        onPreviewNoteTextBgOpacity: (opacity) => {
          settings = { ...settings, noteTextBgOpacity: clamp(Math.round(opacity), 0, 90) };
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
        onSelectCustomObjectAsset: selectCustomObjectAsset,
        onTriggerPhysicsBurst: () => physicsEffectCtrl.triggerBurst(),
        onTriggerScan: (el) => {
          scanCtrl.update(true, env.reducedMotion);
          scanCtrl.triggerOnElement(el);
        },
        subscribe: (fn) => {
          uiSubscribers.add(fn);
          return () => uiSubscribers.delete(fn);
        },
        initialTab,
      });

    const disposePanel = context.ui.panels.register({
      id: INSPECTOR_PANEL_ID,
      title: "液态玻璃 · 光学与 WebGPU 工坊",
      purpose: "preview",
      presentation: "dialog",
      mount: createInspectorMount("appearance"),
    });

    const disposeWebGpuPanel = context.ui.panels.register({
      id: WEBGPU_PANEL_ID,
      title: "液态玻璃 · WebGPU 3D 挂件工坊",
      purpose: "preview",
      presentation: "dialog",
      mount: createInspectorMount("webgpu"),
    });

    const disposeBgCmd = context.commands.register({
      id: "open-background-import",
      title: "导入 / 管理背景图片",
      run: () => context.ui.panels.open(BACKGROUND_PANEL_ID),
    });

    const disposeInspectorCmd = context.commands.register({
      id: "open-optical-inspector",
      title: "打开液态玻璃光学与 WebGPU 工坊",
      run: () => context.ui.panels.open(INSPECTOR_PANEL_ID),
    });

    const disposeWebGpuCmd = context.commands.register({
      id: "open-webgpu-widget-studio",
      title: "打开 WebGPU 3D 悬浮挂件工坊",
      run: () => context.ui.panels.open(WEBGPU_PANEL_ID),
    });

    const disposeCycleAtmosphereCmd = context.commands.register({
      id: "cycle-atmosphere-effect",
      title: "切换窗景氛围特效（关闭 / 雨滴 / 飘雪）",
      run: async () => {
        const order: AtmosphereEffect[] = ["off", "rain", "snow"];
        const next = order[(order.indexOf(settings.atmosphereEffect) + 1) % order.length]!;
        await patchSettings({ atmosphereEffect: next });
        const labels: Record<AtmosphereEffect, string> = {
          off: "已关闭窗景氛围特效（纯净玻璃）",
          rain: "已切换为玻璃雨滴特效（Codrops）",
          snow: "已切换为柔和飘雪特效（失焦散景）",
        };
        context.ui.showNotice(labels[next]);
      },
    });

    const disposeToggleFluidCmd = context.commands.register({
      id: "toggle-pointer-fluid",
      title: "开关鼠标指针拖影：极简水墨流体",
      run: async () => {
        const next = !settings.pointerFluid;
        await patchSettings({ pointerFluid: next });
        context.ui.showNotice(next ? "已开启极简水墨流体鼠标拖影" : "已关闭极简水墨流体鼠标拖影");
      },
    });

    const disposeToggleWaveCmd = context.commands.register({
      id: "toggle-pointer-wave",
      title: "开关鼠标指针拖影：真实干涉水波",
      run: async () => {
        const next = !settings.pointerWave;
        await patchSettings({ pointerWave: next });
        context.ui.showNotice(next ? "已开启真实干涉水波鼠标拖影" : "已关闭真实干涉水波鼠标拖影");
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
      disposeWebGpuPanel();
      disposeBgCmd();
      disposeInspectorCmd();
      disposeWebGpuCmd();
      disposeCycleAtmosphereCmd();
      disposeToggleFluidCmd();
      disposeToggleWaveCmd();
      scanCtrl.dispose();
      readingEnhancer.dispose();
      enhancer.dispose();
      rainEffectCtrl.dispose();
      snowEffectCtrl.dispose();
      physicsEffectCtrl.dispose();
      webgpuWidgetCtrl.dispose();
      if (customObjectAsset?.isObjectUrl) {
        URL.revokeObjectURL(customObjectAsset.src);
      }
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

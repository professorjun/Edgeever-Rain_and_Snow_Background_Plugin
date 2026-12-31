export type SurfaceMode = "clear" | "frosted";
export type RefractionStrength = "subtle" | "balanced" | "pronounced";
export type AtmosphereEffect = "off" | "rain" | "snow";
export type FluidPalette = "ink" | "aurora" | "gold" | "prism";
export type OverlayIntensity = "subtle" | "balanced" | "vivid";
export type ObjectEffectId =
  | "compute-particles"
  | "dispersion-glass"
  | "liquid-chrome"
  | "shape-ascii"
  | "ink-blueprint";
export type ObjectWidgetEffect = "off" | ObjectEffectId;
export type ObjectPresetKey = "prism" | "starburst" | "rings";
export type ObjectWidgetSize = "sm" | "md" | "lg";
export type InkBlueprintStyle = "ink" | "blueprint" | "topo";
export type GlassClarity = "ultra-clear" | "crystal" | "balanced";
export type BackgroundFit = "cover" | "contain";
export type DesktopMaterialMode = "mica" | "glass" | "none";
export type AppearanceMode = "auto" | "light" | "dark";
export type MaterialPalette = "marble" | "champagne" | "slate";
export type ReadingWidth = "focus" | "balanced" | "wide" | "full";
export type FontPreset = "system" | "serif" | "relaxed";
export type MemoListStyle = "cards" | "lines";

export interface CustomBackgroundConfig {
  src: string | null;
  fit: BackgroundFit;
  dim: number;
  fileName: string | null;
}

export interface CustomObjectAsset {
  src: string;
  fileName: string;
  isObjectUrl: boolean;
}

export interface MountedEffectHandle {
  resize?: () => void;
  destroy: () => void;
  triggerAction?: (x?: number, y?: number) => void;
  updateOptions?: (patch: { palette?: FluidPalette; intensity?: OverlayIntensity; isDark?: boolean }) => void;
  backend?: "webgpu" | "webgl2";
}

export const CLARITY_OPACITY_PRESETS: Record<GlassClarity, number> = {
  "ultra-clear": 0,
  crystal: 24,
  balanced: 48,
};

/**
 * Safely parses `glass_opacity` from either a number or numeric string (e.g. "0"),
 * preserving 0% strict transparency instead of falling back to a frosted preset.
 */
export function parseGlassOpacity(raw: unknown, fallback: number): number {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim() !== ""
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(num)) return Math.max(0, Math.min(85, Math.round(fallback)));
  return Math.max(0, Math.min(85, Math.round(num)));
}

export const TEXT_BG_OPACITY_PRESETS: Record<"clear" | "veil" | "paper", number> = {
  clear: 0,
  veil: 35,
  paper: 70,
};

/**
 * Safely parses `note_text_bg_opacity` (0%–90%) for the dedicated note reading-surface backdrop.
 */
export function parseNoteTextBgOpacity(raw: unknown, fallback = 0): number {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim() !== ""
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(num)) return Math.max(0, Math.min(90, Math.round(fallback)));
  return Math.max(0, Math.min(90, Math.round(num)));
}

export interface LiquidGlassSettings {
  surfaceMode: SurfaceMode;
  refractionStrength: RefractionStrength;
  atmosphereEffect: AtmosphereEffect;
  pointerFluid: boolean;
  pointerWave: boolean;
  fluidPalette: FluidPalette;
  physicsOpacity: number;
  physicsIntensity: OverlayIntensity;
  objectWidgetEffect: ObjectWidgetEffect;
  inkBlueprintStyle: InkBlueprintStyle;
  objectWidgetPreset: ObjectPresetKey;
  objectWidgetSize: ObjectWidgetSize;
  glassClarity: GlassClarity;
  glassOpacity: number;
  noteTextBgOpacity: number;
  opticalScan: boolean;
  desktopWindowMaterial: boolean;
  desktopMaterialMode: DesktopMaterialMode;
  appearanceMode: AppearanceMode;
  materialPalette: MaterialPalette;
  oledDark: boolean;
  readingWidth: ReadingWidth;
  fontPreset: FontPreset;
  autoHideScrollbar: boolean;
  memoListStyle: MemoListStyle;
  floatingOutline: boolean;
  readingProgress: boolean;
}

export const DEFAULT_SETTINGS: LiquidGlassSettings = {
  surfaceMode: "clear",
  refractionStrength: "balanced",
  atmosphereEffect: "off",
  pointerFluid: false,
  pointerWave: false,
  fluidPalette: "ink",
  physicsOpacity: 78,
  physicsIntensity: "balanced",
  objectWidgetEffect: "off",
  inkBlueprintStyle: "ink",
  objectWidgetPreset: "prism",
  objectWidgetSize: "md",
  glassClarity: "ultra-clear",
  glassOpacity: 0,
  noteTextBgOpacity: 0,
  opticalScan: false,
  desktopWindowMaterial: false,
  desktopMaterialMode: "none",
  appearanceMode: "auto",
  materialPalette: "marble",
  oledDark: false,
  readingWidth: "balanced",
  fontPreset: "system",
  autoHideScrollbar: false,
  memoListStyle: "cards",
  floatingOutline: true,
  readingProgress: true,
};

export interface PluginThemeState {
  appearance: "light" | "dark";
  activeThemeId: string | null;
  applied: boolean;
  tokens: Record<string, string>;
}

export interface PluginWindowCapabilities {
  platform: "darwin" | "win32" | "linux" | "web";
  supportsMaterial: boolean;
  materials: Array<"none" | "glass" | "mica" | "sidebar" | "hud">;
}

export interface PluginPanelMountContext {
  close(): void;
}

export interface PluginContext {
  pluginId: string;
  commands: {
    register(command: {
      id: string;
      title: string;
      listed?: boolean;
      menu?: boolean;
      run: () => void | Promise<void>;
    }): () => void;
  };
  settings: {
    get(key: string): Promise<string | number | boolean | null>;
    set(key: string, value: string | number | boolean): Promise<void>;
    remove(key: string): Promise<void>;
  };
  storage?: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  events: {
    on(event: "settings.changed", handler: (payload: { key: string }) => void): () => void;
    on(event: "theme.changed", handler: (payload: PluginThemeState) => void): () => void;
  };
  ui: {
    showNotice(message: string): void;
    theme: {
      get(): PluginThemeState;
    };
    window?: {
      getCapabilities(): Promise<PluginWindowCapabilities>;
      setMaterial(options: {
        material: "none" | "glass" | "mica" | "sidebar" | "hud";
        transparentBackground?: boolean;
      } | null): Promise<{ applied: boolean; material: string; transparentBackground: boolean }>;
    };
    panels: {
      register(panel: {
        id: string;
        title: string;
        purpose: "workflow" | "dashboard" | "preview" | "onboarding";
        presentation?: "dialog" | "fullscreen" | "workspace";
        mount(container: HTMLElement, ctx: PluginPanelMountContext): void | (() => void) | Promise<void | (() => void)>;
      }): () => void;
      open(panelId: string): void | Promise<void>;
    };
    sidebar?: {
      registerItem?: (item: {
        id: string;
        label: string;
        icon?: string;
        badge?: string | number;
        onClick: () => void | Promise<void>;
      }) => { update?: (patch: { active?: boolean; badge?: string | number }) => void; dispose?: () => void } | (() => void);
    };
  };
}

export interface EdgeEverPlugin {
  activate(context: PluginContext): void | (() => void) | Promise<void | (() => void)>;
  deactivate?(): void | Promise<void>;
}

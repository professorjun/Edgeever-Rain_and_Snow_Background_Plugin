/**
 * EdgeEver DOM surface enhancer.
 * Assigns glass roles to floating controls & transient Radix surfaces without
 * hijacking fixed/absolute positioning.
 */

import type { EnvironmentState } from "./env";
import { GlassFilterRegistry } from "./filter-registry";
import { clamp } from "./optics";
import { attachTactilePhysics, type TactileBinding } from "./physics";
import type { LiquidGlassSettings } from "./types";

export interface GlassOpacityVars {
  sidebarBg: string;
  listBg: string;
  editorBg: string;
  cardActiveBg: string;
  blurPx: string;
}

export interface NoteTextBgVars {
  bg: string;
  blurPx: string;
  border: string;
  shadow: string;
}

/**
 * Maps the 0%–90% note text backdrop slider onto a dedicated translucent
 * reading surface behind note body text (ProseMirror & Markdown source mode).
 */
export function computeNoteTextBgVars(
  opacityPercent: number,
  dark: boolean,
  oledDark = false,
): NoteTextBgVars {
  const pct = clamp(Math.round(opacityPercent), 0, 90);
  if (pct === 0) {
    return {
      bg: "transparent",
      blurPx: "0px",
      border: "transparent",
      shadow: "none",
    };
  }
  const p = pct / 100;
  const blur = Math.round((3 + p * 14) * 10) / 10;
  if (dark) {
    const base = oledDark ? "0, 0, 0" : "12, 16, 20";
    const borderA = clamp(0.08 + p * 0.14, 0.08, 0.22);
    return {
      bg: `rgba(${base}, ${p.toFixed(3)})`,
      blurPx: `${blur}px`,
      border: `rgba(255, 255, 255, ${borderA.toFixed(3)})`,
      shadow: "0 8px 28px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.14)",
    };
  }
  const borderA = clamp(0.28 + p * 0.44, 0.28, 0.72);
  return {
    bg: `rgba(255, 255, 255, ${p.toFixed(3)})`,
    blurPx: `${blur}px`,
    border: `rgba(255, 255, 255, ${borderA.toFixed(3)})`,
    shadow: "0 6px 22px rgba(12, 18, 24, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.78)",
  };
}

/**
 * Maps a continuous 0%–85% glass surface opacity slider onto coordinated
 * translucent panel fills and blur depth for light & dark themes.
 * Strictly 0% -> fully transparent (alpha 0, blur 0px, no frosted veil).
 */
export function computeGlassOpacityVars(
  opacityPercent: number,
  dark: boolean,
  oledDark = false,
): GlassOpacityVars {
  const pct = clamp(Math.round(opacityPercent), 0, 85);
  const darkBase = oledDark ? "0, 0, 0" : "12, 16, 20";
  const darkList = oledDark ? "0, 0, 0" : "14, 18, 22";
  if (pct === 0) {
    return {
      sidebarBg: dark ? `rgba(${darkBase}, 0.000)` : "rgba(255, 255, 255, 0.000)",
      listBg: dark ? `rgba(${darkList}, 0.000)` : "rgba(255, 255, 255, 0.000)",
      editorBg: dark ? `rgba(${darkBase}, 0.000)` : "rgba(252, 253, 254, 0.000)",
      cardActiveBg: dark ? "rgba(255, 255, 255, 0.060)" : "rgba(255, 255, 255, 0.140)",
      blurPx: "0px",
    };
  }

  const p = pct / 100;
  // Smooth ramp from 0px at 0% up to ~18px at 85% with zero sudden jump
  const blur = Math.round(p * 21.2 * 10) / 10;
  const editorBoost = Math.min(p * 1.4, 0.22);

  if (dark) {
    const sidebarA = clamp(p * 1.04, 0.01, 0.86);
    const listA = clamp(p * 1.18, 0.01, 0.88);
    const editorA = clamp(p + editorBoost, 0.02, 0.90);
    const cardA = clamp(0.06 + p * 0.34, 0.06, 0.36);
    return {
      sidebarBg: `rgba(${darkBase}, ${sidebarA.toFixed(3)})`,
      listBg: `rgba(${darkList}, ${listA.toFixed(3)})`,
      editorBg: `rgba(${darkBase}, ${editorA.toFixed(3)})`,
      cardActiveBg: `rgba(255, 255, 255, ${cardA.toFixed(3)})`,
      blurPx: `${blur}px`,
    };
  }

  const sidebarA = clamp(p * 0.80, 0.01, 0.82);
  const listA = clamp(p, 0.01, 0.85);
  const editorA = clamp(p + editorBoost, 0.02, 0.92);
  const cardA = clamp(0.14 + p * 0.88, 0.14, 0.88);
  return {
    sidebarBg: `rgba(255, 255, 255, ${sidebarA.toFixed(3)})`,
    listBg: `rgba(255, 255, 255, ${listA.toFixed(3)})`,
    editorBg: `rgba(252, 253, 254, ${editorA.toFixed(3)})`,
    cardActiveBg: `rgba(255, 255, 255, ${cardA.toFixed(3)})`,
    blurPx: `${blur}px`,
  };
}

export type GlassRole = "clear-bar" | "clear-button" | "search" | "tinted-menu" | "tinted-dialog";

interface ManagedSurface {
  role: GlassRole;
  filterKey: string | null;
  filterEpoch?: number;
}

const ROLE_ATTR = "data-ee-lg-role";
const TACTILE_ATTR = "data-ee-lg-tactile";
const POS_REL_ATTR = "data-ee-lg-pos-rel";

const SELECTOR_RULES: Array<{ selector: string; role: GlassRole; tactile: boolean }> = [
  { selector: ".edgeever-create-memo-split", role: "clear-bar", tactile: true },
  {
    selector:
      '#edgeever-notebook-sidebar nav[aria-label="辅助入口"], #edgeever-notebook-sidebar nav[aria-label*="Utility"], #edgeever-notebook-sidebar nav[aria-label*="Quick"]',
    role: "clear-bar",
    tactile: false,
  },
  {
    selector:
      '#edgeever-notebook-sidebar nav[aria-label="辅助入口"] > button, #edgeever-notebook-sidebar nav[aria-label="辅助入口"] > a, #edgeever-notebook-sidebar nav[aria-label*="Utility"] > button',
    role: "clear-button",
    tactile: true,
  },
  {
    selector:
      '.edgeever-workspace-editor button[class*="rounded-full"][class*="shadow"], .edgeever-workspace-shell button[class*="fixed"][class*="rounded-full"]',
    role: "clear-button",
    tactile: true,
  },
  {
    selector:
      '.edgeever-workspace-editor div[class*="absolute"][class*="bottom-"][class*="rounded"], .edgeever-workspace-editor div[class*="fixed"][class*="bottom-"][class*="rounded"]',
    role: "clear-bar",
    tactile: false,
  },
  { selector: '[data-ee-lg-surface="clear-bar"]', role: "clear-bar", tactile: true },
  { selector: '[data-ee-lg-surface="clear-button"]', role: "clear-button", tactile: true },
  { selector: '[data-ee-lg-surface="search"]', role: "search", tactile: false },
  { selector: '[data-ee-lg-surface="tinted-menu"]', role: "tinted-menu", tactile: false },
  {
    selector:
      '[data-radix-popper-content-wrapper] > [role="menu"], [data-radix-popper-content-wrapper] > [role="listbox"], [data-radix-popper-content-wrapper] > [data-state="open"]:not([role="tooltip"])',
    role: "tinted-menu",
    tactile: false,
  },
  {
    selector: '[role="dialog"][data-state="open"]:not([data-ee-lg-solid="true"])',
    role: "tinted-dialog",
    tactile: false,
  },
];

function bezelForRole(role: GlassRole, height: number): number {
  switch (role) {
    case "clear-button":
      return Math.min(20, Math.max(10, height * 0.36));
    case "clear-bar":
      return Math.min(22, Math.max(11, height * 0.34));
    case "search":
      return Math.min(18, Math.max(10, height * 0.30));
    case "tinted-menu":
      return 18;
    case "tinted-dialog":
      return 20;
  }
}

function radiusForRole(role: GlassRole, el: HTMLElement, width: number, height: number): number {
  const halfMin = Math.min(width, height) / 2;
  if (role === "clear-bar" || role === "clear-button" || role === "search") {
    return halfMin;
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const parsed = Number.parseFloat(window.getComputedStyle(el).borderRadius || "");
    if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, halfMin);
  }
  return role === "tinted-dialog" ? 24 : 22;
}

export class EdgeEverGlassEnhancer {
  private readonly doc: Document;
  private readonly registry: GlassFilterRegistry;
  private readonly managed = new Map<HTMLElement, ManagedSurface>();
  private readonly onOverlayOpened?: (el: HTMLElement) => void;
  private settings: LiquidGlassSettings;
  private env: EnvironmentState;
  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private tactile: TactileBinding | null = null;
  private scanScheduled = false;

  constructor(
    doc: Document,
    settings: LiquidGlassSettings,
    env: EnvironmentState,
    onOverlayOpened?: (el: HTMLElement) => void,
  ) {
    this.doc = doc;
    this.settings = settings;
    this.env = env;
    this.onOverlayOpened = onOverlayOpened;
    this.registry = new GlassFilterRegistry(doc);
  }

  start(): void {
    this.applyRootAttributes();
    this.tactile = attachTactilePhysics(
      this.doc.documentElement,
      () => this.env.reducedMotion,
      () => this.env.finePointer,
    );

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (this.managed.has(el)) this.refreshElementFilter(el);
        }
      });
    }

    if (typeof MutationObserver !== "undefined") {
      this.mutationObserver = new MutationObserver((records) => {
        const relevant = records.some((rec) => {
          const target = rec.target;
          if (!(target instanceof Element)) return true;
          const id = target.id || "";
          if (id.startsWith("edgeever-liquid-glass-") || id.startsWith("ee-lg-desktop-")) {
            return false;
          }
          if (
            target.closest(
              "#edgeever-liquid-glass-scan, #edgeever-liquid-glass-codrops-rain, #edgeever-liquid-glass-three-snow, #edgeever-liquid-glass-custom-bg, #edgeever-liquid-glass-physics-layer, #edgeever-liquid-glass-webgpu-widget",
            )
          ) {
            return false;
          }
          return true;
        });
        if (relevant) this.scheduleScan();
      });
      this.mutationObserver.observe(this.doc.body ?? this.doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-state", "data-ee-lg-surface"],
      });
    }

    this.scan();
  }

  update(settings: LiquidGlassSettings, env: EnvironmentState): void {
    this.settings = settings;
    this.env = env;
    this.applyRootAttributes();
    this.refreshAllFilters();
    this.scan();
  }

  /** Re-asserts all root transparency attributes, CSS variables, and filters after tab/window switch. */
  reassert(): void {
    this.applyRootAttributes();
    this.refreshAllFilters();
    this.scan();
  }

  getStats(): { managedCount: number; activeFilters: number; engine: "svg" | "frost" | "opaque" } {
    return {
      managedCount: this.managed.size,
      activeFilters: this.registry.getActiveCount(),
      engine: this.resolveEngine(),
    };
  }

  resolveEngine(): "svg" | "frost" | "opaque" {
    if (this.env.reducedTransparency || this.env.forcedColors) return "opaque";
    if (this.settings.surfaceMode === "clear" && this.env.supportsBackdropSvg) return "svg";
    return "frost";
  }

  private applyRootAttributes(): void {
    const html = this.doc.documentElement;
    const engine = this.resolveEngine();
    const setAttr = (name: string, value: string) => {
      if (html.getAttribute(name) !== value) {
        html.setAttribute(name, value);
      }
    };
    const setVar = (name: string, value: string) => {
      if (html.style.getPropertyValue(name) !== value) {
        html.style.setProperty(name, value);
      }
    };

    setAttr("data-ee-lg-active", "true");
    setAttr("data-ee-lg-mode", this.settings.surfaceMode);
    setAttr("data-ee-lg-engine", engine);
    setAttr("data-ee-lg-clarity", this.settings.glassClarity);
    setAttr("data-ee-lg-opacity", String(clamp(Math.round(this.settings.glassOpacity), 0, 85)));
    setAttr(
      "data-ee-lg-text-bg-opacity",
      String(clamp(Math.round(this.settings.noteTextBgOpacity), 0, 90)),
    );
    setAttr("data-ee-lg-strength", this.settings.refractionStrength);
    setAttr("data-ee-lg-appearance", this.settings.appearanceMode);
    setAttr("data-ee-lg-palette", this.settings.materialPalette);
    setAttr("data-ee-lg-oled", this.settings.oledDark ? "true" : "false");
    setAttr("data-ee-lg-width", this.settings.readingWidth);
    setAttr("data-ee-lg-font", this.settings.fontPreset);
    setAttr("data-ee-lg-hide-scrollbar", this.settings.autoHideScrollbar ? "true" : "false");
    setAttr("data-ee-lg-list-style", this.settings.memoListStyle);
    setAttr("data-ee-lg-reduced-motion", this.env.reducedMotion ? "true" : "false");
    setAttr("data-ee-lg-reduced-transparency", this.env.reducedTransparency ? "true" : "false");

    const effectiveDark =
      this.settings.appearanceMode === "dark"
        ? true
        : this.settings.appearanceMode === "light"
          ? false
          : html.classList.contains("dark");
    const vars = computeGlassOpacityVars(
      this.settings.glassOpacity,
      effectiveDark,
      effectiveDark && this.settings.oledDark,
    );
    setVar("--ee-lg-pane-sidebar-bg", vars.sidebarBg);
    setVar("--ee-lg-pane-list-bg", vars.listBg);
    setVar("--ee-lg-pane-editor-bg", vars.editorBg);
    setVar("--ee-lg-card-active-bg", vars.cardActiveBg);
    setVar("--ee-lg-pane-blur", vars.blurPx);
    // Inline host workspace surface tokens so host theme re-application after focus/tab switch
    // cannot override transparent canvas/panes back to opaque fills.
    setVar("--workspace-canvas", "transparent");
    setVar("--workspace-sidebar", vars.sidebarBg);
    setVar("--workspace-memo-list", vars.listBg);
    setVar("--workspace-editor", vars.editorBg);

    const textBg = computeNoteTextBgVars(
      this.settings.noteTextBgOpacity,
      effectiveDark,
      effectiveDark && this.settings.oledDark,
    );
    setVar("--ee-lg-text-bg", textBg.bg);
    setVar("--ee-lg-text-bg-blur", textBg.blurPx);
    setVar("--ee-lg-text-bg-border", textBg.border);
    setVar("--ee-lg-text-bg-shadow", textBg.shadow);
  }

  private scheduleScan(): void {
    if (this.scanScheduled) return;
    this.scanScheduled = true;
    const raf =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16);
    raf(() => {
      this.scanScheduled = false;
      this.scan();
    });
  }

  scan(): void {
    const found = new Map<HTMLElement, { role: GlassRole; tactile: boolean }>();

    const searchInputs = this.doc.querySelectorAll<HTMLInputElement>(
      '.edgeever-workspace-memo-list input[role="searchbox"], .edgeever-workspace-shell input[type="search"]',
    );
    for (const input of searchInputs) {
      const container = input.closest<HTMLElement>("div, label") ?? input;
      if (!found.has(container)) {
        found.set(container, { role: "search", tactile: false });
      }
    }

    for (const rule of SELECTOR_RULES) {
      const nodes = this.doc.querySelectorAll<HTMLElement>(rule.selector);
      for (const el of nodes) {
        if (el.closest(".ProseMirror, .edgeever-markdown-source-editor, .x6-graph-svg")) continue;
        if (!found.has(el)) {
          found.set(el, { role: rule.role, tactile: rule.tactile });
        }
      }
    }

    for (const [el] of this.managed) {
      if (!el.isConnected || !found.has(el)) {
        this.unmanage(el);
      }
    }

    for (const [el, spec] of found) {
      const existing = this.managed.get(el);
      if (!existing) {
        el.setAttribute(ROLE_ATTR, spec.role);
        if (spec.tactile) el.setAttribute(TACTILE_ATTR, "true");
        if (
          (spec.role === "clear-bar" || spec.role === "clear-button") &&
          typeof window !== "undefined" &&
          typeof window.getComputedStyle === "function" &&
          window.getComputedStyle(el).position === "static"
        ) {
          el.setAttribute(POS_REL_ATTR, "true");
        }
        this.managed.set(el, { role: spec.role, filterKey: null });
        this.resizeObserver?.observe(el);
        this.refreshElementFilter(el);
        if (spec.role === "tinted-dialog" || spec.role === "tinted-menu") {
          this.onOverlayOpened?.(el);
        }
      } else if (existing.role !== spec.role) {
        existing.role = spec.role;
        el.setAttribute(ROLE_ATTR, spec.role);
        this.refreshElementFilter(el);
      }
    }
  }

  private refreshAllFilters(): void {
    for (const [el] of this.managed) {
      this.refreshElementFilter(el);
    }
  }

  private refreshElementFilter(el: HTMLElement): void {
    const state = this.managed.get(el);
    if (!state) return;

    const engine = this.resolveEngine();
    const forceMode = el.getAttribute("data-ee-lg-override-mode");
    const useSvg =
      engine === "svg" &&
      forceMode !== "frosted" &&
      (forceMode === "clear" || this.settings.surfaceMode === "clear");

    if (!useSvg) {
      if (state.filterKey) {
        this.registry.release(state.filterKey, state.filterEpoch);
        state.filterKey = null;
        state.filterEpoch = undefined;
      }
      el.style.removeProperty("--ee-lg-filter");
      return;
    }

    const rect = el.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : el.offsetWidth || 120;
    const height = rect.height > 0 ? rect.height : el.offsetHeight || 44;
    if (width < 16 || height < 16) return;

    const variant: "clear" | "tinted" =
      state.role === "clear-bar" || state.role === "clear-button" ? "clear" : "tinted";
    const radius = radiusForRole(state.role, el, width, height);
    const bezel = bezelForRole(state.role, height);

    const { filterId, key, epoch } = this.registry.acquire({
      width,
      height,
      radius,
      bezel,
      variant,
      strength: this.settings.refractionStrength,
      dpr: this.env.dpr,
    });

    if (state.filterKey && (state.filterKey !== key || state.filterEpoch !== epoch)) {
      this.registry.release(state.filterKey, state.filterEpoch);
    }
    state.filterKey = key;
    state.filterEpoch = epoch;
    el.style.setProperty("--ee-lg-filter", `url(#${filterId})`);
  }

  private unmanage(el: HTMLElement): void {
    const state = this.managed.get(el);
    if (!state) return;
    if (state.filterKey) this.registry.release(state.filterKey, state.filterEpoch);
    this.resizeObserver?.unobserve(el);
    el.removeAttribute(ROLE_ATTR);
    el.removeAttribute(TACTILE_ATTR);
    el.removeAttribute(POS_REL_ATTR);
    el.removeAttribute("data-ee-lg-pressed");
    el.style.removeProperty("--ee-lg-filter");
    el.style.removeProperty("--ee-lg-glint-x");
    el.style.removeProperty("--ee-lg-glint-y");
    el.style.removeProperty("--ee-lg-glint-angle");
    el.style.removeProperty("--ee-lg-drag-sx");
    el.style.removeProperty("--ee-lg-drag-sy");
    el.style.removeProperty("--ee-lg-drag-tx");
    this.managed.delete(el);
  }

  dispose(): void {
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.tactile?.dispose();
    this.tactile = null;

    for (const el of Array.from(this.managed.keys())) {
      this.unmanage(el);
    }
    this.registry.dispose();

    const html = this.doc.documentElement;
    for (const attr of [
      "data-ee-lg-active",
      "data-ee-lg-mode",
      "data-ee-lg-engine",
      "data-ee-lg-clarity",
      "data-ee-lg-opacity",
      "data-ee-lg-text-bg-opacity",
      "data-ee-lg-strength",
      "data-ee-lg-reduced-motion",
      "data-ee-lg-reduced-transparency",
    ]) {
      html.removeAttribute(attr);
    }
    for (const prop of [
      "--ee-lg-pane-sidebar-bg",
      "--ee-lg-pane-list-bg",
      "--ee-lg-pane-editor-bg",
      "--ee-lg-card-active-bg",
      "--ee-lg-pane-blur",
      "--workspace-canvas",
      "--workspace-sidebar",
      "--workspace-memo-list",
      "--workspace-editor",
      "--ee-lg-text-bg",
      "--ee-lg-text-bg-blur",
      "--ee-lg-text-bg-border",
      "--ee-lg-text-bg-shadow",
    ]) {
      html.style.removeProperty(prop);
    }
  }
}

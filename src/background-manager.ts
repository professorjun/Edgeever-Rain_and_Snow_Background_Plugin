/**
 * Custom background layer & persistence manager.
 * - Zero procedural fake buildings or neon gradients: when no image is imported,
 *   renders a clean neutral canvas matching EdgeEver light/dark mode.
 * - Supports local file upload (downscaled cleanly to <= 2048px WebP/JPEG for fast
 *   storage), remote image URLs, fit mode (cover/contain), brightness tuning, and clear.
 */

import { clamp } from "./optics";
import type { CustomBackgroundConfig, PluginContext } from "./types";

const STORAGE_KEY = "custom_background_v1";
const FALLBACK_LS_KEY = "ee_lg_custom_background_v1";

export const DEFAULT_CUSTOM_BG: CustomBackgroundConfig = {
  src: null,
  fit: "cover",
  dim: 0,
  fileName: null,
};

function isAllowedBackgroundSrc(raw: string): boolean {
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function normalizeCustomBg(raw: unknown): CustomBackgroundConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CUSTOM_BG };
  const obj = raw as Record<string, unknown>;
  const trimmedSrc = typeof obj.src === "string" ? obj.src.trim() : "";
  const src = trimmedSrc && isAllowedBackgroundSrc(trimmedSrc) ? trimmedSrc : null;
  const fit = obj.fit === "contain" ? "contain" : "cover";
  const dim = typeof obj.dim === "number" && Number.isFinite(obj.dim) ? clamp(Math.round(obj.dim), 0, 65) : 0;
  const fileName = typeof obj.fileName === "string" && obj.fileName.trim() ? obj.fileName.trim() : null;
  return { src, fit, dim, fileName };
}

export async function loadCustomBackground(context: PluginContext): Promise<CustomBackgroundConfig> {
  if (context.storage) {
    try {
      const saved = await context.storage.get<CustomBackgroundConfig>(STORAGE_KEY);
      if (saved) return normalizeCustomBg(saved);
    } catch {
      // Fallback to localStorage below
    }
  }
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(FALLBACK_LS_KEY);
      if (raw) return normalizeCustomBg(JSON.parse(raw));
    } catch {
      // Ignore corrupt storage
    }
  }
  return { ...DEFAULT_CUSTOM_BG };
}

export async function saveCustomBackground(
  context: PluginContext,
  config: CustomBackgroundConfig,
): Promise<void> {
  const normalized = normalizeCustomBg(config);
  let storedPrimary = false;
  let storedFallback = false;

  if (context.storage) {
    try {
      if (normalized.src) await context.storage.set(STORAGE_KEY, normalized);
      else await context.storage.remove(STORAGE_KEY);
      storedPrimary = true;
      // Clear legacy localStorage fallback once primary storage succeeds so old images never resurrect.
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.removeItem(FALLBACK_LS_KEY);
        } catch {
          // Ignore secondary cleanup error
        }
      }
    } catch {
      // If plugin storage failed, attempt to clear stale value so fallback does not diverge.
      try {
        await context.storage.remove(STORAGE_KEY);
      } catch {
        // Ignore secondary cleanup error
      }
    }
  }

  if (!storedPrimary && typeof localStorage !== "undefined") {
    try {
      if (normalized.src) localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(normalized));
      else localStorage.removeItem(FALLBACK_LS_KEY);
      storedFallback = true;
    } catch {
      // Quota exceeded on localStorage
    }
  }

  if (normalized.src && !storedPrimary && !storedFallback) {
    throw new Error("图片体积超过浏览器本地存储上限，请换一张较小的图片或改用图片链接。");
  }
}

const MAX_DATA_URL_CHARS = 900_000;

/**
 * Downscales an uploaded local image file so it loads instantaneously and fits
 * comfortably within browser storage quotas while staying crisp on 2K screens.
 */
export function compressImageFileToDataUrl(file: File, maxDimension = 2048): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取所选图片文件。"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("所选文件不是有效的图片格式。"));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const safeMax = Number.isFinite(maxDimension) && maxDimension > 0 ? maxDimension : 2048;
        const encodeAt = (limit: number, quality: number): string | null => {
          const scale = Math.min(1, limit / Math.max(w, h));
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement("canvas");
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext("2d");
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, tw, th);
          const webp = canvas.toDataURL("image/webp", quality);
          if (webp.startsWith("data:image/webp")) return webp;
          return canvas.toDataURL("image/jpeg", quality);
        };

        const steps: Array<[number, number]> = [
          [safeMax, 0.85],
          [Math.min(safeMax, 1440), 0.78],
          [Math.min(safeMax, 1080), 0.70],
        ];
        let best: string | null = null;
        for (const [limit, q] of steps) {
          const encoded = encodeAt(limit, q);
          if (encoded === null) break;
          best = encoded;
          if (best.length <= MAX_DATA_URL_CHARS) break;
        }
        if (!best) {
          reject(new Error("当前浏览器无法压缩该图片，请换一张较小的图片或改用图片链接。"));
          return;
        }
        if (best.length > MAX_DATA_URL_CHARS) {
          reject(new Error("图片压缩后仍超出本地存储上限，请换一张更小的图片或改用图片链接。"));
          return;
        }
        resolve(best);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export class CustomBackgroundLayer {
  private readonly doc: Document;
  private root: HTMLDivElement | null = null;
  private imgEl: HTMLImageElement | null = null;
  private scrimEl: HTMLDivElement | null = null;
  private config: CustomBackgroundConfig;

  constructor(doc: Document, config: CustomBackgroundConfig) {
    this.doc = doc;
    this.config = config;
  }

  start(): void {
    if (this.root?.isConnected) return;
    const root = this.doc.createElement("div");
    root.id = "edgeever-liquid-glass-custom-bg";
    root.setAttribute("aria-hidden", "true");
    root.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;overflow:hidden;";

    const img = this.doc.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;user-select:none;";

    const scrim = this.doc.createElement("div");
    scrim.style.cssText = "position:absolute;inset:0;pointer-events:none;";

    root.append(img, scrim);
    (this.doc.body ?? this.doc.documentElement).prepend(root);
    this.root = root;
    this.imgEl = img;
    this.scrimEl = scrim;
    this.apply();
  }

  update(config: CustomBackgroundConfig): void {
    this.config = normalizeCustomBg(config);
    if (!this.root || !this.root.isConnected) {
      this.start();
      return;
    }
    this.apply();
  }

  reassert(): void {
    if (!this.root || !this.root.isConnected) {
      this.start();
      return;
    }
    this.apply();
  }

  private apply(): void {
    if (!this.root || !this.imgEl || !this.scrimEl) return;
    const hasSrc = Boolean(this.config.src);
    this.doc.documentElement.setAttribute("data-ee-lg-has-bg", hasSrc ? "true" : "false");

    if (hasSrc && this.config.src) {
      if (this.imgEl.getAttribute("src") !== this.config.src) {
        this.imgEl.src = this.config.src;
      }
      this.imgEl.style.display = "block";
      this.imgEl.style.objectFit = this.config.fit;
      this.scrimEl.style.background =
        this.config.dim > 0 ? `rgba(0, 0, 0, ${(this.config.dim / 100).toFixed(2)})` : "transparent";
    } else {
      this.imgEl.removeAttribute("src");
      this.imgEl.style.display = "none";
      this.scrimEl.style.background = "transparent";
    }
  }

  dispose(): void {
    this.doc.documentElement.removeAttribute("data-ee-lg-has-bg");
    this.root?.remove();
    this.root = null;
    this.imgEl = null;
    this.scrimEl = null;
  }
}

/**
 * Environment and accessibility capability detection for Liquid Glass.
 * Adapted from glassy-liquid (MIT, Copyright (c) 2026 thirtynine).
 */

export interface EnvironmentState {
  supportsBackdropSvg: boolean;
  supportsBackdropFilter: boolean;
  reducedMotion: boolean;
  reducedTransparency: boolean;
  forcedColors: boolean;
  finePointer: boolean;
  dpr: number;
}

const isBrowser = (): boolean => typeof window !== "undefined" && typeof document !== "undefined";

export function cssSupports(property: string, value: string): boolean {
  return (
    isBrowser() &&
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports(property, value)
  );
}

/**
 * Only Chromium-based engines (Chrome, Edge, Electron, Android WebView) execute
 * `backdrop-filter: url(#svg-filter)` against live page pixels. WebKit parses
 * the declaration without applying SVG displacement and Gecko lacks support.
 */
export function detectBackdropSvgSupport(navOverride?: {
  userAgent?: string;
  maxTouchPoints?: number;
  userAgentData?: { brands?: Array<{ brand: string }> };
}): boolean {
  if (!isBrowser()) return false;
  const nav = (navOverride ?? navigator) as Navigator & {
    userAgentData?: { brands?: Array<{ brand: string }> };
  };
  const brands = nav.userAgentData?.brands;
  let isChromium: boolean;
  if (brands && brands.length > 0) {
    isChromium = brands.some((entry) =>
      /Chromium|Google Chrome|Microsoft Edge|Opera|Brave/i.test(entry.brand),
    );
  } else {
    const ua = nav.userAgent ?? "";
    const isIos =
      /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
    isChromium = !isIos && /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
  }
  return isChromium && cssSupports("backdrop-filter", "url(#lg-probe)");
}

export function detectBackdropFilterSupport(): boolean {
  return (
    cssSupports("backdrop-filter", "blur(1px)") ||
    cssSupports("-webkit-backdrop-filter", "blur(1px)")
  );
}

function matchMediaSafe(query: string): boolean {
  return isBrowser() && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

export function readEnvironmentState(): EnvironmentState {
  const rawDpr = isBrowser() ? window.devicePixelRatio || 1 : 1;
  return {
    supportsBackdropSvg: detectBackdropSvgSupport(),
    supportsBackdropFilter: detectBackdropFilterSupport(),
    reducedMotion: matchMediaSafe("(prefers-reduced-motion: reduce)"),
    reducedTransparency: matchMediaSafe("(prefers-reduced-transparency: reduce)"),
    forcedColors: matchMediaSafe("(forced-colors: active)"),
    finePointer: matchMediaSafe("(hover: hover) and (pointer: fine)"),
    dpr: Math.max(1, Math.min(2, Math.round(rawDpr * 2) / 2)),
  };
}

export function watchEnvironment(onChange: (state: EnvironmentState) => void): () => void {
  if (!isBrowser() || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const queries = [
    "(prefers-reduced-motion: reduce)",
    "(prefers-reduced-transparency: reduce)",
    "(forced-colors: active)",
    "(hover: hover) and (pointer: fine)",
  ];
  const handler = () => onChange(readEnvironmentState());
  const lists = queries.map((q) => {
    const mql = window.matchMedia(q);
    mql.addEventListener("change", handler);
    return mql;
  });
  return () => {
    for (const mql of lists) mql.removeEventListener("change", handler);
  };
}

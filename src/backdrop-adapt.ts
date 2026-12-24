/**
 * Adaptive backdrop luminance & contrast sampling.
 * Adapted from bilalgursen/liquid-glass (`glass-adapt.ts`, MIT) and
 * unzoid/liquid-glass (`core/adapt.ts`, MIT). Zero external dependencies.
 *
 * Samples a jittered 16x16 grid over the imported background image to compute
 * mean luminance, contrast, bright share, and fine detail so glass contrast
 * and snowfall polarity adapt automatically (e.g. bright wallpapers never hide
 * white snowflakes, dark wallpapers never lose crisp glass rims).
 */

export interface BackdropLevels {
  /** Mean luminance in [0, 1]. */
  luma: number;
  /** Luminance contrast (2 * stddev, clamped to [0, 1]). */
  contrast: number;
  /** Fraction of bright samples (luma >= 0.6). */
  bright: number;
  /** Mean local luminance gradient (fine detail / text density). */
  detail: number;
}

export interface AdaptiveGlassTuning {
  /** 0 = use dark-on-light contrast (bright backdrop), 1 = use light-on-dark contrast. */
  useBrightParticles: number;
  /** Extra scrim darkening (0..0.32) to preserve text legibility over busy/bright photos. */
  extraDim: number;
}

const GRID = 16;
const MAX_SAMPLE_SIDE = 192;

const smoothstep = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * Pure pixel-buffer luminance analyzer (unit-testable without DOM/canvas).
 */
export function computeLevelsFromRgba(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number,
): BackdropLevels {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const at = (x: number, y: number): number => {
    const cx = Math.min(w - 1, Math.max(0, x));
    const cy = Math.min(h - 1, Math.max(0, y));
    const i = (cy * w + cx) * 4;
    return (0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0)) / 255;
  };

  let sum = 0;
  let squares = 0;
  let bright = 0;
  let detail = 0;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      // Deterministic jitter avoids aliasing onto horizontal text/grid lines.
      const a = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const b = Math.abs(Math.sin(x * 39.3468 + y * 11.135) * 43758.5453) % 1;
      const px = Math.floor(((x + a) / GRID) * w);
      const py = Math.floor(((y + b) / GRID) * h);
      const l = at(px, py);
      detail +=
        Math.abs((at(px + 1, py) + at(px + 2, py)) * 0.5 - l) +
        Math.abs((at(px, py + 1) + at(px, py + 2)) * 0.5 - l);
      sum += l;
      squares += l * l;
      if (l >= 0.6) bright += 1;
    }
  }

  const n = GRID * GRID;
  const luma = sum / n;
  const variance = Math.max(0, squares / n - luma * luma);
  return {
    luma,
    contrast: Math.min(1, 2 * Math.sqrt(variance)),
    bright: bright / n,
    detail: Math.min(1, (2 * detail) / n),
  };
}

/**
 * Samples a loaded image element onto a tiny offscreen canvas.
 * Returns null if the image is cross-origin tainted or canvas 2D is unavailable.
 */
export function sampleImageBackdropLevels(
  doc: Document,
  img: HTMLImageElement,
): BackdropLevels | null {
  try {
    const iw = img.naturalWidth || img.width || 0;
    const ih = img.naturalHeight || img.height || 0;
    if (iw <= 0 || ih <= 0) return null;
    const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(iw, ih));
    const tw = Math.max(2, Math.round(iw * scale));
    const th = Math.max(2, Math.round(ih * scale));
    const canvas = doc.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, tw, th);
    const imgData = ctx.getImageData(0, 0, tw, th);
    return computeLevelsFromRgba(imgData.data, tw, th);
  } catch {
    return null;
  }
}

/**
 * Converts backdrop measurements into gentle adaptive tuning for particles & glass veil.
 */
export function computeAdaptiveGlassTuning(
  levels: BackdropLevels | null,
  isDarkTheme: boolean,
): AdaptiveGlassTuning {
  if (!levels) {
    return {
      useBrightParticles: isDarkTheme ? 1 : 0,
      extraDim: 0,
    };
  }
  // Smoothly blend to cool-blue dark-contrast snowflakes on bright wallpapers (luma > 0.62)
  const useBrightParticles = 1 - smoothstep(0.56, 0.78, levels.luma);
  const busy = smoothstep(0.12, 0.42, levels.detail);
  const extraDim = isDarkTheme
    ? Math.min(0.32, 0.22 * smoothstep(0.35, 0.80, levels.luma) + 0.14 * busy)
    : Math.min(0.12, 0.08 * busy);
  return {
    useBrightParticles,
    extraDim,
  };
}

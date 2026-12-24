import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  computeAdaptiveGlassTuning,
  computeLevelsFromRgba,
} from "../src/backdrop-adapt";
import { computeGlassOpacityVars } from "../src/enhancer";
import { estimateReadingTime } from "../src/reading-enhancer";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function makeSolidRgba(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

describe("Adaptive backdrop luminance (bilalgursen/liquid-glass & unzoid MIT)", () => {
  it("measures white, black, and checkerboard contrast accurately", () => {
    const white = computeLevelsFromRgba(makeSolidRgba(32, 32, 255, 255, 255), 32, 32);
    expect(white.luma).toBeCloseTo(1, 3);
    expect(white.bright).toBe(1);
    expect(white.contrast).toBeCloseTo(0, 3);

    const black = computeLevelsFromRgba(makeSolidRgba(32, 32, 0, 0, 0), 32, 32);
    expect(black.luma).toBeCloseTo(0, 3);
    expect(black.bright).toBe(0);

    // High-contrast stripe pattern produces measurable detail and contrast
    const stripes = new Uint8ClampedArray(32 * 32 * 4);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const v = (x + y) % 2 === 0 ? 255 : 0;
        const i = (y * 32 + x) * 4;
        stripes[i] = v;
        stripes[i + 1] = v;
        stripes[i + 2] = v;
        stripes[i + 3] = 255;
      }
    }
    const busy = computeLevelsFromRgba(stripes, 32, 32);
    expect(busy.contrast).toBeGreaterThan(0.5);
    expect(busy.detail).toBeGreaterThan(0.5);
  });

  it("flips particle polarity for bright wallpapers and preserves pure-white snow on dark backdrops", () => {
    const onBright = computeAdaptiveGlassTuning(
      { luma: 0.9, contrast: 0.1, bright: 0.95, detail: 0.05 },
      true,
    );
    expect(onBright.useBrightParticles).toBeLessThan(0.05);
    expect(onBright.extraDim).toBeGreaterThan(0.1);

    const onDark = computeAdaptiveGlassTuning(
      { luma: 0.12, contrast: 0.2, bright: 0.02, detail: 0.1 },
      true,
    );
    expect(onDark.useBrightParticles).toBe(1);
    expect(onDark.extraDim).toBe(0);

    expect(computeAdaptiveGlassTuning(null, false).useBrightParticles).toBe(0);
    expect(computeAdaptiveGlassTuning(null, true).useBrightParticles).toBe(1);
  });
});

describe("OLED dark mode, reading time estimator & attribution contracts", () => {
  it("uses pure #000000 base RGB when oledDark is enabled in dark mode", () => {
    const oled = computeGlassOpacityVars(24, true, true);
    expect(oled.sidebarBg).toContain("rgba(0, 0, 0,");
    expect(oled.editorBg).toContain("rgba(0, 0, 0,");

    const normal = computeGlassOpacityVars(24, true, false);
    expect(normal.sidebarBg).toContain("rgba(12, 16, 20,");
  });

  it("estimates reading time cleanly for empty, Chinese, English, and mixed notes", () => {
    expect(estimateReadingTime("   ").minutes).toBe(0);
    expect(estimateReadingTime("你好世界").minutes).toBe(1);
    expect(estimateReadingTime("汉".repeat(640)).minutes).toBe(2);
    expect(estimateReadingTime("word ".repeat(420)).minutes).toBe(2);
    expect(estimateReadingTime(`${"字".repeat(320)} ${"hello ".repeat(210)}`).minutes).toBe(2);
  });

  it("documents bilalgursen/liquid-glass MIT attribution and new manifest settings without network permission", () => {
    const notices = readFileSync(path.join(rootDir, "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("bilalgursen/liquid-glass");
    expect(notices).toContain("unzoid/liquid-glass");

    const manifest = JSON.parse(readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
    const keys = manifest.settings.fields.map((f: { key: string }) => f.key);
    for (const k of [
      "appearance_mode",
      "material_palette",
      "oled_dark",
      "reading_width",
      "font_preset",
      "auto_hide_scrollbar",
      "memo_list_style",
      "floating_outline",
      "reading_progress",
    ]) {
      expect(keys).toContain(k);
    }
    expect(manifest.permissions).not.toContain("network");
  });
});

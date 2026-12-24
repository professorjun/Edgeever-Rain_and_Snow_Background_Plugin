import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { computeGlassOpacityVars } from "../src/enhancer";
import { estimateReadingTime } from "../src/reading-enhancer";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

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

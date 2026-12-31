import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { computeGlassOpacityVars } from "../src/enhancer";
import { estimateReadingTime, ReadingEnhancer } from "../src/reading-enhancer";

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

  it("blends Markdown source mode (CodeMirror 6 & mobile plain-text fallback) into glass/backdrop", () => {
    const css = readFileSync(path.join(rootDir, "src", "styles.css"), "utf8");
    for (const selector of [
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-theme',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-editor',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-scroller',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-content',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-gutters',
      'html[data-ee-lg-active="true"] .edgeever-markdown-source-editor .cm-gutter',
      'html[data-ee-lg-active="true"] .edgeever-editor textarea[data-edgeever-mobile-editor="plain-textarea"]',
      'html[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-markdown-source-editor .cm-content',
      'html.dark[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-markdown-source-editor .cm-content',
    ]) {
      expect(css).toContain(selector);
    }
    // Never strip CodeMirror selection, cursor, or search match highlights
    expect(css).not.toContain(".cm-selectionBackground");
    expect(css).not.toContain(".cm-cursor");
    expect(css).not.toContain(".edgeever-search-match");

    const enhancerSource = readFileSync(path.join(rootDir, "src", "enhancer.ts"), "utf8");
    expect(enhancerSource).toContain(".edgeever-markdown-source-editor");
  });

  it("tracks CodeMirror .cm-scroller scroll progress in Markdown source mode", () => {
    const appended: Array<Record<string, unknown>> = [];
    const makeEl = (tag: string) => ({
      tagName: tag.toUpperCase(),
      id: "",
      className: "",
      hidden: false,
      textContent: "",
      isConnected: true,
      style: { transform: "" },
      setAttribute() {},
      append() {},
      remove() {
        this.isConnected = false;
      },
    });
    const sourceContent = {
      textContent: "源码模式正文内容测试。".repeat(12),
      querySelectorAll: () => [],
    };
    const sourceScroller = {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 200,
      querySelector: (sel: string) => (sel === ".cm-content" ? sourceContent : null),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const editorRoot = {
      querySelector: (sel: string) =>
        sel === ".edgeever-markdown-source-editor .cm-scroller" ? sourceScroller : null,
    };
    const fakeDoc = {
      documentElement: {},
      body: {
        appendChild(el: Record<string, unknown>) {
          appended.push(el);
          return el;
        },
      },
      createElement: makeEl,
      querySelector: (sel: string) => (sel === ".edgeever-workspace-editor" ? editorRoot : null),
    } as unknown as Document;

    vi.stubGlobal("window", { setTimeout, clearTimeout });
    try {
      const enhancer = new ReadingEnhancer(fakeDoc, false, true);
      enhancer.start();
      const bar = appended.find((el) => el.id === "ee-lg-reading-progress-bar") as
        | { style: { transform: string } }
        | undefined;
      const pill = appended.find((el) => el.id === "ee-lg-reading-progress-pill") as
        | { hidden: boolean; textContent: string }
        | undefined;
      expect(sourceScroller.addEventListener).toHaveBeenCalledWith(
        "scroll",
        expect.any(Function),
        { passive: true },
      );
      expect(bar?.style.transform).toBe("scaleX(0.2500)");
      expect(pill?.hidden).toBe(false);
      expect(pill?.textContent).toContain("25%");
      enhancer.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

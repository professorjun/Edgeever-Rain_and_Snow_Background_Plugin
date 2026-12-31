import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { computeGlassOpacityVars, computeNoteTextBgVars } from "../src/enhancer";
import { estimateReadingTime, ReadingEnhancer } from "../src/reading-enhancer";
import { parseNoteTextBgOpacity } from "../src/types";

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

  it("applies light translucent glass to AI sidebar, tables, blockquotes, and code blocks", () => {
    const css = readFileSync(path.join(rootDir, "src", "styles.css"), "utf8");
    for (const token of [
      "--ee-lg-surface-prose:",
      "--ee-lg-surface-prose-strong:",
      "--ee-lg-surface-prose-stripe:",
      'html[data-ee-lg-active="true"] .ProseMirror .tableWrapper',
      'html[data-ee-lg-active="true"] .ProseMirror th',
      'html[data-ee-lg-active="true"] .ProseMirror td',
      'html[data-ee-lg-active="true"] .ProseMirror blockquote',
      'html[data-ee-lg-active="true"] .ProseMirror pre',
      'html[data-ee-lg-active="true"] .ProseMirror .edgeever-code-source',
      'html[data-ee-lg-active="true"] #root aside[class*="bg-card"]:not([class*="fixed"])',
      'html[data-ee-lg-active="true"] #root aside[class*="bg-card"][class*="fixed"]',
      'html[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] #root aside[class*="bg-card"] > div[class*="bg-card"]',
    ]) {
      expect(css).toContain(token);
    }
    // Preserve TipTap selectedCell overlay pseudo-element
    expect(css).not.toContain(".selectedCell");
  });

  it("supports adjustable 0%-90% note text backdrop opacity in settings, enhancer, CSS, and studio slider", () => {
    expect(parseNoteTextBgOpacity(0, 35)).toBe(0);
    expect(parseNoteTextBgOpacity("35", 0)).toBe(35);
    expect(parseNoteTextBgOpacity(120, 0)).toBe(90);
    expect(parseNoteTextBgOpacity(-10, 0)).toBe(0);
    expect(parseNoteTextBgOpacity("", 35)).toBe(35);

    const clear = computeNoteTextBgVars(0, false);
    expect(clear.bg).toBe("transparent");
    expect(clear.blurPx).toBe("0px");

    const lightMid = computeNoteTextBgVars(40, false);
    expect(lightMid.bg).toBe("rgba(255, 255, 255, 0.400)");
    expect(parseFloat(lightMid.blurPx)).toBeGreaterThan(0);

    const darkOled = computeNoteTextBgVars(60, true, true);
    expect(darkOled.bg).toBe("rgba(0, 0, 0, 0.600)");

    const manifest = JSON.parse(readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
    const field = manifest.settings.fields.find(
      (f: { key: string }) => f.key === "note_text_bg_opacity",
    );
    expect(field?.type).toBe("number");
    expect(field?.min).toBe(0);
    expect(field?.max).toBe(90);
    expect(field?.default).toBe(0);

    const css = readFileSync(path.join(rootDir, "src", "styles.css"), "utf8");
    expect(css).toContain('html[data-ee-lg-active="true"]:not([data-ee-lg-text-bg-opacity="0"]) .edgeever-editor .ProseMirror');
    expect(css).toContain('html[data-ee-lg-active="true"]:not([data-ee-lg-text-bg-opacity="0"]) .edgeever-markdown-source-editor .cm-editor');

    const inspectorSource = readFileSync(path.join(rootDir, "src", "inspector.ts"), "utf8");
    expect(inspectorSource).toContain("ee-lg-text-bg-opacity-range");
    expect(inspectorSource).toContain("data-text-bg-pick");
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

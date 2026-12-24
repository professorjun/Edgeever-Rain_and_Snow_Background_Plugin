import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CustomBackgroundLayer,
  DEFAULT_CUSTOM_BG,
  compressImageFileToDataUrl,
  loadCustomBackground,
  normalizeCustomBg,
  saveCustomBackground,
} from "../src/background-manager";
import {
  cssSupports,
  detectBackdropFilterSupport,
  detectBackdropSvgSupport,
  readEnvironmentState,
  watchEnvironment,
} from "../src/env";
import { GlassFilterRegistry } from "../src/filter-registry";
import {
  DEFAULT_OPTICS,
  buildDisplacementSet,
  computeShapeMetrics,
  cornerField,
  pngDataUrl,
  rayDisplacement,
  sliceLayout,
  surfaceHeight,
} from "../src/optics";
import { attachTactilePhysics } from "../src/physics";
import { RainWindowGL } from "../src/rain-glass-gl";
import { OpticalScanController } from "../src/scan-effect";
import type { PluginContext } from "../src/types";

/* ---------------- Minimal DOM/Browser stubs (zero extra deps) ---------------- */

class FakeStyle {
  private map = new Map<string, string>();
  cssText = "";
  display = "";
  objectFit = "";
  background = "";
  left = "";
  top = "";
  width = "";
  height = "";
  borderRadius = "";
  opacity = "";
  boxShadow = "";
  setProperty(k: string, v: string) {
    this.map.set(k, v);
  }
  getPropertyValue(k: string) {
    return this.map.get(k) ?? "";
  }
  removeProperty(k: string) {
    this.map.delete(k);
  }
}

class FakeElement {
  tagName: string;
  id = "";
  alt = "";
  decoding = "";
  src = "";
  style = new FakeStyle();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<Function>>();
  classList = {
    classes: new Set<string>(),
    contains: (c: string) => this.classList.classes.has(c),
    add: (c: string) => this.classList.classes.add(c),
    remove: (c: string) => this.classList.classes.delete(c),
  };
  rect = { left: 10, top: 20, width: 200, height: 100 };

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get isConnected(): boolean {
    if (this.tagName === "HTML" || this.tagName === "BODY") return true;
    let cur: FakeElement | null = this.parentNode;
    while (cur) {
      if (cur.tagName === "HTML" || cur.tagName === "BODY") return true;
      cur = cur.parentNode;
    }
    return false;
  }

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k === "id") this.id = v;
  }
  setAttributeNS(_ns: string, k: string, v: string) {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
    if (k === "id") this.id = "";
  }
  append(...nodes: FakeElement[]) {
    for (const n of nodes) this.appendChild(n);
  }
  appendChild(node: FakeElement) {
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  prepend(node: FakeElement) {
    node.parentNode = this;
    this.children.unshift(node);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  addEventListener(type: string, fn: Function) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: Function) {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, event: Record<string, unknown>) {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
  }
  closest(selector: string): FakeElement | null {
    if (selector.includes("data-ee-lg-tactile")) {
      if (this.attrs.get("data-ee-lg-tactile") === "true") return this;
      return this.parentNode ? this.parentNode.closest(selector) : null;
    }
    return null;
  }
  matches(selector: string): boolean {
    if (selector.includes(":disabled")) return this.attrs.has("disabled");
    if (selector.includes("aria-disabled='true'")) {
      return this.attrs.get("aria-disabled") === "true";
    }
    return false;
  }
}

function createFakeDocument() {
  const html = new FakeElement("html");
  const body = new FakeElement("body");
  html.appendChild(body);
  return {
    documentElement: html,
    body,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  } as unknown as Document & { documentElement: FakeElement; body: FakeElement };
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

function createFakePluginContext(storage?: PluginContext["storage"]): PluginContext {
  return {
    pluginId: "test-plugin",
    commands: { register: () => () => {} },
    settings: {
      get: async () => null,
      set: async () => {},
      remove: async () => {},
    },
    storage,
    events: { on: () => () => {} },
    ui: {
      showNotice: () => {},
      theme: { get: () => ({ appearance: "light", activeThemeId: null, applied: false, tokens: {} }) },
      panels: { register: () => () => {}, open: () => {} },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ---------------- 1. src/optics.ts ---------------- */

describe("src/optics.ts edge branches", () => {
  it("covers flat, convex, and squircle surface heights and tall vertical slice layouts", () => {
    expect(surfaceHeight("flat", 0.3)).toBe(1);
    expect(surfaceHeight("convex", 0)).toBe(0);
    expect(surfaceHeight("convex", 1)).toBe(1);
    expect(surfaceHeight("squircle", -2)).toBe(0);
    expect(surfaceHeight("squircle", 2)).toBe(1);
    expect(rayDisplacement({ ...DEFAULT_OPTICS, profile: "convex" }, 0.1)).toBeGreaterThan(0);

    // Tall narrow shape generates left/right slices (eh > 0.25)
    const tall = computeShapeMetrics(48, 220, 20, 12);
    const keys = sliceLayout(tall).map((s) => s.key);
    expect(keys).toContain("l");
    expect(keys).toContain("r");

    // Flat horizontal and vertical edge branches in cornerField
    const out = { depth: 0, nx: 0, ny: 0 };
    cornerField(15, 2, 20, 20, 10, out);
    expect(out.nx).toBe(0);
    expect(out.ny).toBe(-1);

    cornerField(2, 15, 20, 20, 10, out);
    expect(out.nx).toBe(-1);
    expect(out.ny).toBe(0);

    // pngDataUrl & cache eviction branch (> 96 entries)
    const url = pngDataUrl(1, 1, new Uint8ClampedArray([128, 128, 128, 255]));
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const m = computeShapeMetrics(100, 100, 12, 10);
    expect(buildDisplacementSet(m, 1.5).l.width).toBeGreaterThan(0);
  });
});

/* ---------------- 3. src/background-manager.ts ---------------- */

describe("src/background-manager.ts persistence & layer", () => {
  it("loads from plugin storage, falls back to localStorage, and handles corrupt JSON", async () => {
    const ls = createMemoryStorage();
    vi.stubGlobal("localStorage", ls);

    const savedData = { src: "https://example.com/a.png", fit: "contain" as const, dim: 20, fileName: "a.png" };
    const ctxWithPrimary = createFakePluginContext({
      get: async <T,>() => savedData as unknown as T,
      set: async () => {},
      remove: async () => {},
    });
    expect(await loadCustomBackground(ctxWithPrimary)).toEqual(savedData);

    ls.setItem("ee_lg_custom_background_v1", JSON.stringify(savedData));
    const ctxThrowing = createFakePluginContext({
      get: async () => {
        throw new Error("boom");
      },
      set: async () => {
        throw new Error("quota");
      },
      remove: async () => {},
    });
    expect(await loadCustomBackground(ctxThrowing)).toEqual(savedData);

    ls.setItem("ee_lg_custom_background_v1", "{bad-json");
    expect(await loadCustomBackground(createFakePluginContext())).toEqual(DEFAULT_CUSTOM_BG);
  });

  it("saves/clears across dual storage and throws when both backends fail for a non-empty image", async () => {
    const ls = createMemoryStorage();
    vi.stubGlobal("localStorage", ls);

    const primaryMap = new Map<string, unknown>();
    const ctxOk = createFakePluginContext({
      get: async <T,>(k: string) => (primaryMap.get(k) ?? null) as T | null,
      set: async (k, v) => {
        primaryMap.set(k, v);
      },
      remove: async (k) => {
        primaryMap.delete(k);
      },
    });
    const cfg = { src: "data:image/png;base64,AAAA", fit: "cover" as const, dim: 15, fileName: "x.png" };
    ls.setItem("ee_lg_custom_background_v1", JSON.stringify({ ...cfg, fileName: "stale.png" }));
    await saveCustomBackground(ctxOk, cfg);
    expect(primaryMap.size).toBe(1);
    // Primary write clears legacy localStorage fallback so stale images cannot resurrect.
    expect(ls.getItem("ee_lg_custom_background_v1")).toBeNull();

    await saveCustomBackground(ctxOk, DEFAULT_CUSTOM_BG);
    expect(primaryMap.size).toBe(0);
    expect(ls.getItem("ee_lg_custom_background_v1")).toBeNull();

    const failingLs = {
      getItem: () => null,
      setItem: () => {
        throw new Error("ls quota");
      },
      removeItem: () => {},
    };
    vi.stubGlobal("localStorage", failingLs);
    const ctxBothFail = createFakePluginContext({
      get: async () => null,
      set: async () => {
        throw new Error("storage quota");
      },
      remove: async () => {
        throw new Error("cleanup failed");
      },
    });
    await expect(saveCustomBackground(ctxBothFail, cfg)).rejects.toThrow("本地存储上限");
    expect(normalizeCustomBg({ src: "not-a-valid-url" }).src).toBeNull();
  });

  it("mounts, updates, reasserts after disconnect, and disposes CustomBackgroundLayer", () => {
    const doc = createFakeDocument();
    const layer = new CustomBackgroundLayer(doc, DEFAULT_CUSTOM_BG);
    layer.start();
    // Idempotent second start
    layer.start();
    expect(doc.documentElement.getAttribute("data-ee-lg-has-bg")).toBe("false");

    layer.update({ src: "https://example.com/bg.jpg", fit: "contain", dim: 30, fileName: "bg.jpg" });
    expect(doc.documentElement.getAttribute("data-ee-lg-has-bg")).toBe("true");
    const root = doc.body.children[0]!;
    expect(root.children[0]!.style.display).toBe("block");
    expect(root.children[0]!.style.objectFit).toBe("contain");
    expect(root.children[1]!.style.background).toBe("rgba(0, 0, 0, 0.30)");

    // Detach and reassert should remount
    root.remove();
    layer.reassert();
    expect(doc.body.children.length).toBe(1);

    // Clear back to plain canvas
    layer.update(DEFAULT_CUSTOM_BG);
    expect(doc.documentElement.getAttribute("data-ee-lg-has-bg")).toBe("false");

    layer.dispose();
    expect(doc.documentElement.getAttribute("data-ee-lg-has-bg")).toBeNull();
    expect(doc.body.children.length).toBe(0);
  });
});

/* ---------------- 4. src/env.ts ---------------- */

describe("src/env.ts browser capability detection", () => {
  it("detects Chromium via userAgentData, handles iPadOS/Firefox, reads state, and watches media changes", () => {
    const listeners = new Map<string, Set<Function>>();
    vi.stubGlobal("document", {});
    vi.stubGlobal("CSS", {
      supports: (prop: string, val: string) =>
        (prop === "backdrop-filter" && val.includes("url(")) ||
        (prop === "backdrop-filter" && val.includes("blur(")),
    });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 Chrome/135.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
    });
    vi.stubGlobal("window", {
      devicePixelRatio: 1.5,
      matchMedia: (query: string) => ({
        matches: query.includes("fine"),
        addEventListener: (_e: string, fn: Function) => {
          let s = listeners.get(query);
          if (!s) {
            s = new Set();
            listeners.set(query, s);
          }
          s.add(fn);
        },
        removeEventListener: (_e: string, fn: Function) => {
          listeners.get(query)?.delete(fn);
        },
      }),
    });

    expect(cssSupports("backdrop-filter", "blur(1px)")).toBe(true);
    expect(detectBackdropFilterSupport()).toBe(true);
    expect(detectBackdropSvgSupport({ userAgentData: { brands: [{ brand: "Google Chrome" }] } })).toBe(true);
    expect(detectBackdropSvgSupport({ userAgentData: { brands: [{ brand: "Safari" }] } })).toBe(false);
    expect(detectBackdropSvgSupport({ userAgent: "Mozilla/5.0 Macintosh Chrome/135.0", maxTouchPoints: 5 })).toBe(false);
    expect(detectBackdropSvgSupport({ userAgent: "Mozilla/5.0 Firefox/135.0" })).toBe(false);

    const state = readEnvironmentState();
    expect(state.supportsBackdropSvg).toBe(true);
    expect(state.finePointer).toBe(true);
    expect(state.dpr).toBe(1.5);

    const spy = vi.fn();
    const unwatch = watchEnvironment(spy);
    const firstQuery = listeners.values().next().value!;
    for (const fn of firstQuery) fn();
    expect(spy).toHaveBeenCalledTimes(1);
    unwatch();
    expect(firstQuery.size).toBe(0);
  });
});

/* ---------------- 5. src/filter-registry.ts ---------------- */

describe("src/filter-registry.ts lifecycle", () => {
  it("caches filters by spec, tracks refCount, rebuilds after DOM disconnect, and disposes cleanly", () => {
    const doc = createFakeDocument();
    const reg = new GlassFilterRegistry(doc);
    const spec = {
      width: 180,
      height: 48,
      radius: 24,
      bezel: 14,
      variant: "clear" as const,
      strength: "balanced" as const,
      dpr: 1,
    };

    const a = reg.acquire(spec);
    const b = reg.acquire(spec);
    expect(b.filterId).toBe(a.filterId);
    expect(reg.getActiveCount()).toBe(1);

    const tinted = reg.acquire({ ...spec, variant: "tinted" });
    expect(tinted.filterId).not.toBe(a.filterId);
    expect(reg.getActiveCount()).toBe(2);

    // Releasing once keeps shared clear filter alive
    reg.release(a.key);
    expect(reg.getActiveCount()).toBe(2);
    reg.release(a.key);
    expect(reg.getActiveCount()).toBe(1);
    reg.release("non-existent-key");

    // Simulate external DOM removal of <svg id="edgeever-liquid-glass-svg-defs">
    doc.body.children[0]!.remove();
    const rebuilt = reg.acquire({ ...spec, variant: "tinted" });
    expect(rebuilt.filterId).not.toBe(tinted.filterId);
    expect(reg.getActiveCount()).toBe(1);

    reg.dispose();
    expect(reg.getActiveCount()).toBe(0);
    expect(doc.body.children.length).toBe(0);
  });
});

/* ---------------- 6. src/scan-effect.ts ---------------- */

describe("src/scan-effect.ts controller", () => {
  it("triggers scan overlay, advances rAF frame, clears on finish/reduced-motion, and disposes", () => {
    const doc = createFakeDocument();
    let rafCallback: FrameRequestCallback | null = null;
    vi.stubGlobal("window", {
      getComputedStyle: () => ({ borderRadius: "20px" }),
    });
    vi.stubGlobal("performance", { now: () => 100 });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallback = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});

    const ctrl = new OpticalScanController(doc, true, false);
    const target = new FakeElement("div") as unknown as HTMLElement;
    (target as unknown as FakeElement).rect = { left: 10, top: 20, width: 200, height: 120 };

    // Too small element is ignored
    const tiny = new FakeElement("div");
    tiny.rect = { left: 0, top: 0, width: 10, height: 10 };
    ctrl.triggerOnElement(tiny as unknown as HTMLElement);
    expect(doc.body.children.length).toBe(0);

    ctrl.triggerOnElement(target);
    expect(doc.body.children.length).toBe(1);
    expect(rafCallback).not.toBeNull();

    // Advance mid-scan
    doc.documentElement.classList.add("dark");
    rafCallback!(500);
    const overlay = doc.body.children[0]!;
    expect(overlay.style.display).toBe("block");

    // Advance past end -> auto clears
    rafCallback!(1500);
    expect(overlay.style.display).toBe("none");

    // Reduced motion clears immediately
    ctrl.update(true, true);
    ctrl.dispose();
    expect(doc.body.children.length).toBe(0);
  });
});

/* ---------------- 7. src/physics.ts ---------------- */

describe("src/physics.ts tactile bindings", () => {
  it("handles pointer press, horizontal drag stretch, hover glint angle, vertical cancel, and dispose", () => {
    const root = new FakeElement("html");
    const btn = new FakeElement("button");
    btn.setAttribute("data-ee-lg-tactile", "true");
    btn.rect = { left: 0, top: 0, width: 100, height: 40 };
    root.appendChild(btn);

    const winListeners = new Map<string, Set<Function>>();
    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: Function) => {
        let s = winListeners.get(type);
        if (!s) {
          s = new Set();
          winListeners.set(type, s);
        }
        s.add(fn);
      },
      removeEventListener: (type: string, fn: Function) => {
        winListeners.get(type)?.delete(fn);
      },
    });

    const binding = attachTactilePhysics(
      root as unknown as HTMLElement,
      () => false,
      () => true,
    );

    // Hover glint tracking
    root.dispatch("pointermove", { target: btn, clientX: 75, clientY: 20 });
    expect(btn.style.getPropertyValue("--ee-lg-glint-x")).toBe("75.0%");
    expect(btn.style.getPropertyValue("--ee-lg-glint-angle")).not.toBe("");

    // Press & horizontal drag
    root.dispatch("pointerdown", { button: 0, target: btn, clientX: 20, clientY: 20 });
    expect(btn.getAttribute("data-ee-lg-pressed")).toBe("true");
    root.dispatch("pointermove", { target: btn, clientX: 60, clientY: 22 });
    expect(btn.style.getPropertyValue("--ee-lg-drag-tx")).toBe("3.20px");

    // Vertical scroll cancels press
    root.dispatch("pointermove", { target: btn, clientX: 60, clientY: 80 });
    expect(btn.getAttribute("data-ee-lg-pressed")).toBeNull();

    // Pointerup / blur resets cleanly
    root.dispatch("pointerdown", { button: 0, target: btn, clientX: 10, clientY: 10 });
    for (const fn of winListeners.get("pointerup") ?? []) fn();
    expect(btn.getAttribute("data-ee-lg-pressed")).toBeNull();

    binding.dispose();
    expect(root.listeners.get("pointerdown")?.size ?? 0).toBe(0);
    expect(winListeners.get("pointerup")?.size ?? 0).toBe(0);
  });
});

/* ---------------- 8. compressImageFileToDataUrl ---------------- */

describe("compressImageFileToDataUrl behavior", () => {
  it("compresses via webp, falls back to jpeg, handles null 2d context, and rejects invalid files", async () => {
    let readerMode: "ok" | "error" = "ok";
    let imgMode: "ok" | "zero" | "error" = "ok";
    let webpSupported = true;
    let ctxAvailable = true;
    const encodeCalls: number[] = [];

    class FakeFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        if (readerMode === "error") {
          this.onerror?.();
          return;
        }
        this.result = "data:image/png;base64,RAW";
        this.onload?.();
      }
    }

    class FakeImage {
      naturalWidth = 4000;
      naturalHeight = 2000;
      width = 4000;
      height = 2000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        if (imgMode === "error") {
          this.onerror?.();
          return;
        }
        if (imgMode === "zero") {
          this.naturalWidth = 0;
          this.width = 0;
        }
        this.onload?.();
      }
    }

    vi.stubGlobal("FileReader", FakeFileReader);
    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () =>
          ctxAvailable
            ? {
                drawImage: () => {},
              }
            : null,
        toDataURL: (mime: string) => {
          encodeCalls.push(1);
          if (mime === "image/webp" && !webpSupported) return "data:image/png;base64,FALLBACK";
          return `data:${mime};base64,OK`;
        },
      }),
    });

    const fakeFile = {} as File;
    expect(await compressImageFileToDataUrl(fakeFile, 0)).toBe("data:image/webp;base64,OK");

    webpSupported = false;
    expect(await compressImageFileToDataUrl(fakeFile, 1200)).toBe("data:image/jpeg;base64,OK");

    encodeCalls.length = 0;
    ctxAvailable = false;
    await expect(compressImageFileToDataUrl(fakeFile)).rejects.toThrow("无法压缩该图片");
    expect(encodeCalls.length).toBe(0);

    imgMode = "zero";
    expect(await compressImageFileToDataUrl(fakeFile)).toBe("data:image/png;base64,RAW");

    imgMode = "error";
    await expect(compressImageFileToDataUrl(fakeFile)).rejects.toThrow("有效的图片格式");

    readerMode = "error";
    await expect(compressImageFileToDataUrl(fakeFile)).rejects.toThrow("无法读取");
  });
});

/* ---------------- 9. RainWindowGL resource cleanup ---------------- */

describe("RainWindowGL resource cleanup & lifecycle", () => {
  it("cleans up partial shader/program handles on compile failure and resets handles on dispose", () => {
    const deletedShaders: object[] = [];
    const deletedPrograms: object[] = [];
    let shaderCall = 0;
    let failSecondShader = false;
    let failSecondProgram = false;
    let programCall = 0;

    const fakeGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      ARRAY_BUFFER: 3,
      STATIC_DRAW: 4,
      TEXTURE_2D: 5,
      TEXTURE_WRAP_S: 6,
      TEXTURE_WRAP_T: 7,
      TEXTURE_MIN_FILTER: 8,
      TEXTURE_MAG_FILTER: 9,
      CLAMP_TO_EDGE: 10,
      LINEAR: 11,
      RGBA: 12,
      UNSIGNED_BYTE: 13,
      COMPILE_STATUS: 14,
      LINK_STATUS: 15,
      COLOR_BUFFER_BIT: 16,
      BLEND: 17,
      SRC_ALPHA: 18,
      ONE_MINUS_SRC_ALPHA: 19,
      TRIANGLES: 20,
      POINTS: 21,
      FLOAT: 22,
      TEXTURE0: 23,
      TEXTURE1: 24,
      createShader: () => ({ id: ++shaderCall }),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: (sh: { id: number }) => !(failSecondShader && sh.id === 2),
      deleteShader: (sh: object) => deletedShaders.push(sh),
      createProgram: () => ({ id: ++programCall }),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: (p: { id: number }) => !(failSecondProgram && p.id === 2),
      deleteProgram: (p: object) => deletedPrograms.push(p),
      createBuffer: () => ({}),
      bindBuffer: () => {},
      bufferData: () => {},
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      createTexture: () => ({}),
      bindTexture: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      deleteTexture: () => {},
      deleteBuffer: () => {},
      viewport: () => {},
      clearColor: () => {},
      clear: () => {},
      enable: () => {},
      disable: () => {},
      blendFunc: () => {},
      useProgram: () => {},
      enableVertexAttribArray: () => {},
      disableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      activeTexture: () => {},
      uniform1i: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      drawArrays: () => {},
      isContextLost: () => false,
    };

    const doc = createFakeDocument() as Document & {
      documentElement: FakeElement;
      body: FakeElement;
      getElementById: (id: string) => FakeElement | null;
    };
    doc.getElementById = () => null;
    const origCreateElement = doc.createElement.bind(doc);
    doc.createElement = ((tag: string) => {
      const el = origCreateElement(tag) as unknown as FakeElement & {
        width: number;
        height: number;
        getContext: () => unknown;
      };
      el.width = 0;
      el.height = 0;
      el.getContext = () => fakeGl;
      return el;
    }) as unknown as Document["createElement"];

    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("performance", { now: () => 0 });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});

    // Case 1: Fragment shader fails -> vertex shader must be deleted (no GPU leak)
    failSecondShader = true;
    const engine1 = new RainWindowGL(doc, "snow", "light", "low", true);
    expect(engine1.start()).toBe(false);
    expect(deletedShaders.length).toBeGreaterThanOrEqual(2);
    expect(doc.body.children.length).toBe(0);

    // Case 2: Second program fails to link -> first program must be deleted (no GPU leak)
    deletedShaders.length = 0;
    deletedPrograms.length = 0;
    shaderCall = 0;
    programCall = 0;
    failSecondShader = false;
    failSecondProgram = true;
    const engine2 = new RainWindowGL(doc, "snow", "light", "low", true);
    expect(engine2.start()).toBe(false);
    expect(deletedPrograms.length).toBe(2);
    expect(doc.body.children.length).toBe(0);

    // Case 3: Healthy start, rain/snow/dry updates, and clean dispose
    deletedPrograms.length = 0;
    failSecondProgram = false;
    const engine3 = new RainWindowGL(doc, "snow", "medium", "medium", false);
    expect(engine3.start()).toBe(true);
    expect(engine3.start()).toBe(true); // idempotent
    expect(doc.body.children.length).toBe(1);
    engine3.update("rain", "heavy", "high", false);
    engine3.update("dry", "off", "low", true);
    engine3.dispose();
    expect(doc.body.children.length).toBe(0);
    expect(deletedPrograms.length).toBe(2);
  });
});

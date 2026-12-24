import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RaindropMergeEngine,
  coalesceDrops,
  createMergeDrop,
  stepMergeDrops,
} from "../src/raindrop-merge-engine";

function makeDeterministicRand(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createFake2dContext() {
  const grad = { addColorStop: () => {} };
  return {
    filter: "",
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Raindrop merge physics kernel (original MIT)", () => {
  it("clamps initial drop radii and merges colliding drops with area conservation", () => {
    const rand = makeDeterministicRand(1);
    expect(createMergeDrop(10, 20, 0.2, rand).r).toBeCloseTo(1.6, 5);
    expect(createMergeDrop(10, 20, 99, rand).r).toBeCloseTo(15.5, 5);

    const a = { ...createMergeDrop(100, 100, 3, rand), vx: 2, vy: 10 };
    const b = { ...createMergeDrop(102, 101, 4, rand), vx: -1, vy: 6 };
    const merged = coalesceDrops(a, b);
    expect(merged.r).toBeCloseTo(5, 5);
    expect(merged.vy).toBeGreaterThan(10);
    expect(merged.x).toBeGreaterThan(100);
    expect(merged.x).toBeLessThan(102);
  });

  it("keeps small drops pinned, accelerates heavy drops, merges collisions, and prunes off-screen drops", () => {
    const rand = makeDeterministicRand(42);
    const tiny = createMergeDrop(100, 100, 2.0, () => 0.5);
    const afterPin = stepMergeDrops([tiny], {
      dt: 0.03,
      width: 800,
      height: 600,
      intensity: "light",
      maxDrops: 1,
    }, rand);
    expect(afterPin[0]!.y).toBe(100);
    expect(afterPin[0]!.vy).toBe(0);

    // Two overlapping drops must coalesce into a single larger drop
    const d1 = createMergeDrop(200, 200, 6.0, () => 0.2);
    const d2 = createMergeDrop(203, 201, 4.0, () => 0.2);
    const merged = stepMergeDrops([d1, d2], {
      dt: 0.02,
      width: 800,
      height: 600,
      intensity: "medium",
      maxDrops: 2,
    }, () => 0.9);
    expect(merged.length).toBe(1);
    expect(merged[0]!.r).toBeGreaterThan(6.5);
    expect(merged[0]!.y).toBeGreaterThan(200);

    // Off-screen and intensity=off return clean empty state
    const out = createMergeDrop(200, 700, 8.0, () => 0.1);
    expect(
      stepMergeDrops([out], { dt: 0.02, width: 800, height: 600, intensity: "light", maxDrops: 1 }, () => 0.9),
    ).toEqual([]);
    expect(
      stepMergeDrops([d1], { dt: 0.02, width: 800, height: 600, intensity: "off" }, rand),
    ).toEqual([]);
  });

  it("spawns trailing micro-beads when heavy drops travel far enough", () => {
    const heavy = { ...createMergeDrop(300, 100, 8.0, () => 0.1), vy: 220, trailDist: 25 };
    const result = stepMergeDrops([heavy], {
      dt: 0.04,
      width: 800,
      height: 600,
      intensity: "heavy",
      maxDrops: 2,
    }, () => 0.95);
    expect(result.length).toBe(2);
    expect(result.some((d) => d.r < 4)).toBe(true);
  });

  it("merges unsorted colliding drops across x-axis sweep while keeping separated drops intact", () => {
    const rand = () => 0.9;
    const farRight = createMergeDrop(600, 200, 3.0, rand);
    const pairA = createMergeDrop(150, 200, 3.0, rand);
    const farLeft = createMergeDrop(20, 200, 3.0, rand);
    const pairB = createMergeDrop(152, 200, 4.0, rand);
    const result = stepMergeDrops([farRight, pairA, farLeft, pairB], {
      dt: 0.016,
      width: 800,
      height: 600,
      intensity: "light",
      maxDrops: 4,
    }, rand);
    expect(result.length).toBe(3);
    const merged = result.find((d) => d.x > 100 && d.x < 200);
    expect(merged).toBeDefined();
    expect(merged!.r).toBeCloseTo(5.0, 5);
  });
});

describe("RaindropMergeEngine lifecycle & rendering", () => {
  it("starts cleanly, handles missing 2D context, renders transparent & backdrop modes, and disposes", () => {
    let ctxAvailable = true;
    const ctx = createFake2dContext();
    const bodyChildren: Array<{ id: string; isConnected: boolean; remove: () => void }> = [];
    const rafCallbacks: FrameRequestCallback[] = [];
    let lastImg: { onload: (() => void) | null; onerror: (() => void) | null; naturalWidth: number; naturalHeight: number; width: number; height: number } | null = null;

    class FakeImage {
      naturalWidth = 800;
      naturalHeight = 600;
      width = 800;
      height = 600;
      crossOrigin = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        lastImg = this;
      }
    }

    const makeCanvas = () => {
      const node = {
        id: "",
        width: 0,
        height: 0,
        isConnected: true,
        style: { cssText: "" },
        setAttribute: () => {},
        getContext: () => (ctxAvailable ? ctx : null),
        remove: () => {
          node.isConnected = false;
          const idx = bodyChildren.indexOf(node);
          if (idx >= 0) bodyChildren.splice(idx, 1);
        },
        insertAdjacentElement: () => {},
      };
      return node;
    };

    const doc = {
      visibilityState: "visible",
      documentElement: {
        classList: { contains: () => false },
        prepend: (n: { id: string; isConnected: boolean; remove: () => void }) => bodyChildren.unshift(n),
      },
      body: {
        prepend: (n: { id: string; isConnected: boolean; remove: () => void }) => bodyChildren.unshift(n),
      },
      getElementById: () => null,
      createElement: () => makeCanvas(),
    } as unknown as Document;

    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("performance", { now: () => 0 });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});

    // Missing 2D context returns false without leaving orphan canvas
    ctxAvailable = false;
    const failed = new RaindropMergeEngine(doc, true, "medium", "medium", false);
    expect(failed.start()).toBe(false);
    expect(bodyChildren.length).toBe(0);

    // Normal start + transparent droplets render + rAF step
    ctxAvailable = true;
    const engine = new RaindropMergeEngine(doc, true, "medium", "medium", false);
    expect(engine.start()).toBe(true);
    expect(engine.start()).toBe(true);
    expect(bodyChildren.length).toBe(1);
    expect(ctx.createRadialGradient).toHaveBeenCalled();

    rafCallbacks[0]?.(32);

    // Backdrop image load & fit switch -> switches to inverted lens refraction path
    engine.setBackgroundImage("https://example.com/bg.jpg", "cover", 15);
    lastImg!.onload?.();
    expect(ctx.scale).toHaveBeenCalledWith(-1, -1);

    engine.setBackgroundImage("https://example.com/bg.jpg", "contain", 15);
    engine.setBackgroundImage("https://example.com/bg.jpg", "contain", 20);
    engine.setBackgroundImage("https://example.com/fail.jpg", "cover", 0);
    lastImg!.onerror?.();

    // Clearing background & deactivating stops drawing cleanly
    engine.setBackgroundImage(null, "cover", 0);
    engine.update(false, "off", "low", true);
    engine.resume();
    engine.dispose();
    expect(bodyChildren.length).toBe(0);
  });

  it("handles dark theme, anchor insertion, resize, hidden tab, stale image loads, and reconnect on resume", () => {
    const ctx = createFake2dContext();
    const glAnchor = {
      parentElement: {},
      insertAdjacentElement: vi.fn(),
    };
    const canvasNodes: Array<{ id: string; isConnected: boolean; remove: () => void }> = [];
    const rafCallbacks: FrameRequestCallback[] = [];
    const cancelRaf = vi.fn();
    const resizeHandlers: Array<() => void> = [];
    const loadedImgs: Array<{ onload: (() => void) | null; onerror: (() => void) | null }> = [];

    class FakeImage {
      naturalWidth = 400;
      naturalHeight = 300;
      width = 400;
      height = 300;
      crossOrigin = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        loadedImgs.push(this);
      }
    }

    const doc = {
      visibilityState: "hidden",
      documentElement: {
        classList: { contains: (cls: string) => cls === "dark" },
        prepend: () => {},
      },
      body: { prepend: () => {} },
      getElementById: (id: string) =>
        id === "edgeever-liquid-glass-rain-window" ? glAnchor : null,
      createElement: () => {
        const node = {
          id: "",
          width: 0,
          height: 0,
          isConnected: true,
          style: { cssText: "" },
          setAttribute: () => {},
          getContext: () => ctx,
          remove: () => {
            node.isConnected = false;
          },
          insertAdjacentElement: () => {},
        };
        canvasNodes.push(node);
        return node;
      },
    } as unknown as Document;

    const fakeWin = {
      innerWidth: 1024,
      innerHeight: 600,
      devicePixelRatio: 2,
      addEventListener: (_evt: string, fn: () => void) => {
        resizeHandlers.push(fn);
      },
      removeEventListener: () => {},
    };

    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("window", fakeWin);
    vi.stubGlobal("performance", { now: () => 0 });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", cancelRaf);

    const engine = new RaindropMergeEngine(doc, false, "light", "high", false);
    expect(engine.start()).toBe(true);
    expect(glAnchor.insertAdjacentElement).toHaveBeenCalledTimes(1);

    // Activate in dark mode, seed drops, trigger resize and hidden-tab tick
    engine.update(true, "heavy", "high", false);
    expect(ctx.createRadialGradient).toHaveBeenCalled();

    fakeWin.innerWidth = 1440;
    fakeWin.innerHeight = 900;
    resizeHandlers[0]?.();

    const hiddenDrawCount = ctx.fillRect.mock.calls.length;
    rafCallbacks[0]?.(16);
    expect(ctx.fillRect.mock.calls.length).toBe(hiddenDrawCount);

    // Stale image callback must be ignored after a newer src is set
    engine.setBackgroundImage("data:image/png;base64,old", "cover", 0);
    engine.setBackgroundImage("data:image/png;base64,new", "cover", 0);
    loadedImgs[0]!.onload?.();
    loadedImgs[1]!.onload?.();
    expect(ctx.scale).toHaveBeenCalledWith(-1, -1);

    // Hidden tab must not schedule an idle rAF loop
    expect(rafCallbacks.length).toBe(0);
    // Visible tab starts the rAF loop, and switching to reducedMotion cancels it
    (doc as unknown as { visibilityState: string }).visibilityState = "visible";
    engine.update(true, "heavy", "high", false);
    expect(rafCallbacks.length).toBe(1);
    engine.update(true, "heavy", "high", true);
    expect(cancelRaf).toHaveBeenCalled();

    // Disconnected canvas is rebuilt on resume()
    canvasNodes[0]!.isConnected = false;
    engine.resume();
    expect(canvasNodes.length).toBeGreaterThan(1);

    engine.dispose();
  });
});

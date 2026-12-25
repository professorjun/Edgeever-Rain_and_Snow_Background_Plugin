import { describe, expect, it } from "vitest";
import {
  CINEMATIC_SNOW_LAYERS,
  THREE_SNOW_FRAGMENT_SHADER,
  THREE_SNOW_VERTEX_SHADER,
  ThreeBokehSnowEffect,
  buildSnowLayerBuffers,
  computeRgbaAverageLuma,
  resolveSnowPalette,
} from "../src/three-snow";

describe("Three.js cinematic bokeh snowfall engine", () => {
  it("stratifies far, mid, and near layers with increasing bokeh softness and size", () => {
    expect(CINEMATIC_SNOW_LAYERS.map((l) => l.id)).toEqual(["far", "mid", "near"]);
    const [far, mid, near] = CINEMATIC_SNOW_LAYERS;

    expect(far!.zMax).toBeLessThan(mid!.zMax);
    expect(mid!.zMax).toBeLessThan(near!.zMax);
    expect(far!.sizeMax).toBeLessThan(mid!.sizeMax);
    expect(mid!.sizeMax).toBeLessThan(near!.sizeMax);
    expect(near!.softness).toBeGreaterThan(mid!.softness);
    expect(near!.count).toBeLessThan(mid!.count);
    expect(near!.opacityMax).toBeLessThan(0.3);
  });

  it("generates bounded deterministic 3D particle buffers per layer", () => {
    for (const layer of CINEMATIC_SNOW_LAYERS) {
      const a = buildSnowLayerBuffers(layer, 42);
      const b = buildSnowLayerBuffers(layer, 42);
      expect(a.positions).toEqual(b.positions);
      expect(a.positions.length).toBe(layer.count * 3);
      expect(a.sizes.length).toBe(layer.count);

      for (let i = 0; i < layer.count; i++) {
        const z = a.positions[i * 3 + 2]!;
        const size = a.sizes[i]!;
        const speed = a.speeds[i]!;
        const op = a.opacities[i]!;
        expect(z).toBeGreaterThanOrEqual(layer.zMin);
        expect(z).toBeLessThanOrEqual(layer.zMax);
        expect(size).toBeGreaterThanOrEqual(layer.sizeMin);
        expect(size).toBeLessThanOrEqual(layer.sizeMax);
        expect(speed).toBeGreaterThanOrEqual(layer.speedMin);
        expect(speed).toBeLessThanOrEqual(layer.speedMax);
        expect(op).toBeGreaterThanOrEqual(layer.opacityMin);
        expect(op).toBeLessThanOrEqual(layer.opacityMax);
      }
    }
  });

  it("computes RGBA average luminance and switches between luminous white and cool glacial-blue palettes", () => {
    expect(computeRgbaAverageLuma(new Uint8ClampedArray([255, 255, 255, 255]))).toBeCloseTo(1, 3);
    expect(computeRgbaAverageLuma(new Uint8ClampedArray([0, 0, 0, 255]))).toBeCloseTo(0, 3);

    // Dark theme without image -> pure white additive bokeh
    const darkNoImg = resolveSnowPalette(null, true, "mid");
    expect(darkNoImg.isBrightBackdrop).toBe(false);
    expect(darkNoImg.coreHex).toBe(0xffffff);

    // Light theme without image -> cool glacial-blue soft bokeh
    const lightNoImg = resolveSnowPalette(null, false, "mid");
    expect(lightNoImg.isBrightBackdrop).toBe(true);
    expect(lightNoImg.edgeHex).not.toBe(0xffffff);

    // Bright wallpaper even in dark theme -> adapts to visible glacial-blue
    const brightWallpaper = resolveSnowPalette(0.85, true, "near");
    expect(brightWallpaper.isBrightBackdrop).toBe(true);

    // Dark wallpaper even in light theme -> uses luminous white bokeh
    const darkWallpaper = resolveSnowPalette(0.18, false, "near");
    expect(darkWallpaper.isBrightBackdrop).toBe(false);
    expect(darkWallpaper.coreHex).toBe(0xffffff);
  });

  it("contains photographic bokeh shader primitives and fails gracefully when disabled or WebGL unavailable", () => {
    expect(THREE_SNOW_VERTEX_SHADER).toContain("gl_PointSize");
    expect(THREE_SNOW_VERTEX_SHADER).toContain("uVolumeH");
    expect(THREE_SNOW_FRAGMENT_SHADER).toContain("uSoftness");
    expect(THREE_SNOW_FRAGMENT_SHADER).toContain("uBokehRing");
    expect(THREE_SNOW_FRAGMENT_SHADER).toContain("uIsBrightBackdrop");

    const fakeDoc = {
      documentElement: {
        getAttribute: () => null,
        classList: { contains: () => false },
      },
      createElement: () => ({
        id: "",
        style: { cssText: "" },
        setAttribute: () => {},
        getContext: () => null,
      }),
    } as unknown as Document;

    const disabled = new ThreeBokehSnowEffect(fakeDoc, false, false);
    expect(disabled.start()).toBe(false);
    disabled.dispose();

    const noWebgl = new ThreeBokehSnowEffect(fakeDoc, true, false);
    expect(noWebgl.start()).toBe(false);
    noWebgl.dispose();
  });
});

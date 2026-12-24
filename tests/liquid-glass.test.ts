import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPTICS,
  buildDisplacementSet,
  buildProfileTable,
  computeShapeMetrics,
  cornerField,
  encodePng,
  rayDisplacement,
  sampleProfile,
  sliceLayout,
} from "../src/optics";
import { DEFAULT_CUSTOM_BG, normalizeCustomBg } from "../src/background-manager";
import { detectBackdropSvgSupport } from "../src/env";
import { computeGlassOpacityVars } from "../src/enhancer";
import { GlassFilterRegistry } from "../src/filter-registry";
import {
  FRAGMENT_SHADER_SRC,
  MAX_SNOW_PARTICLES,
  SNOW_FRAGMENT_SHADER_SRC,
  SNOW_VERTEX_SHADER_SRC,
  VERTEX_SHADER_SRC,
  buildSnowParticleBuffer,
} from "../src/rain-glass-gl";
import { computeScanPose } from "../src/scan-effect";
import { parseGlassOpacity } from "../src/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

describe("StyleKit Liquid Glass optics kernel", () => {
  it("produces Snell bezel refraction near outer rim and strictly neutral flat center", () => {
    const table = buildProfileTable(DEFAULT_OPTICS, 256);
    expect(table.peak).toBeGreaterThan(0.2);
    expect(sampleProfile(table, 0.05)).toBeGreaterThan(0.3);
    expect(sampleProfile(table, 1.0)).toBe(0);
    expect(sampleProfile(table, 1.5)).toBe(0);
    expect(rayDisplacement({ ...DEFAULT_OPTICS, profile: "flat" }, 0.2)).toBe(0);
  });

  it("constrains bezel width and 9-slice layout to control dimensions", () => {
    const smallPill = computeShapeMetrics(120, 44, 999, 20);
    expect(smallPill.radius).toBe(22);
    expect(smallPill.bezel).toBeGreaterThanOrEqual(8);
    expect(smallPill.bezel).toBeLessThanOrEqual(44 * 0.42);

    const slices = sliceLayout(smallPill);
    expect(slices.map((s) => s.key)).toEqual(["tl", "tr", "bl", "br", "t", "b"]);

    const field = { depth: 0, nx: 0, ny: 0 };
    cornerField(0, 0, smallPill.kx, smallPill.ky, smallPill.radius, field);
    expect(field.depth).toBeLessThan(0);
    expect(Math.hypot(field.nx, field.ny)).toBeCloseTo(1, 5);
  });

  it("encodes exact RGBA8 PNG signature and builds cached 9-slice displacement maps", () => {
    const rgba = new Uint8ClampedArray([128, 128, 128, 255, 255, 0, 128, 255]);
    const png = encodePng(2, 1, rgba);
    expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const metrics = computeShapeMetrics(180, 48, 24, 14);
    const setA = buildDisplacementSet(metrics, 1);
    const setB = buildDisplacementSet(metrics, 1);
    expect(setA).toBe(setB);
    expect(setA.tl.url.startsWith("data:image/png;base64,")).toBe(true);
    expect(setA.t.width).toBe(2);
  });
});

describe("WebGL Real Rain Window shader & optical scan contracts", () => {
  it("contains valid GLSL raindrop field, normal refraction, condensation wiping, and zero procedural fake backdrop", () => {
    expect(VERTEX_SHADER_SRC).toContain("attribute vec2 aPos");
    expect(FRAGMENT_SHADER_SRC).toContain("uniform sampler2D uTexSharp");
    expect(FRAGMENT_SHADER_SRC).toContain("uniform sampler2D uTexFoggy");
    expect(FRAGMENT_SHADER_SRC).toContain("uniform float uHasImage");
    expect(FRAGMENT_SHADER_SRC).toContain("DropLayer");
    expect(FRAGMENT_SHADER_SRC).toContain("StaticDrops");
    expect(FRAGMENT_SHADER_SRC).toContain("refractedUv");
    expect(FRAGMENT_SHADER_SRC).toContain("clearMask");
    expect(SNOW_VERTEX_SHADER_SRC).toContain("gl_PointSize");
    expect(SNOW_VERTEX_SHADER_SRC).toContain("nearBlur");
    expect(SNOW_VERTEX_SHADER_SRC).toContain("vGlint");
    expect(SNOW_VERTEX_SHADER_SRC).toContain("vTumble");
    expect(SNOW_FRAGMENT_SHADER_SRC).toContain("dendriticCrystal");
    expect(SNOW_FRAGMENT_SHADER_SRC).toContain("fluffyFlake");
    expect(SNOW_FRAGMENT_SHADER_SRC).toContain("starGlint");
    expect(SNOW_FRAGMENT_SHADER_SRC).toContain("gl_PointCoord");

    const glSource = readFileSync(path.join(rootDir, "src", "rain-glass-gl.ts"), "utf8");
    expect(glSource).not.toContain("buildWindowSceneTextures");
    expect(glSource).not.toContain("premultipliedAlpha: false");
    expect(glSource).toContain("premultipliedAlpha: true");
    expect(glSource).toContain("webglcontextlost");
    expect(glSource).toContain("webglcontextrestored");
    expect(glSource).toContain("resume(): void");
    expect(glSource).toContain("const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;");

    const snowBuf = buildSnowParticleBuffer(MAX_SNOW_PARTICLES);
    expect(snowBuf.length).toBe(MAX_SNOW_PARTICLES * 8);
    // Verify depth stays within [0.06, 1.0] and size bias is skewed toward fine grains
    let fineCount = 0;
    for (let i = 0; i < MAX_SNOW_PARTICLES; i++) {
      const depth = snowBuf[i * 8 + 2]!;
      const sizeBias = snowBuf[i * 8 + 3]!;
      expect(depth).toBeGreaterThanOrEqual(0.06);
      expect(depth).toBeLessThanOrEqual(1.0001);
      if (sizeBias < 0.35) fineCount++;
    }
    expect(fineCount).toBeGreaterThan(MAX_SNOW_PARTICLES * 0.50);
  });

  it("drives optical scan beam to strictly zero when reveal reaches 1 and respects reduced motion", () => {
    const mid = computeScanPose(0.5);
    expect(mid.beam).toBeGreaterThan(0.8);

    const landed = computeScanPose(0.96);
    expect(landed.reveal).toBe(1);
    expect(landed.beam).toBe(0);

    const reduced = computeScanPose(0.2, true);
    expect(reduced.finished).toBe(true);
    expect(reduced.beam).toBe(0);
  });
});

describe("Environment capability & fallback detection", () => {
  it("disables live SVG backdrop refraction in non-browser or non-Chromium runtimes", () => {
    expect(detectBackdropSvgSupport({ userAgent: "Mozilla/5.0 Firefox/135.0" })).toBe(false);
    expect(
      detectBackdropSvgSupport({
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
      }),
    ).toBe(false);
  });
});

describe("EdgeEver Plugin API v2 manifest & pure achromatic glass styles contract", () => {
  it("satisfies required manifest fields, setting keys, and valid permissions", () => {
    const manifest = JSON.parse(readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
    expect(manifest.type).toBe("plugin");
    expect(manifest.apiVersion).toBe("2");
    expect(manifest.settingsUi).toBe("host");
    expect(manifest.entry).toBe("./main.js");
    expect(manifest.version).toBe("3.8.0");
    expect(manifest.author).toBe("LWY");

    const allowedPermissions = new Set([
      "ui:commands",
      "ui:navigation",
      "ui:notices",
      "ui:panels",
      "storage",
    ]);
    for (const perm of manifest.permissions) {
      expect(allowedPermissions.has(perm)).toBe(true);
    }
    expect(manifest.permissions).toContain("storage");

    const keys = manifest.settings.fields.map((f: { key: string }) => f.key);
    expect(keys).not.toContain("backdrop_scene");
    expect(keys).toContain("weather_mode");
    expect(keys).toContain("rain_intensity");
    expect(keys).toContain("window_fog");
    expect(keys).not.toContain("glass_clarity");
    expect(keys).not.toContain("desktop_window_material");
    expect(keys).toContain("glass_opacity");
    expect(keys).toContain("desktop_material_mode");

    const opacityField = manifest.settings.fields.find((f: { key: string }) => f.key === "glass_opacity");
    expect(opacityField.type).toBe("number");
    expect(opacityField.min).toBe(0);
    expect(opacityField.max).toBe(85);
    expect(opacityField.default).toBe(24);
    for (const field of manifest.settings.fields) {
      expect(field.key).toMatch(/^[a-z][a-z0-9._-]*$/);
      expect(field.locales?.["zh-CN"]?.label).toBeTruthy();
    }
  });

  it("enforces pure colorless glass styling without neon/rainbow colors or positioning hijack", () => {
    const license = readFileSync(path.join(rootDir, "LICENSE"), "utf8");
    expect(license).toContain("MIT License");
    const notices = readFileSync(path.join(rootDir, "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("glassy-liquid");
    expect(notices).toContain("liquid-glass-react");
    expect(notices).toContain("shuding/liquid-glass");

    const css = readFileSync(path.join(rootDir, "src", "styles.css"), "utf8");
    expect(css).toContain("--ee-lg-pane-border");
    expect(css).toContain("--edgeever-diagram-canvas: transparent");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("prefers-reduced-transparency: reduce");
    expect(css).toContain("forced-colors: active");
    expect(css).not.toMatch(/conic-gradient.*rainbow/i);
    expect(css).not.toContain("#18A4B8");
    expect(css).not.toContain("#4A7AF2");
    expect(css).not.toContain("#E84A64");
    expect(css).not.toMatch(/\[data-ee-lg-role="clear-button"\]\s*\{[^}]*position\s*:\s*relative/s);
    expect(css).toContain('[data-ee-lg-pos-rel="true"]');
    expect(css).toContain("--slate-950-rgb: 10 14 18");
    expect(css).toContain("--slate-500-rgb: 52 61 70");
    expect(css).toContain(".ee-lg-slider");
    expect(css).toContain('data-edgeever-window-transparent="true"');
    const enhancerSource = readFileSync(path.join(rootDir, "src", "enhancer.ts"), "utf8");
    expect(enhancerSource).toContain('setVar("--workspace-canvas", "transparent")');
    const indexSource = readFileSync(path.join(rootDir, "src", "index.ts"), "utf8");
    expect(indexSource).not.toContain("__eeLgPluginBridge");

    const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"));
    expect(pkg.devDependencies?.esbuild).toBeTruthy();
    expect(pkg.devDependencies?.typescript).toBeTruthy();
    expect(pkg.devDependencies?.vitest).toBeTruthy();
    expect(indexSource).toContain("visibilitychange");
    expect(indexSource).toContain("reassertTransparency");
    expect(indexSource).toContain("settingsLoadSeq");
    expect(indexSource).toContain("internalSettingWrites");
    const filterRegSource = readFileSync(path.join(rootDir, "src", "filter-registry.ts"), "utf8");
    expect(filterRegSource).toContain("existing.el.isConnected");
    const bgDialogSource = readFileSync(path.join(rootDir, "src", "background-dialog.ts"), "utf8");
    expect(bgDialogSource).toContain("ee-lg-dropzone__img");
    expect(bgDialogSource).not.toContain("backgroundImage = `url(");
    expect(typeof GlassFilterRegistry).toBe("function");
  });

  it("computes strict 0% full transparency and monotonic opacity/blur vars for light & dark modes", () => {
    const zeroLight = computeGlassOpacityVars(0, false);
    expect(zeroLight.sidebarBg).toBe("rgba(255, 255, 255, 0.000)");
    expect(zeroLight.listBg).toBe("rgba(255, 255, 255, 0.000)");
    expect(zeroLight.editorBg).toBe("rgba(252, 253, 254, 0.000)");
    expect(zeroLight.blurPx).toBe("0px");

    const zeroDark = computeGlassOpacityVars(-5, true);
    expect(zeroDark.sidebarBg).toBe("rgba(12, 16, 20, 0.000)");
    expect(zeroDark.editorBg).toBe("rgba(12, 16, 20, 0.000)");
    expect(zeroDark.blurPx).toBe("0px");

    const midLight = computeGlassOpacityVars(24, false);
    const highLight = computeGlassOpacityVars(99, false);
    expect(midLight.listBg).toBe("rgba(255, 255, 255, 0.240)");
    expect(highLight.listBg).toBe("rgba(255, 255, 255, 0.850)");
    expect(parseFloat(zeroLight.blurPx)).toBeLessThan(parseFloat(midLight.blurPx));
    expect(parseFloat(midLight.blurPx)).toBeLessThan(parseFloat(highLight.blurPx));

    const midDark = computeGlassOpacityVars(24, true);
    expect(midDark.sidebarBg).toMatch(/^rgba\(12, 16, 20,/);
    expect(midDark.cardActiveBg).toMatch(/^rgba\(255, 255, 255,/);
  });

  it("normalizes custom background configuration safely with clamped dim and fallback defaults", () => {
    expect(normalizeCustomBg(null)).toEqual(DEFAULT_CUSTOM_BG);
    expect(normalizeCustomBg({ src: "   ", fit: "stretch", dim: 999, fileName: "" })).toEqual({
      src: null,
      fit: "cover",
      dim: 65,
      fileName: null,
    });
    expect(
      normalizeCustomBg({
        src: " https://example.com/bg.webp ",
        fit: "contain",
        dim: -12,
        fileName: " bg.webp ",
      }),
    ).toEqual({
      src: "https://example.com/bg.webp",
      fit: "contain",
      dim: 0,
      fileName: "bg.webp",
    });
    expect(
      normalizeCustomBg({
        src: "javascript:alert(1)",
        fit: "cover",
        dim: 10,
        fileName: "bad",
      }).src,
    ).toBeNull();
  });

  it("parses glass opacity safely and mirrors root built assets to dist/", () => {
    expect(parseGlassOpacity(0, 24)).toBe(0);
    expect(parseGlassOpacity("0", 24)).toBe(0);
    expect(parseGlassOpacity("15", 24)).toBe(15);
    expect(parseGlassOpacity("", 24)).toBe(24);
    expect(parseGlassOpacity(null, 0)).toBe(0);
    expect(parseGlassOpacity(120, 24)).toBe(85);

    // Root built files mirror dist/ so EdgeEver GitHub raw & release links both work zero-config
    expect(readFileSync(path.join(rootDir, "main.js"), "utf8")).toBe(
      readFileSync(path.join(rootDir, "dist", "main.js"), "utf8"),
    );
    expect(readFileSync(path.join(rootDir, "styles.css"), "utf8")).toBe(
      readFileSync(path.join(rootDir, "dist", "styles.css"), "utf8"),
    );
  });
});

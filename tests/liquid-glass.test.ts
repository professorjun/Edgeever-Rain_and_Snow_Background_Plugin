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
import { computeScanPose } from "../src/scan-effect";
import { PhysicsAtmosphereController } from "../src/studio-layers";
import { DEFAULT_SETTINGS, parseGlassOpacity } from "../src/types";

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

describe("Optical scan contracts", () => {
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
    expect(manifest.id).toMatch(/^[a-z0-9]+(?:[._-][a-z0-9]+)+$/);
    expect(manifest.id.startsWith("org.edgeever.")).toBe(false);
    expect(manifest.version).toBe("4.0.0");
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    expect(manifest.platforms).toEqual(["web", "desktop"]);
    expect(manifest.themeApiVersion).toBeUndefined();
    expect(manifest.modes).toBeUndefined();
    expect(manifest.author).toBe("LWY");
    expect(manifest.locales["zh-CN"].name.length).toBeGreaterThanOrEqual(1);
    expect(manifest.locales["zh-CN"].name.length).toBeLessThanOrEqual(200);
    expect(manifest.locales["zh-CN"].description.length).toBeLessThanOrEqual(2000);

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
    expect(keys).toContain("atmosphere_effect");
    expect(keys).not.toContain("rain_effect");
    expect(keys).not.toContain("weather_mode");
    expect(keys).not.toContain("rain_intensity");
    expect(keys).not.toContain("window_fog");
    expect(keys).not.toContain("glass_clarity");

    const atmosphereField = manifest.settings.fields.find(
      (f: { key: string }) => f.key === "atmosphere_effect",
    );
    expect(atmosphereField.type).toBe("select");
    expect(atmosphereField.default).toBe("off");
    expect(atmosphereField.options.map((o: { value: string }) => o.value)).toEqual([
      "off",
      "rain",
      "snow",
    ]);
    const pointerFluidField = manifest.settings.fields.find(
      (f: { key: string }) => f.key === "pointer_fluid",
    );
    const pointerWaveField = manifest.settings.fields.find(
      (f: { key: string }) => f.key === "pointer_wave",
    );
    expect(pointerFluidField?.type).toBe("boolean");
    expect(pointerFluidField?.default).toBe(false);
    expect(pointerWaveField?.type).toBe("boolean");
    expect(pointerWaveField?.default).toBe(false);
    expect(keys).toContain("fluid_palette");
    expect(keys).toContain("object_widget_effect");
    const fluidPaletteField = manifest.settings.fields.find(
      (f: { key: string }) => f.key === "fluid_palette",
    );
    expect(fluidPaletteField.default).toBe("ink");
    expect(keys).not.toContain("desktop_window_material");
    expect(keys).toContain("glass_opacity");
    expect(keys).toContain("desktop_material_mode");

    const opacityField = manifest.settings.fields.find((f: { key: string }) => f.key === "glass_opacity");
    expect(opacityField.type).toBe("number");
    expect(opacityField.min).toBe(0);
    expect(opacityField.max).toBe(85);
    expect(opacityField.default).toBe(0);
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
    for (const coreVar of [
      "--workspace-canvas",
      "--workspace-sidebar",
      "--workspace-memo-list",
      "--workspace-editor",
      "--workspace-divider",
      "--workspace-memo-divider",
      "--workspace-selection",
      "--workspace-hover",
    ]) {
      expect(css).toContain(coreVar);
    }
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

  it("parses glass opacity safely and mirrors root built assets to dist/", async () => {
    expect(parseGlassOpacity(0, 24)).toBe(0);
    expect(parseGlassOpacity("0", 24)).toBe(0);
    expect(parseGlassOpacity("15", 24)).toBe(15);
    expect(parseGlassOpacity("", 24)).toBe(24);
    expect(parseGlassOpacity(null, 0)).toBe(0);
    expect(parseGlassOpacity(120, 24)).toBe(85);

    // Root built files mirror dist/ so EdgeEver GitHub raw & release links both work zero-config
    const builtMain = readFileSync(path.join(rootDir, "main.js"), "utf8");
    expect(builtMain).toBe(readFileSync(path.join(rootDir, "dist", "main.js"), "utf8"));
    expect(readFileSync(path.join(rootDir, "styles.css"), "utf8")).toBe(
      readFileSync(path.join(rootDir, "dist", "styles.css"), "utf8"),
    );
    // Ensure merged WebGPU bundle stays under 5 MB and loads cleanly via data: URL
    expect(Buffer.byteLength(builtMain, "utf8")).toBeLessThanOrEqual(5 * 1024 * 1024);
    expect(builtMain).not.toContain("import.meta.url");
    const dataUrl = `data:text/javascript;base64,${Buffer.from(builtMain, "utf8").toString("base64")}`;
    const mod = await import(dataUrl);
    expect(typeof mod.default?.activate).toBe("function");
    expect(typeof mod.default?.deactivate).toBe("function");
  });

  it("allows pointer fluid and wave trails to be toggled independently and cleans up on null WebGL2", () => {
    const children: Array<{ id?: string; dataset: Record<string, string>; style: { cssText: string }; removed?: boolean; children: unknown[]; appendChild: (c: unknown) => void; remove: () => void; setAttribute: () => void; getContext: () => null; isConnected: boolean }> = [];
    const makeEl = () => {
      const el = {
        id: "",
        dataset: {} as Record<string, string>,
        style: { cssText: "" },
        removed: false,
        isConnected: true,
        children: [] as unknown[],
        appendChild(c: unknown) {
          this.children.push(c);
        },
        remove() {
          this.removed = true;
          this.isConnected = false;
        },
        setAttribute() {},
        getContext: () => null,
      };
      return el;
    };
    const fakeDoc = {
      documentElement: {
        getAttribute: () => null,
        classList: { contains: () => false },
        appendChild(c: (typeof children)[number]) {
          children.push(c);
        },
      },
      body: {
        appendChild(c: (typeof children)[number]) {
          children.push(c);
        },
      },
      createElement: () => makeEl(),
    } as unknown as Document;

    const ctrl = new PhysicsAtmosphereController(fakeDoc);
    ctrl.update({ ...DEFAULT_SETTINGS, atmosphereEffect: "snow", pointerFluid: true, pointerWave: true }, false);
    expect(children.length).toBe(1);
    // Both canvases gracefully removed when WebGL2 is unavailable
    expect(children[0]!.children.every((c) => (c as { removed?: boolean }).removed)).toBe(true);
    ctrl.update({ ...DEFAULT_SETTINGS, atmosphereEffect: "snow", pointerFluid: false, pointerWave: false }, false);
    expect(children[0]!.removed).toBe(true);
    ctrl.dispose();
  });
});

/**
 * Shared SVG <filter> registry for live Chromium backdrop-filter refraction.
 * Pure achromatic crystal lens displacement — zero artificial color saturation
 * or rainbow edges, letting the real rain window refract cleanly through curved rims.
 */

import {
  DEFAULT_OPTICS,
  buildDisplacementSet,
  buildProfileTable,
  clamp,
  computeShapeMetrics,
  sliceLayout,
} from "./optics";
import type { RefractionStrength } from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

export interface GlassFilterSpec {
  width: number;
  height: number;
  radius: number;
  bezel: number;
  variant: "clear" | "tinted";
  strength: RefractionStrength;
  dpr: number;
}

const STRENGTH_SCALE: Record<RefractionStrength, number> = {
  subtle: 0.7,
  balanced: 1.12,
  pronounced: 1.55,
};

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "href") {
      el.setAttribute("href", String(v));
      el.setAttributeNS(XLINK_NS, "xlink:href", String(v));
    } else {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

export class GlassFilterRegistry {
  private readonly doc: Document;
  private svg: SVGSVGElement | null = null;
  private defs: SVGDefsElement | null = null;
  private readonly filters = new Map<string, { id: string; el: SVGFilterElement; refCount: number }>();
  private counter = 0;
  private epoch = 0;

  constructor(doc: Document) {
    this.doc = doc;
  }

  private ensureRoot(): SVGDefsElement {
    if (this.defs && this.svg?.isConnected) return this.defs;
    // Previous SVG root was removed from DOM; bump epoch and drop stale refs so old release() calls cannot delete rebuilt filters.
    this.epoch += 1;
    this.filters.clear();
    const svg = createSvgEl(this.doc, "svg", {
      id: "edgeever-liquid-glass-svg-defs",
      "aria-hidden": "true",
      focusable: "false",
      width: 0,
      height: 0,
    });
    svg.style.cssText =
      "position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;z-index:-1;";
    const defs = createSvgEl(this.doc, "defs", {});
    svg.appendChild(defs);
    (this.doc.body ?? this.doc.documentElement).appendChild(svg);
    this.svg = svg;
    this.defs = defs;
    return defs;
  }

  private cacheKey(spec: GlassFilterSpec): string {
    const qw = Math.max(24, Math.round(spec.width / 8) * 8);
    const qh = Math.max(24, Math.round(spec.height / 8) * 8);
    const qr = Math.round(spec.radius / 2) * 2;
    const qb = Math.round(spec.bezel / 2) * 2;
    return `${qw}x${qh}|r${qr}|b${qb}|${spec.variant}|${spec.strength}|dpr${spec.dpr}`;
  }

  acquire(spec: GlassFilterSpec): { filterId: string; key: string; epoch: number } {
    const key = this.cacheKey(spec);
    const existing = this.filters.get(key);
    if (existing && existing.el.isConnected && this.svg?.isConnected) {
      existing.refCount += 1;
      return { filterId: existing.id, key, epoch: this.epoch };
    }
    if (existing) {
      this.filters.delete(key);
    }

    const qw = Math.max(24, Math.round(spec.width / 8) * 8);
    const qh = Math.max(24, Math.round(spec.height / 8) * 8);
    const metrics = computeShapeMetrics(qw, qh, spec.radius, spec.bezel);
    const dispSet = buildDisplacementSet(metrics, spec.dpr, DEFAULT_OPTICS);
    const slices = sliceLayout(metrics);
    const table = buildProfileTable(DEFAULT_OPTICS);

    const variantFactor = spec.variant === "tinted" ? 0.62 : 1.0;
    const rawScale = metrics.bezel * table.peak * STRENGTH_SCALE[spec.strength] * variantFactor;
    const maxSafeScale = Math.min(28, Math.min(qw, qh) * 0.38);
    const scale = Math.round(clamp(rawScale, 4, maxSafeScale) * 10) / 10;

    const filterId = `ee-lg-f-${++this.counter}`;
    const filter = createSvgEl(this.doc, "filter", {
      id: filterId,
      x: "0",
      y: "0",
      width: qw,
      height: qh,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    });

    filter.appendChild(
      createSvgEl(this.doc, "feFlood", {
        x: 0,
        y: 0,
        width: qw,
        height: qh,
        "flood-color": "rgb(128, 128, 128)",
        "flood-opacity": "1",
        result: "neutral-map",
      }),
    );

    const mergeNodes: SVGElement[] = [createSvgEl(this.doc, "feMergeNode", { in: "neutral-map" })];
    for (const slice of slices) {
      const tile = dispSet[slice.key];
      const res = `tile-${slice.key}`;
      filter.appendChild(
        createSvgEl(this.doc, "feImage", {
          href: tile.url,
          x: slice.x,
          y: slice.y,
          width: slice.width,
          height: slice.height,
          preserveAspectRatio: "none",
          result: res,
        }),
      );
      mergeNodes.push(createSvgEl(this.doc, "feMergeNode", { in: res }));
    }
    const merge = createSvgEl(this.doc, "feMerge", { result: "disp-map" });
    for (const node of mergeNodes) merge.appendChild(node);
    filter.appendChild(merge);

    // Real crystal clarity: clear glass has near-zero blur (0.75px), tinted menus moderate blur (5px)
    const blurStd = spec.variant === "tinted" ? 5.0 : 0.75;
    filter.appendChild(
      createSvgEl(this.doc, "feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: blurStd,
        result: "soft-bg",
      }),
    );

    // Pure achromatic Snell optical displacement
    filter.appendChild(
      createSvgEl(this.doc, "feDisplacementMap", {
        in: "soft-bg",
        in2: "disp-map",
        scale,
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: "refracted",
      }),
    );

    // Keep natural color fidelity (1.06 — no oversaturated rainbow tint)
    filter.appendChild(
      createSvgEl(this.doc, "feColorMatrix", {
        in: "refracted",
        type: "saturate",
        values: "1.06",
      }),
    );

    const defs = this.ensureRoot();
    defs.appendChild(filter);
    this.filters.set(key, { id: filterId, el: filter, refCount: 1 });
    return { filterId, key, epoch: this.epoch };
  }

  release(key: string, epoch?: number): void {
    if (epoch !== undefined && epoch !== this.epoch) return;
    const entry = this.filters.get(key);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.el.remove();
      this.filters.delete(key);
    }
  }

  getActiveCount(): number {
    return this.filters.size;
  }

  dispose(): void {
    this.filters.clear();
    this.svg?.remove();
    this.svg = null;
    this.defs = null;
  }
}

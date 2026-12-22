/**
 * Optical refraction model, analytic rounded-rectangle field, and exact PNG encoder.
 *
 * Adapted under MIT License from:
 * - glassy-liquid (Copyright (c) 2026 thirtynine)
 *   https://github.com/9und30/glassy-liquid/tree/2361eb1f03979703db988180028ccc6d5fc23fe5
 * - liquid-glass-react (MIT)
 *   https://github.com/rdev/liquid-glass-react/tree/ac48eab18d1f7f444ae30002d240cae29c863a21
 * - liquid-glass (MIT)
 *   https://github.com/shuding/liquid-glass/tree/a2d2e847f793430e3409a52927af815a23f4d372
 */

export type BezelProfile = "squircle" | "convex" | "flat";

export interface OpticsConfig {
  profile: BezelProfile;
  /** Glass refractive index (typical crown/soda-lime glass ≈ 1.5). */
  ior: number;
  /** Rim height relative to bezel width. */
  thickness: number;
  /** Optical separation between glass slab and background plane. */
  float: number;
}

export const DEFAULT_OPTICS: OpticsConfig = {
  profile: "squircle",
  ior: 1.5,
  thickness: 1,
  float: 0.55,
};

export interface ProfileTable {
  /** Normalized inward displacement magnitude over bezel depth [0, 1]. Last sample is strictly 0. */
  values: Float32Array;
  /** Raw peak displacement in bezel units before normalization. */
  peak: number;
}

export interface ShapeMetrics {
  width: number;
  height: number;
  radius: number;
  bezel: number;
  kx: number;
  ky: number;
}

export interface FieldSample {
  depth: number;
  nx: number;
  ny: number;
}

export interface MapImage {
  url: string;
  width: number;
  height: number;
}

export type SliceKey = "tl" | "tr" | "bl" | "br" | "t" | "b" | "l" | "r";
export type DisplacementSet = Record<SliceKey, MapImage>;

export interface SliceRect {
  key: SliceKey;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export function surfaceHeight(profile: BezelProfile, t: number): number {
  const x = clamp(t, 0, 1);
  if (profile === "flat") return 1;
  if (profile === "convex") return Math.sqrt(1 - (1 - x) * (1 - x));
  // Apple-style squircle rim: smooth tangent into flat central optical plate
  return Math.pow(1 - Math.pow(1 - x, 4), 0.25);
}

/**
 * Snell-Descartes lateral displacement (in bezel units) of a vertical ray
 * crossing the curved rim at normalized depth `t` (0 = outer rim, 1 = flat plate).
 */
export function rayDisplacement(config: OpticsConfig, t: number): number {
  if (config.profile === "flat") return 0;
  const h = 1e-4;
  const a = Math.max(0, t - h);
  const b = Math.min(1, t + h);
  const slope =
    (config.thickness * (surfaceHeight(config.profile, b) - surfaceHeight(config.profile, a))) /
    (b - a);
  const alpha = Math.atan(Math.abs(slope));
  const sinT = Math.sin(alpha) / config.ior;
  const theta = Math.asin(clamp(sinT, -1, 1));
  const deviation = alpha - theta;
  const height = config.float + config.thickness * surfaceHeight(config.profile, t);
  return Math.sign(slope) * height * Math.tan(deviation);
}

const profileCache = new Map<string, ProfileTable>();

export function buildProfileTable(config: OpticsConfig = DEFAULT_OPTICS, samples = 256): ProfileTable {
  const key = `${config.profile}|${config.ior}|${config.thickness}|${config.float}|${samples}`;
  const cached = profileCache.get(key);
  if (cached) return cached;

  const raw = new Float32Array(samples);
  let peak = 0;
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const v = rayDisplacement(config, t);
    raw[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  const values = new Float32Array(samples);
  if (peak > 0) {
    for (let i = 0; i < samples; i++) values[i] = raw[i]! / peak;
  }
  // Guarantee an optically neutral flat center.
  values[samples - 1] = 0;
  const table: ProfileTable = { values, peak };
  profileCache.set(key, table);
  return table;
}

export function sampleProfile(table: ProfileTable, t: number): number {
  if (t >= 1) return 0;
  const n = table.values.length;
  const x = clamp(t, 0, 1) * n - 0.5;
  if (x <= 0) return table.values[0]!;
  const i = Math.floor(x);
  const f = x - i;
  const a = table.values[i]!;
  const b = i + 1 < n ? table.values[i + 1]! : 0;
  return a + (b - a) * f;
}

/**
 * Compute bezel and corner tile metrics constrained by control size so narrow
 * bars never fold across their own center. StyleKit bezel band: 8–24px.
 */
export function computeShapeMetrics(
  width: number,
  height: number,
  radiusPx: number,
  desiredBezelPx: number,
): ShapeMetrics {
  const w = Math.max(16, Math.round(width));
  const h = Math.max(16, Math.round(height));
  const maxR = Math.min(w, h) / 2;
  const radius = clamp(radiusPx, 0, maxR);
  const maxBezel = Math.min(24, Math.min(w, h) * 0.42);
  const bezel = clamp(desiredBezelPx, Math.min(8, maxBezel), maxBezel);
  const k = Math.max(radius, bezel);
  return {
    width: w,
    height: h,
    radius,
    bezel,
    kx: Math.min(k, w / 2),
    ky: Math.min(k, h / 2),
  };
}

/**
 * Analytic signed distance field & outward unit normal in the top-left corner tile.
 */
export function cornerField(
  x: number,
  y: number,
  kx: number,
  ky: number,
  r: number,
  out: FieldSample,
): FieldSample {
  const px = kx - x;
  const py = ky - y;
  const qx = px - (kx - r);
  const qy = py - (ky - r);
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy);
    out.depth = r - len;
    out.nx = -qx / len;
    out.ny = -qy / len;
  } else if (qx > qy) {
    out.depth = r - qx;
    out.nx = -1;
    out.ny = 0;
  } else {
    out.depth = r - qy;
    out.nx = 0;
    out.ny = -1;
  }
  if (!Number.isFinite(out.nx) || !Number.isFinite(out.ny)) {
    out.nx = -Math.SQRT1_2;
    out.ny = -Math.SQRT1_2;
  }
  return out;
}

export function sliceLayout(m: ShapeMetrics): SliceRect[] {
  const { width: w, height: h, kx, ky } = m;
  const slices: SliceRect[] = [
    { key: "tl", x: 0, y: 0, width: kx, height: ky },
    { key: "tr", x: w - kx, y: 0, width: kx, height: ky },
    { key: "bl", x: 0, y: h - ky, width: kx, height: ky },
    { key: "br", x: w - kx, y: h - ky, width: kx, height: ky },
  ];
  const ew = w - 2 * kx;
  const eh = h - 2 * ky;
  if (ew > 0.25) {
    slices.push({ key: "t", x: kx, y: 0, width: ew, height: ky });
    slices.push({ key: "b", x: kx, y: h - ky, width: ew, height: ky });
  }
  if (eh > 0.25) {
    slices.push({ key: "l", x: 0, y: ky, width: kx, height: eh });
    slices.push({ key: "r", x: w - kx, y: ky, width: kx, height: eh });
  }
  return slices;
}

/* ---------------- Minimal exact stored PNG encoder (RGBA8) ---------------- */

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

export function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const start = i * 65535;
    const len = Math.min(65535, raw.length - start);
    zlib[o++] = i === blocks - 1 ? 1 : 0;
    zlib[o++] = len & 0xff;
    zlib[o++] = (len >>> 8) & 0xff;
    zlib[o++] = ~len & 0xff;
    zlib[o++] = (~len >>> 8) & 0xff;
    zlib.set(raw.subarray(start, start + len), o);
    o += len;
  }
  const ad = adler32(raw);
  zlib[o++] = (ad >>> 24) & 0xff;
  zlib[o++] = (ad >>> 16) & 0xff;
  zlib[o++] = (ad >>> 8) & 0xff;
  zlib[o] = ad & 0xff;

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks: Array<[string, Uint8Array]> = [
    ["IHDR", ihdr],
    ["IDAT", zlib],
    ["IEND", new Uint8Array(0)],
  ];
  let total = 8;
  for (const [, data] of chunks) total += 12 + data.length;
  const png = new Uint8Array(total);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let p = 8;
  const view = new DataView(png.buffer);
  for (const [type, data] of chunks) {
    view.setUint32(p, data.length);
    for (let i = 0; i < 4; i++) png[p + 4 + i] = type.charCodeAt(i);
    png.set(data, p + 8);
    view.setUint32(p + 8 + data.length, crc32(png, p + 4, p + 8 + data.length));
    p += 12 + data.length;
  }
  return png;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  if (typeof btoa === "function") return btoa(binary);
  return Buffer.from(bytes).toString("base64");
}

export function pngDataUrl(width: number, height: number, rgba: Uint8ClampedArray): string {
  // Exact stored PNG avoids color-management drift on neutral 128 displacement pixels.
  return `data:image/png;base64,${bytesToBase64(encodePng(width, height, rgba))}`;
}

/* ---------------- 9-Slice Displacement Map Cache ---------------- */

const displacementCache = new Map<string, DisplacementSet>();
const encodeChannel = (v: number): number => clamp(Math.round(127.5 + v * 127.5), 0, 255);
const quantize = (v: number): number => Math.round(v * 2) / 2;

export function buildDisplacementSet(
  m: ShapeMetrics,
  dpr: number,
  optics: OpticsConfig = DEFAULT_OPTICS,
): DisplacementSet {
  const r = quantize(m.radius);
  const b = quantize(m.bezel);
  const kx = quantize(m.kx);
  const ky = quantize(m.ky);
  const d = clamp(Math.round(dpr * 2) / 2, 1, 2);
  const key = `${r}|${b}|${kx}|${ky}|${d}|${optics.profile}|${optics.ior}`;
  const cached = displacementCache.get(key);
  if (cached) return cached;

  const table = buildProfileTable(optics);
  const cw = Math.max(1, Math.ceil(kx * d));
  const ch = Math.max(1, Math.ceil(ky * d));
  const sample: FieldSample = { depth: 0, nx: 0, ny: 0 };

  const magAt = (depth: number): number => (b <= 0 ? 0 : sampleProfile(table, Math.max(0, depth) / b));

  const renderCorner = (flipX: boolean, flipY: boolean): MapImage => {
    const px = new Uint8ClampedArray(cw * ch * 4);
    for (let j = 0; j < ch; j++) {
      const ty = flipY ? ch - 1 - j : j;
      const y = Math.min(ky, (ty + 0.5) / d);
      for (let i = 0; i < cw; i++) {
        const tx = flipX ? cw - 1 - i : i;
        const x = Math.min(kx, (tx + 0.5) / d);
        cornerField(x, y, kx, ky, r, sample);
        const mag = magAt(sample.depth);
        const vx = -sample.nx * mag * (flipX ? -1 : 1);
        const vy = -sample.ny * mag * (flipY ? -1 : 1);
        const o = (j * cw + i) * 4;
        px[o] = encodeChannel(vx);
        px[o + 1] = encodeChannel(vy);
        px[o + 2] = 128;
        px[o + 3] = 255;
      }
    }
    return { url: pngDataUrl(cw, ch, px), width: cw, height: ch };
  };

  const renderEdge = (side: "t" | "b" | "l" | "r"): MapImage => {
    const horizontal = side === "t" || side === "b";
    const len = horizontal ? ch : cw;
    const w = horizontal ? 2 : cw;
    const h = horizontal ? ch : 2;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let k = 0; k < len; k++) {
      const depth = (k + 0.5) / d;
      const mag = magAt(depth);
      const v = side === "t" || side === "l" ? mag : -mag;
      for (let s = 0; s < 2; s++) {
        const idx = side === "t" || side === "l" ? k : len - 1 - k;
        const i = horizontal ? s : idx;
        const j = horizontal ? idx : s;
        const o = (j * w + i) * 4;
        px[o] = encodeChannel(horizontal ? 0 : v);
        px[o + 1] = encodeChannel(horizontal ? v : 0);
        px[o + 2] = 128;
        px[o + 3] = 255;
      }
    }
    return { url: pngDataUrl(w, h, px), width: w, height: h };
  };

  const set: DisplacementSet = {
    tl: renderCorner(false, false),
    tr: renderCorner(true, false),
    bl: renderCorner(false, true),
    br: renderCorner(true, true),
    t: renderEdge("t"),
    b: renderEdge("b"),
    l: renderEdge("l"),
    r: renderEdge("r"),
  };
  if (displacementCache.size > 96) displacementCache.clear();
  displacementCache.set(key, set);
  return set;
}

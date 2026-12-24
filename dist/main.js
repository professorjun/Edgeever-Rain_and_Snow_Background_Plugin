/*
 * EdgeEver Liquid Glass Appearance Plugin (MIT License)
 * Optical refraction adapted from glassy-liquid (MIT, Copyright (c) 2026 thirtynine),
 * rdev/liquid-glass-react (MIT), and shuding/liquid-glass (MIT).
 */

// src/optics.ts
var DEFAULT_OPTICS = {
  profile: "squircle",
  ior: 1.5,
  thickness: 1,
  float: 0.55
};
var clamp = (v, min, max) => v < min ? min : v > max ? max : v;
function surfaceHeight(profile, t) {
  const x = clamp(t, 0, 1);
  if (profile === "flat") return 1;
  if (profile === "convex") return Math.sqrt(1 - (1 - x) * (1 - x));
  return Math.pow(1 - Math.pow(1 - x, 4), 0.25);
}
function rayDisplacement(config, t) {
  if (config.profile === "flat") return 0;
  const h = 1e-4;
  const a = Math.max(0, t - h);
  const b = Math.min(1, t + h);
  const slope = config.thickness * (surfaceHeight(config.profile, b) - surfaceHeight(config.profile, a)) / (b - a);
  const alpha = Math.atan(Math.abs(slope));
  const sinT = Math.sin(alpha) / config.ior;
  const theta = Math.asin(clamp(sinT, -1, 1));
  const deviation = alpha - theta;
  const height = config.float + config.thickness * surfaceHeight(config.profile, t);
  return Math.sign(slope) * height * Math.tan(deviation);
}
var profileCache = /* @__PURE__ */ new Map();
function buildProfileTable(config = DEFAULT_OPTICS, samples = 256) {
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
    for (let i = 0; i < samples; i++) values[i] = raw[i] / peak;
  }
  values[samples - 1] = 0;
  const table = { values, peak };
  profileCache.set(key, table);
  return table;
}
function sampleProfile(table, t) {
  if (t >= 1) return 0;
  const n = table.values.length;
  const x = clamp(t, 0, 1) * n - 0.5;
  if (x <= 0) return table.values[0];
  const i = Math.floor(x);
  const f = x - i;
  const a = table.values[i];
  const b = i + 1 < n ? table.values[i + 1] : 0;
  return a + (b - a) * f;
}
function computeShapeMetrics(width, height, radiusPx, desiredBezelPx) {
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
    ky: Math.min(k, h / 2)
  };
}
function cornerField(x, y, kx, ky, r, out) {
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
function sliceLayout(m) {
  const { width: w, height: h, kx, ky } = m;
  const slices = [
    { key: "tl", x: 0, y: 0, width: kx, height: ky },
    { key: "tr", x: w - kx, y: 0, width: kx, height: ky },
    { key: "bl", x: 0, y: h - ky, width: kx, height: ky },
    { key: "br", x: w - kx, y: h - ky, width: kx, height: ky }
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
var crcTable;
function crc32(bytes, start, end) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c2 = n;
      for (let k = 0; k < 8; k++) c2 = c2 & 1 ? 3988292384 ^ c2 >>> 1 : c2 >>> 1;
      crcTable[n] = c2 >>> 0;
    }
  }
  let c = 4294967295;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return (b << 16 | a) >>> 0;
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 120;
  zlib[1] = 1;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const start = i * 65535;
    const len = Math.min(65535, raw.length - start);
    zlib[o++] = i === blocks - 1 ? 1 : 0;
    zlib[o++] = len & 255;
    zlib[o++] = len >>> 8 & 255;
    zlib[o++] = ~len & 255;
    zlib[o++] = ~len >>> 8 & 255;
    zlib.set(raw.subarray(start, start + len), o);
    o += len;
  }
  const ad = adler32(raw);
  zlib[o++] = ad >>> 24 & 255;
  zlib[o++] = ad >>> 16 & 255;
  zlib[o++] = ad >>> 8 & 255;
  zlib[o] = ad & 255;
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [
    ["IHDR", ihdr],
    ["IDAT", zlib],
    ["IEND", new Uint8Array(0)]
  ];
  let total = 8;
  for (const [, data] of chunks) total += 12 + data.length;
  const png = new Uint8Array(total);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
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
function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  if (typeof btoa === "function") return btoa(binary);
  return Buffer.from(bytes).toString("base64");
}
function pngDataUrl(width, height, rgba) {
  return `data:image/png;base64,${bytesToBase64(encodePng(width, height, rgba))}`;
}
var displacementCache = /* @__PURE__ */ new Map();
var encodeChannel = (v) => clamp(Math.round(127.5 + v * 127.5), 0, 255);
var quantize = (v) => Math.round(v * 2) / 2;
function buildDisplacementSet(m, dpr, optics = DEFAULT_OPTICS) {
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
  const sample = { depth: 0, nx: 0, ny: 0 };
  const magAt = (depth) => b <= 0 ? 0 : sampleProfile(table, Math.max(0, depth) / b);
  const renderCorner = (flipX, flipY) => {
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
  const renderEdge = (side) => {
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
  const set = {
    tl: renderCorner(false, false),
    tr: renderCorner(true, false),
    bl: renderCorner(false, true),
    br: renderCorner(true, true),
    t: renderEdge("t"),
    b: renderEdge("b"),
    l: renderEdge("l"),
    r: renderEdge("r")
  };
  if (displacementCache.size > 96) displacementCache.clear();
  displacementCache.set(key, set);
  return set;
}

// src/background-manager.ts
var STORAGE_KEY = "custom_background_v1";
var FALLBACK_LS_KEY = "ee_lg_custom_background_v1";
var DEFAULT_CUSTOM_BG = {
  src: null,
  fit: "cover",
  dim: 0,
  fileName: null
};
function isAllowedBackgroundSrc(raw) {
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function normalizeCustomBg(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CUSTOM_BG };
  const obj = raw;
  const trimmedSrc = typeof obj.src === "string" ? obj.src.trim() : "";
  const src = trimmedSrc && isAllowedBackgroundSrc(trimmedSrc) ? trimmedSrc : null;
  const fit = obj.fit === "contain" ? "contain" : "cover";
  const dim = typeof obj.dim === "number" && Number.isFinite(obj.dim) ? clamp(Math.round(obj.dim), 0, 65) : 0;
  const fileName = typeof obj.fileName === "string" && obj.fileName.trim() ? obj.fileName.trim() : null;
  return { src, fit, dim, fileName };
}
async function loadCustomBackground(context) {
  if (context.storage) {
    try {
      const saved = await context.storage.get(STORAGE_KEY);
      if (saved) return normalizeCustomBg(saved);
    } catch {
    }
  }
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(FALLBACK_LS_KEY);
      if (raw) return normalizeCustomBg(JSON.parse(raw));
    } catch {
    }
  }
  return { ...DEFAULT_CUSTOM_BG };
}
async function saveCustomBackground(context, config) {
  const normalized = normalizeCustomBg(config);
  let storedPrimary = false;
  let storedFallback = false;
  if (context.storage) {
    try {
      if (normalized.src) await context.storage.set(STORAGE_KEY, normalized);
      else await context.storage.remove(STORAGE_KEY);
      storedPrimary = true;
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.removeItem(FALLBACK_LS_KEY);
        } catch {
        }
      }
    } catch {
      try {
        await context.storage.remove(STORAGE_KEY);
      } catch {
      }
    }
  }
  if (!storedPrimary && typeof localStorage !== "undefined") {
    try {
      if (normalized.src) localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(normalized));
      else localStorage.removeItem(FALLBACK_LS_KEY);
      storedFallback = true;
    } catch {
    }
  }
  if (normalized.src && !storedPrimary && !storedFallback) {
    throw new Error("\u56FE\u7247\u4F53\u79EF\u8D85\u8FC7\u6D4F\u89C8\u5668\u672C\u5730\u5B58\u50A8\u4E0A\u9650\uFF0C\u8BF7\u6362\u4E00\u5F20\u8F83\u5C0F\u7684\u56FE\u7247\u6216\u6539\u7528\u56FE\u7247\u94FE\u63A5\u3002");
  }
}
var MAX_DATA_URL_CHARS = 9e5;
function compressImageFileToDataUrl(file, maxDimension = 2048) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("\u65E0\u6CD5\u8BFB\u53D6\u6240\u9009\u56FE\u7247\u6587\u4EF6\u3002"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("\u6240\u9009\u6587\u4EF6\u4E0D\u662F\u6709\u6548\u7684\u56FE\u7247\u683C\u5F0F\u3002"));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const safeMax = Number.isFinite(maxDimension) && maxDimension > 0 ? maxDimension : 2048;
        const encodeAt = (limit, quality) => {
          const scale = Math.min(1, limit / Math.max(w, h));
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement("canvas");
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext("2d");
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, tw, th);
          const webp = canvas.toDataURL("image/webp", quality);
          if (webp.startsWith("data:image/webp")) return webp;
          return canvas.toDataURL("image/jpeg", quality);
        };
        const steps = [
          [safeMax, 0.85],
          [Math.min(safeMax, 1440), 0.78],
          [Math.min(safeMax, 1080), 0.7]
        ];
        let best = null;
        for (const [limit, q] of steps) {
          const encoded = encodeAt(limit, q);
          if (encoded === null) break;
          best = encoded;
          if (best.length <= MAX_DATA_URL_CHARS) break;
        }
        if (!best) {
          reject(new Error("\u5F53\u524D\u6D4F\u89C8\u5668\u65E0\u6CD5\u538B\u7F29\u8BE5\u56FE\u7247\uFF0C\u8BF7\u6362\u4E00\u5F20\u8F83\u5C0F\u7684\u56FE\u7247\u6216\u6539\u7528\u56FE\u7247\u94FE\u63A5\u3002"));
          return;
        }
        if (best.length > MAX_DATA_URL_CHARS) {
          reject(new Error("\u56FE\u7247\u538B\u7F29\u540E\u4ECD\u8D85\u51FA\u672C\u5730\u5B58\u50A8\u4E0A\u9650\uFF0C\u8BF7\u6362\u4E00\u5F20\u66F4\u5C0F\u7684\u56FE\u7247\u6216\u6539\u7528\u56FE\u7247\u94FE\u63A5\u3002"));
          return;
        }
        resolve(best);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
var CustomBackgroundLayer = class {
  doc;
  root = null;
  imgEl = null;
  scrimEl = null;
  config;
  constructor(doc, config) {
    this.doc = doc;
    this.config = config;
  }
  start() {
    if (this.root?.isConnected) return;
    const root = this.doc.createElement("div");
    root.id = "edgeever-liquid-glass-custom-bg";
    root.setAttribute("aria-hidden", "true");
    root.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;overflow:hidden;";
    const img = this.doc.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;user-select:none;";
    const scrim = this.doc.createElement("div");
    scrim.style.cssText = "position:absolute;inset:0;pointer-events:none;";
    root.append(img, scrim);
    (this.doc.body ?? this.doc.documentElement).prepend(root);
    this.root = root;
    this.imgEl = img;
    this.scrimEl = scrim;
    this.apply();
  }
  update(config) {
    this.config = normalizeCustomBg(config);
    if (!this.root || !this.root.isConnected) {
      this.start();
      return;
    }
    this.apply();
  }
  reassert() {
    if (!this.root || !this.root.isConnected) {
      this.start();
      return;
    }
    this.apply();
  }
  apply() {
    if (!this.root || !this.imgEl || !this.scrimEl) return;
    const hasSrc = Boolean(this.config.src);
    this.doc.documentElement.setAttribute("data-ee-lg-has-bg", hasSrc ? "true" : "false");
    if (hasSrc && this.config.src) {
      if (this.imgEl.getAttribute("src") !== this.config.src) {
        this.imgEl.src = this.config.src;
      }
      this.imgEl.style.display = "block";
      this.imgEl.style.objectFit = this.config.fit;
      this.scrimEl.style.background = this.config.dim > 0 ? `rgba(0, 0, 0, ${(this.config.dim / 100).toFixed(2)})` : "transparent";
    } else {
      this.imgEl.removeAttribute("src");
      this.imgEl.style.display = "none";
      this.scrimEl.style.background = "transparent";
    }
  }
  dispose() {
    this.doc.documentElement.removeAttribute("data-ee-lg-has-bg");
    this.root?.remove();
    this.root = null;
    this.imgEl = null;
    this.scrimEl = null;
  }
};

// src/background-dialog.ts
function mountBackgroundImportDialog(container, deps) {
  let state = { ...deps.getBackground() };
  let busy = false;
  let errorMsg = "";
  container.classList.add("ee-lg-bg-dialog-root");
  container.innerHTML = `
    <div class="ee-lg-bg-dialog">
      <header class="ee-lg-inspector__header">
        <div>
          <h2 class="ee-lg-inspector__title">\u5BFC\u5165\u80CC\u666F\u56FE\u7247</h2>
          <p class="ee-lg-inspector__subtitle">
            \u652F\u6301\u672C\u5730\u4E0A\u4F20/\u62D6\u62FD\u56FE\u7247\u6216\u7C98\u8D34\u56FE\u7247\u94FE\u63A5\u3002\u672A\u5BFC\u5165\u65F6\u4FDD\u6301\u5E72\u51C0\u7D20\u5E95\uFF0C\u5BFC\u5165\u540E\u81EA\u52A8\u4E0E\u900F\u660E\u6DB2\u6001\u73BB\u7483\u548C\u96E8\u6EF4\u6298\u5C04\u8054\u52A8\u3002
          </p>
        </div>
      </header>

      <div class="ee-lg-dropzone" data-role="dropzone" tabindex="0" role="button" aria-label="\u70B9\u51FB\u9009\u62E9\u6216\u62D6\u62FD\u672C\u5730\u56FE\u7247\u5230\u6B64\u533A\u57DF">
        <input type="file" accept="image/*" class="ee-lg-file-input" data-role="file-input" />
        <div class="ee-lg-dropzone__preview" data-role="preview">
          <img class="ee-lg-dropzone__img" data-role="preview-img" alt="" />
        </div>
        <div class="ee-lg-dropzone__prompt" data-role="prompt">
          <div class="ee-lg-dropzone__title">\u70B9\u51FB\u9009\u62E9\u672C\u5730\u56FE\u7247\uFF0C\u6216\u5C06\u56FE\u7247\u62D6\u5230\u8FD9\u91CC</div>
          <div class="ee-lg-dropzone__hint">\u652F\u6301 JPG / PNG / WebP / AVIF\uFF0C\u81EA\u52A8\u4F18\u5316\u5C3A\u5BF8\u5E76\u672C\u673A\u6301\u4E45\u4FDD\u5B58</div>
        </div>
      </div>

      <form class="ee-lg-url-form" data-role="url-form">
        <input
          type="url"
          class="ee-lg-url-input"
          data-role="url-input"
          placeholder="\u6216\u7C98\u8D34\u56FE\u7247\u94FE\u63A5\uFF08https://...\uFF09"
          aria-label="\u81EA\u5B9A\u4E49\u80CC\u666F\u56FE\u7247\u94FE\u63A5"
        />
        <button type="submit" class="ee-lg-btn-solid" data-role="url-apply">\u5E94\u7528\u94FE\u63A5</button>
      </form>

      <p class="ee-lg-bg-error" data-role="error" hidden></p>

      <div class="ee-lg-inspector__toolbar">
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">\u586B\u5145\u65B9\u5F0F</span>
          <div class="ee-lg-seg" role="group" aria-label="\u80CC\u666F\u586B\u5145\u65B9\u5F0F">
            <button type="button" class="ee-lg-seg__btn" data-fit="cover">\u94FA\u6EE1\u88C1\u5207\uFF08\u63A8\u8350\uFF09</button>
            <button type="button" class="ee-lg-seg__btn" data-fit="contain">\u5B8C\u6574\u663E\u793A</button>
          </div>
          <button type="button" class="ee-lg-btn-ghost" data-action="clear-bg">\u6E05\u9664\u80CC\u666F\uFF08\u6062\u590D\u7D20\u5E95\uFF09</button>
        </div>

        <div class="ee-lg-control-row ee-lg-slider-row">
          <label class="ee-lg-control-label" for="ee-lg-dim-range">\u80CC\u666F\u538B\u6697</label>
          <div class="ee-lg-slider-wrap">
            <span class="ee-lg-slider-hint">\u539F\u56FE 0%</span>
            <input
              id="ee-lg-dim-range"
              type="range"
              class="ee-lg-slider"
              min="0"
              max="65"
              step="1"
              value="${state.dim}"
              aria-label="\u80CC\u666F\u538B\u6697\u7A0B\u5EA6\u4EE5\u63D0\u5347\u6587\u5B57\u53EF\u8BFB\u6027"
            />
            <span class="ee-lg-slider-hint">\u6DF1\u6697</span>
            <output class="ee-lg-slider-value" data-role="dim-value">${state.dim}%</output>
          </div>
        </div>
      </div>
    </div>
  `;
  const dropzone = container.querySelector('[data-role="dropzone"]');
  const fileInput = container.querySelector('[data-role="file-input"]');
  const previewEl = container.querySelector('[data-role="preview"]');
  const previewImg = container.querySelector('[data-role="preview-img"]');
  const promptEl = container.querySelector('[data-role="prompt"]');
  const urlForm = container.querySelector('[data-role="url-form"]');
  const urlInput = container.querySelector('[data-role="url-input"]');
  const errorEl = container.querySelector('[data-role="error"]');
  const dimInput = container.querySelector("#ee-lg-dim-range");
  const dimValueEl = container.querySelector('[data-role="dim-value"]');
  const clearBtn = container.querySelector('[data-action="clear-bg"]');
  const render = () => {
    errorEl.hidden = !errorMsg;
    errorEl.textContent = errorMsg;
    if (state.src) {
      if (previewImg.getAttribute("src") !== state.src) {
        previewImg.src = state.src;
      }
      previewImg.style.objectFit = state.fit;
      previewEl.classList.add("is-visible");
      promptEl.querySelector(".ee-lg-dropzone__title").textContent = state.fileName ? `\u5F53\u524D\u80CC\u666F\uFF1A${state.fileName}\uFF08\u70B9\u51FB\u6216\u62D6\u62FD\u53EF\u66FF\u6362\uFF09` : "\u5DF2\u542F\u7528\u81EA\u5B9A\u4E49\u80CC\u666F\uFF08\u70B9\u51FB\u6216\u62D6\u62FD\u53EF\u66FF\u6362\uFF09";
    } else {
      previewImg.removeAttribute("src");
      previewEl.classList.remove("is-visible");
      promptEl.querySelector(".ee-lg-dropzone__title").textContent = "\u70B9\u51FB\u9009\u62E9\u672C\u5730\u56FE\u7247\uFF0C\u6216\u5C06\u56FE\u7247\u62D6\u5230\u8FD9\u91CC";
    }
    if (state.src && !state.src.startsWith("data:")) {
      urlInput.value = state.src;
    } else if (!state.src) {
      urlInput.value = "";
    }
    dimInput.value = String(state.dim);
    dimValueEl.textContent = `${state.dim}%`;
    clearBtn.disabled = !state.src || busy;
    container.querySelectorAll("[data-fit]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.fit === state.fit));
    });
  };
  const handleFile = async (file) => {
    if (!file || busy) return;
    if (!file.type.startsWith("image/")) {
      errorMsg = "\u8BF7\u9009\u62E9\u56FE\u7247\u6587\u4EF6\uFF08PNG / JPG / WebP / AVIF \u7B49\uFF09\u3002";
      render();
      return;
    }
    busy = true;
    errorMsg = "";
    render();
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      state = { ...state, src: dataUrl, fileName: file.name };
      await deps.onUpdateBackground(state);
      deps.context.ui.showNotice(`\u5DF2\u5BFC\u5165\u80CC\u666F\u56FE\u7247\uFF1A${file.name}`);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : "\u56FE\u7247\u5BFC\u5165\u5931\u8D25\uFF0C\u8BF7\u6362\u4E00\u5F20\u56FE\u7247\u91CD\u8BD5\u3002";
    } finally {
      busy = false;
      render();
    }
  };
  const onDropzoneClick = () => {
    if (!busy) fileInput.click();
  };
  const onDropzoneKeyDown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!busy) fileInput.click();
    }
  };
  const onFileChange = () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    void handleFile(file);
  };
  const onDragOver = (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  };
  const onDragLeave = () => {
    dropzone.classList.remove("is-dragover");
  };
  const onDrop = (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    void handleFile(file);
  };
  const probeImageUrl = (url, timeoutMs = 8e3) => new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(true);
      return;
    }
    const probe = new Image();
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    probe.onload = () => done(true);
    probe.onerror = () => done(false);
    probe.src = url;
  });
  const onUrlSubmit = (e) => {
    e.preventDefault();
    if (busy) return;
    const raw = urlInput.value.trim();
    if (!raw) {
      errorMsg = "\u8BF7\u8F93\u5165\u6709\u6548\u7684 http:// \u6216 https:// \u56FE\u7247\u5730\u5740\u3002";
      render();
      return;
    }
    let parsed;
    try {
      parsed = new URL(raw);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("\u4EC5\u652F\u6301 HTTP / HTTPS \u56FE\u7247\u94FE\u63A5\u3002");
      }
    } catch {
      errorMsg = "\u94FE\u63A5\u683C\u5F0F\u65E0\u6548\uFF0C\u8BF7\u8F93\u5165\u5B8C\u6574\u7684 https:// \u56FE\u7247 URL\u3002";
      render();
      return;
    }
    busy = true;
    errorMsg = "";
    render();
    void (async () => {
      const prev = state;
      try {
        const reachable = await probeImageUrl(parsed.href);
        if (!reachable) {
          errorMsg = "\u56FE\u7247\u65E0\u6CD5\u52A0\u8F7D\u6216\u88AB\u9632\u76D7\u94FE\u62E6\u622A\uFF0C\u8BF7\u66F4\u6362\u56FE\u7247\u94FE\u63A5\u6216\u6539\u7528\u672C\u5730\u4E0A\u4F20\u3002";
          return;
        }
        const next = { ...state, src: parsed.href, fileName: parsed.hostname };
        await deps.onUpdateBackground(next);
        state = next;
        deps.context.ui.showNotice("\u5DF2\u5E94\u7528\u81EA\u5B9A\u4E49\u80CC\u666F\u94FE\u63A5\u3002");
      } catch (err) {
        state = prev;
        errorMsg = err instanceof Error ? err.message : "\u80CC\u666F\u94FE\u63A5\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002";
      } finally {
        busy = false;
        render();
      }
    })();
  };
  const onDimInput = () => {
    const val = clamp(Number(dimInput.value) || 0, 0, 65);
    state = { ...state, dim: val };
    dimValueEl.textContent = `${val}%`;
    deps.onPreviewBackground(state);
  };
  const onDimChange = () => {
    const val = clamp(Number(dimInput.value) || 0, 0, 65);
    state = { ...state, dim: val };
    void deps.onUpdateBackground(state).then(() => render());
  };
  const onContainerClick = (e) => {
    const btn = e.target?.closest("button");
    if (!btn) return;
    if (btn.dataset.fit === "cover" || btn.dataset.fit === "contain") {
      state = { ...state, fit: btn.dataset.fit };
      void deps.onUpdateBackground(state).then(() => render());
    } else if (btn.dataset.action === "clear-bg") {
      errorMsg = "";
      state = { ...DEFAULT_CUSTOM_BG };
      void deps.onUpdateBackground(state).then(() => {
        deps.context.ui.showNotice("\u5DF2\u6E05\u9664\u81EA\u5B9A\u4E49\u80CC\u666F\uFF0C\u6062\u590D\u7EAF\u51C0\u7D20\u5E95\u3002");
        render();
      });
    }
  };
  dropzone.addEventListener("click", onDropzoneClick);
  dropzone.addEventListener("keydown", onDropzoneKeyDown);
  dropzone.addEventListener("dragover", onDragOver);
  dropzone.addEventListener("dragleave", onDragLeave);
  dropzone.addEventListener("drop", onDrop);
  fileInput.addEventListener("change", onFileChange);
  urlForm.addEventListener("submit", onUrlSubmit);
  dimInput.addEventListener("input", onDimInput);
  dimInput.addEventListener("change", onDimChange);
  container.addEventListener("click", onContainerClick);
  render();
  return () => {
    dropzone.removeEventListener("click", onDropzoneClick);
    dropzone.removeEventListener("keydown", onDropzoneKeyDown);
    dropzone.removeEventListener("dragover", onDragOver);
    dropzone.removeEventListener("dragleave", onDragLeave);
    dropzone.removeEventListener("drop", onDrop);
    fileInput.removeEventListener("change", onFileChange);
    urlForm.removeEventListener("submit", onUrlSubmit);
    dimInput.removeEventListener("input", onDimInput);
    dimInput.removeEventListener("change", onDimChange);
    container.removeEventListener("click", onContainerClick);
    container.classList.remove("ee-lg-bg-dialog-root");
  };
}

// src/codrops-sprites.ts
var DROP_ALPHA_DATA_URL = "data:image/png;base64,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";
var DROP_COLOR_DATA_URL = "data:image/png;base64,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";
var DROP_SHINE_DATA_URL = "data:image/png;base64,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";

// src/codrops-rain.ts
var OPTIMAL_RAIN_OPTIONS = {
  minR: 20,
  maxR: 50,
  maxDrops: 900,
  rainChance: 0.35,
  rainLimit: 6,
  dropletsRate: 50,
  dropletsSize: [3, 5.5],
  dropletsCleaningRadiusMultiplier: 0.28,
  globalTimeScale: 1,
  trailRate: 1,
  autoShrink: true,
  spawnArea: [-0.1, 0.95],
  trailScaleRange: [0.25, 0.35],
  collisionRadius: 0.45,
  collisionRadiusIncrease: 2e-4,
  dropFallMultiplier: 1,
  collisionBoostMultiplier: 0.05,
  collisionBoost: 1
};
var CODROPS_VERTEX_SHADER = `
precision mediump float;

attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;
var CODROPS_FRAGMENT_SHADER = `
precision mediump float;

uniform sampler2D u_waterMap;
uniform sampler2D u_textureShine;
uniform sampler2D u_textureFg;
uniform sampler2D u_textureBg;

uniform vec2 u_resolution;
uniform vec2 u_parallax;
uniform float u_parallaxFg;
uniform float u_parallaxBg;
uniform float u_textureRatio;
uniform float u_hasImage;
uniform float u_renderShine;
uniform float u_renderShadow;
uniform float u_minRefraction;
uniform float u_refractionDelta;
uniform float u_brightness;
uniform float u_alphaMultiply;
uniform float u_alphaSubtract;

vec4 blend(vec4 bg, vec4 fg) {
  vec3 bgm = bg.rgb * bg.a;
  vec3 fgm = fg.rgb * fg.a;
  float ia = 1.0 - fg.a;
  float a = (fg.a + bg.a * ia);
  vec3 rgb;
  if (a != 0.0) {
    rgb = (fgm + bgm * ia) / a;
  } else {
    rgb = vec3(0.0, 0.0, 0.0);
  }
  return vec4(rgb, a);
}

vec2 pixel() {
  return vec2(1.0, 1.0) / u_resolution;
}

vec2 parallax(float v) {
  return u_parallax * pixel() * v;
}

vec2 texCoord() {
  return vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y) / u_resolution;
}

vec2 scaledTexCoord() {
  float ratio = u_resolution.x / u_resolution.y;
  vec2 scale = vec2(1.0, 1.0);
  vec2 offset = vec2(0.0, 0.0);
  float ratioDelta = ratio - u_textureRatio;
  if (ratioDelta >= 0.0) {
    scale.y = (1.0 + ratioDelta);
    offset.y = ratioDelta / 2.0;
  } else {
    scale.x = (1.0 - ratioDelta);
    offset.x = -ratioDelta / 2.0;
  }
  return (texCoord() + offset) / scale;
}

vec4 fgColor(float x, float y) {
  float p2 = u_parallaxFg * 2.0;
  vec2 scale = vec2(
    (u_resolution.x + p2) / u_resolution.x,
    (u_resolution.y + p2) / u_resolution.y
  );

  vec2 sc = texCoord() / scale;
  vec2 offset = vec2(
    (1.0 - (1.0 / scale.x)) / 2.0,
    (1.0 - (1.0 / scale.y)) / 2.0
  );

  return texture2D(
    u_waterMap,
    (sc + offset) + (pixel() * vec2(x, y)) + parallax(u_parallaxFg)
  );
}

void main() {
  vec4 cur = fgColor(0.0, 0.0);

  float d = cur.b; // "thickness"
  float x = cur.g;
  float y = cur.r;

  float a = clamp(cur.a * u_alphaMultiply - u_alphaSubtract, 0.0, 1.0);
  vec2 refraction = (vec2(x, y) - 0.5) * 2.0;

  if (u_hasImage > 0.5) {
    // Exact Codrops Demo 1 (Rain) shader path over imported background image
    vec4 bg = texture2D(u_textureBg, scaledTexCoord() + parallax(u_parallaxBg));
    vec2 refractionParallax = parallax(u_parallaxBg - u_parallaxFg);
    vec2 refractionPos = scaledTexCoord()
      + (pixel() * refraction * (u_minRefraction + (d * u_refractionDelta)))
      + refractionParallax;

    vec4 tex = texture2D(u_textureFg, refractionPos);

    if (u_renderShine > 0.5) {
      float maxShine = 490.0;
      float minShine = maxShine * 0.18;
      vec2 shinePos = vec2(0.5, 0.5) + ((1.0 / 512.0) * refraction) * -(minShine + ((maxShine - minShine) * d));
      vec4 shine = texture2D(u_textureShine, shinePos);
      tex = blend(tex, shine);
    }

    vec4 fg = vec4(tex.rgb * u_brightness, a);

    if (u_renderShadow > 0.5) {
      float borderAlpha = fgColor(0.0, 0.0 - (d * 6.0)).a;
      borderAlpha = borderAlpha * u_alphaMultiply - (u_alphaSubtract + 0.5);
      borderAlpha = clamp(borderAlpha, 0.0, 1.0);
      borderAlpha *= 0.2;
      vec4 border = vec4(0.0, 0.0, 0.0, borderAlpha);
      fg = blend(border, fg);
    }

    gl_FragColor = blend(bg, fg);
    return;
  }

  // Exact Codrops Demo 2 shine + shadow composited transparently over plain canvas / native Mica
  vec4 fg = vec4(0.0);
  if (a > 0.001) {
    float maxShine = 490.0;
    float minShine = maxShine * 0.18;
    vec2 shinePos = vec2(0.5, 0.5) + ((1.0 / 512.0) * refraction) * -(minShine + ((maxShine - minShine) * d));
    vec4 shine = texture2D(u_textureShine, clamp(shinePos, vec2(0.0), vec2(1.0)));
    fg = vec4(shine.rgb, shine.a * a);
  }

  float borderAlpha = fgColor(0.0, 0.0 - (d * 6.0)).a;
  borderAlpha = borderAlpha * u_alphaMultiply - (u_alphaSubtract + 0.5);
  borderAlpha = clamp(borderAlpha, 0.0, 1.0) * 0.2;
  if (borderAlpha > 0.001) {
    fg = blend(vec4(0.0, 0.0, 0.0, borderAlpha), fg);
  }

  gl_FragColor = vec4(fg.rgb * fg.a, fg.a);
}
`;
function rand(from = 0, to = 1, interpolation) {
  const n = interpolation ? interpolation(Math.random()) : Math.random();
  return from + n * (to - from);
}
function chance(probability) {
  return Math.random() <= probability;
}
var DROP_SIZE = 64;
var RaindropSimulation = class {
  options;
  width;
  height;
  scale;
  drops = [];
  dropletsCounter = 0;
  constructor(width, height, scale = 1, options = {}) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.scale = Math.max(0.5, scale);
    this.options = { ...OPTIMAL_RAIN_OPTIONS, ...options };
  }
  get deltaR() {
    return Math.max(1, this.options.maxR - this.options.minR);
  }
  get logicalWidth() {
    return this.width / this.scale;
  }
  get logicalHeight() {
    return this.height / this.scale;
  }
  get areaMultiplier() {
    const area = this.width * this.height / Math.max(0.25, this.scale * this.scale);
    return Math.sqrt(area / (1024 * 768));
  }
  resize(width, height, scale) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.scale = Math.max(0.5, scale);
  }
  createDrop(partial) {
    if (this.drops.length >= this.options.maxDrops * this.areaMultiplier) return null;
    return {
      x: 0,
      y: 0,
      r: 0,
      spreadX: 0,
      spreadY: 0,
      momentum: 0,
      momentumX: 0,
      lastSpawn: 0,
      nextSpawn: 0,
      parent: null,
      isNew: true,
      killed: false,
      shrink: 0,
      ...partial
    };
  }
  step(rawTimeScale, callbacks) {
    const timeScale = Math.min(1.1, Math.max(0, rawTimeScale)) * this.options.globalTimeScale;
    const lw = this.logicalWidth;
    const lh = this.logicalHeight;
    const areaMul = this.areaMultiplier;
    if (this.options.dropletsRate > 0) {
      this.dropletsCounter += this.options.dropletsRate * timeScale * areaMul;
      while (this.dropletsCounter >= 1) {
        this.dropletsCounter -= 1;
        callbacks?.onSpawnDroplet?.(
          rand(0, lw),
          rand(0, lh),
          rand(this.options.dropletsSize[0], this.options.dropletsSize[1], (n) => n * n)
        );
      }
    }
    const newDrops = [];
    const limit = this.options.rainLimit * timeScale * areaMul;
    let count = 0;
    while (chance(this.options.rainChance * timeScale * areaMul) && count < limit) {
      count++;
      const r = rand(this.options.minR, this.options.maxR, (n) => n * n * n);
      const rainDrop = this.createDrop({
        x: rand(0, lw),
        y: rand(lh * this.options.spawnArea[0], lh * this.options.spawnArea[1]),
        r,
        momentum: 1 + (r - this.options.minR) * 0.1 + rand(0, 2),
        spreadX: 1.5,
        spreadY: 1.5
      });
      if (rainDrop) newDrops.push(rainDrop);
    }
    this.drops.sort((a, b) => {
      const va = a.y * lw + a.x;
      const vb = b.y * lw + b.x;
      return va > vb ? 1 : va === vb ? 0 : -1;
    });
    const maxR = this.options.maxR;
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i];
      if (drop.killed) continue;
      if (chance(
        (drop.r - this.options.minR * this.options.dropFallMultiplier) * (0.1 / this.deltaR) * timeScale
      )) {
        drop.momentum += rand(0, drop.r / maxR * 4);
      }
      if (this.options.autoShrink && drop.r <= this.options.minR && chance(0.05 * timeScale)) {
        drop.shrink += 0.01;
      }
      drop.r -= drop.shrink * timeScale;
      if (drop.r <= 0) {
        drop.killed = true;
        continue;
      }
      drop.lastSpawn += drop.momentum * timeScale * this.options.trailRate;
      if (drop.lastSpawn > drop.nextSpawn) {
        const trailDrop = this.createDrop({
          x: drop.x + rand(-drop.r, drop.r) * 0.1,
          y: drop.y - drop.r * 0.01,
          r: drop.r * rand(this.options.trailScaleRange[0], this.options.trailScaleRange[1]),
          spreadY: drop.momentum * 0.1,
          parent: drop
        });
        if (trailDrop) {
          newDrops.push(trailDrop);
          drop.r *= Math.pow(0.97, timeScale);
          drop.lastSpawn = 0;
          drop.nextSpawn = rand(this.options.minR, maxR) - drop.momentum * 2 * this.options.trailRate + (maxR - drop.r);
        }
      }
      drop.spreadX *= Math.pow(0.4, timeScale);
      drop.spreadY *= Math.pow(0.7, timeScale);
      const moved = drop.momentum > 0;
      if (moved && !drop.killed) {
        drop.y += drop.momentum * this.options.globalTimeScale;
        drop.x += drop.momentumX * this.options.globalTimeScale;
        if (drop.y > lh + drop.r) {
          drop.killed = true;
        }
      }
      const checkCollision = (moved || drop.isNew) && !drop.killed;
      drop.isNew = false;
      if (checkCollision) {
        const upper = Math.min(this.drops.length, i + 70);
        for (let j = i + 1; j < upper; j++) {
          const drop2 = this.drops[j];
          if (drop !== drop2 && drop.r > drop2.r && drop.parent !== drop2 && drop2.parent !== drop && !drop2.killed) {
            const dx = drop2.x - drop.x;
            const dy = drop2.y - drop.y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < (drop.r + drop2.r) * (this.options.collisionRadius + drop.momentum * this.options.collisionRadiusIncrease * timeScale)) {
              const pi = Math.PI;
              const a1 = pi * drop.r * drop.r;
              const a2 = pi * drop2.r * drop2.r;
              const targetR = Math.min(maxR, Math.sqrt((a1 + a2 * 0.8) / pi));
              drop.r = targetR;
              drop.momentumX += dx * 0.1;
              drop.spreadX = 0;
              drop.spreadY = 0;
              drop2.killed = true;
              drop.momentum = Math.max(
                drop2.momentum,
                Math.min(
                  40,
                  drop.momentum + targetR * this.options.collisionBoostMultiplier + this.options.collisionBoost
                )
              );
            }
          }
        }
      }
      drop.momentum -= Math.max(1, this.options.minR * 0.5 - drop.momentum) * 0.1 * timeScale;
      if (drop.momentum < 0) drop.momentum = 0;
      drop.momentumX *= Math.pow(0.7, timeScale);
      if (!drop.killed) {
        newDrops.push(drop);
        if (moved && this.options.dropletsRate > 0) {
          callbacks?.onClearDroplets?.(
            drop.x,
            drop.y,
            drop.r * this.options.dropletsCleaningRadiusMultiplier
          );
        }
        callbacks?.onDrawDrop?.(drop);
      }
    }
    this.drops = newDrops;
  }
  clear() {
    this.drops = [];
    this.dropletsCounter = 0;
  }
};
function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}
function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  if (!vs) return null;
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!fs) {
    gl.deleteShader(vs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}
function loadImageElement(src) {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
function drawFittedImage(ctx, img, tw, th, fit, dim, blurPx) {
  const iw = img.naturalWidth || img.width || tw;
  const ih = img.naturalHeight || img.height || th;
  const scale = fit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (tw - dw) * 0.5;
  const dy = (th - dh) * 0.5;
  ctx.save();
  ctx.clearRect(0, 0, tw, th);
  ctx.fillStyle = "#121519";
  ctx.fillRect(0, 0, tw, th);
  if (blurPx > 0 && "filter" in ctx) {
    const pad = blurPx * 1.5;
    ctx.filter = `blur(${blurPx}px)`;
    ctx.drawImage(img, dx - pad, dy - pad, dw + pad * 2, dh + pad * 2);
    ctx.filter = "none";
  } else {
    ctx.drawImage(img, dx, dy, dw, dh);
  }
  if (dim > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${(clamp(dim, 0, 65) / 100).toFixed(3)})`;
    ctx.fillRect(0, 0, tw, th);
  }
  ctx.restore();
}
var CodropsRainEffect = class {
  doc;
  enabled;
  reducedMotion;
  canvas = null;
  gl = null;
  program = null;
  quadBuffer = null;
  waterTex = null;
  shineTex = null;
  fgTex = null;
  bgTex = null;
  uniforms = {};
  waterCanvas = null;
  waterCtx = null;
  dropletsCanvas = null;
  dropletsCtx = null;
  dropsGfx = [];
  clearDropletsGfx = null;
  spriteAlphaImg = null;
  spriteColorImg = null;
  spriteShineImg = null;
  spriteLoadSeq = 0;
  sim = null;
  rafId = null;
  lastFrameTs = 0;
  contextLost = false;
  // Smooth Quint-like mouse parallax (matches Codrops TweenLite parallax)
  targetParallaxX = 0;
  targetParallaxY = 0;
  parallaxX = 0;
  parallaxY = 0;
  // Custom background image state
  bgSrc = null;
  bgFit = "cover";
  bgDim = 0;
  hasImageTexture = false;
  bgTextureRatio = 16 / 9;
  bgLoadSeq = 0;
  loadedImg = null;
  boundResize = null;
  boundPointerMove = null;
  boundContextLost = null;
  boundContextRestored = null;
  constructor(doc, enabled, reducedMotion) {
    this.doc = doc;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
  }
  start() {
    if (!this.enabled) return false;
    if (this.canvas?.isConnected && this.gl && !this.contextLost) {
      this.ensureLoop();
      return true;
    }
    this.disposeGlAndCanvas();
    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-codrops-rain";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1;display:block;";
    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    });
    if (!gl) return false;
    const program = createProgram(gl, CODROPS_VERTEX_SHADER, CODROPS_FRAGMENT_SHADER);
    if (!program) return false;
    this.canvas = canvas;
    this.gl = gl;
    this.program = program;
    this.contextLost = false;
    const bgRoot = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (bgRoot && bgRoot.parentNode) {
      bgRoot.parentNode.insertBefore(canvas, bgRoot.nextSibling);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }
    this.initCanvasesAndSim();
    this.initGlResources(gl, program);
    this.resizeCanvas();
    this.uploadBackgroundTextures();
    this.attachEvents();
    this.ensureSpritesLoaded();
    return true;
  }
  update(enabled, reducedMotion) {
    const prevEnabled = this.enabled;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
    if (!this.enabled) {
      this.dispose();
      return;
    }
    if (!prevEnabled || !this.canvas?.isConnected || !this.gl) {
      this.start();
      return;
    }
    if (this.reducedMotion) {
      this.stopLoop();
      this.parallaxX = 0;
      this.parallaxY = 0;
      this.renderSingleFrame(0);
    } else {
      this.ensureLoop();
    }
  }
  setBackgroundImage(src, fit, dim) {
    const srcChanged = this.bgSrc !== src;
    const styleChanged = this.bgFit !== fit || this.bgDim !== dim;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = clamp(Math.round(dim), 0, 65);
    if (!src) {
      this.bgLoadSeq++;
      this.loadedImg = null;
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
      this.renderSingleFrame(0);
      return;
    }
    if (!srcChanged && this.loadedImg && styleChanged) {
      this.uploadBackgroundTextures();
      this.renderSingleFrame(0);
      return;
    }
    if (srcChanged && typeof Image !== "undefined") {
      const seq = ++this.bgLoadSeq;
      const img = new Image();
      if (!src.startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => {
        if (seq !== this.bgLoadSeq) return;
        this.loadedImg = img;
        this.uploadBackgroundTextures();
        this.renderSingleFrame(0);
      };
      img.onerror = () => {
        if (seq !== this.bgLoadSeq) return;
        this.loadedImg = null;
        this.hasImageTexture = false;
        this.uploadFallbackTextures();
        this.renderSingleFrame(0);
      };
      img.src = src;
    }
  }
  resume() {
    if (!this.enabled) return;
    if (!this.canvas?.isConnected || !this.gl || this.contextLost) {
      this.start();
      return;
    }
    this.lastFrameTs = 0;
    if (!this.reducedMotion) {
      this.ensureLoop();
    } else {
      this.renderSingleFrame(0);
    }
  }
  ensureSpritesLoaded() {
    if (this.spriteAlphaImg && this.spriteColorImg && this.spriteShineImg) {
      this.buildDropsGfxFromSprites();
      this.uploadShineTexture();
      this.renderSingleFrame(0);
      this.ensureLoop();
      return;
    }
    const seq = ++this.spriteLoadSeq;
    void Promise.all([
      loadImageElement(DROP_ALPHA_DATA_URL),
      loadImageElement(DROP_COLOR_DATA_URL),
      loadImageElement(DROP_SHINE_DATA_URL)
    ]).then(([alphaImg, colorImg, shineImg]) => {
      if (seq !== this.spriteLoadSeq || !this.enabled || !this.gl || !this.canvas?.isConnected) {
        return;
      }
      this.spriteAlphaImg = alphaImg;
      this.spriteColorImg = colorImg;
      this.spriteShineImg = shineImg;
      if (alphaImg && colorImg) {
        this.buildDropsGfxFromSprites();
      }
      this.uploadShineTexture();
      this.renderSingleFrame(0);
      this.ensureLoop();
    });
  }
  /**
   * Exact 1:1 port of Codrops `Raindrops.prototype.renderDropsGfx`.
   */
  buildDropsGfxFromSprites() {
    if (!this.spriteAlphaImg || !this.spriteColorImg) return;
    const dropBuffer = this.doc.createElement("canvas");
    dropBuffer.width = DROP_SIZE;
    dropBuffer.height = DROP_SIZE;
    const dropBufferCtx = dropBuffer.getContext("2d");
    if (!dropBufferCtx) return;
    const gfx = [];
    for (let i = 0; i < 255; i++) {
      const drop = this.doc.createElement("canvas");
      drop.width = DROP_SIZE;
      drop.height = DROP_SIZE;
      const dropCtx = drop.getContext("2d");
      if (!dropCtx) continue;
      dropBufferCtx.clearRect(0, 0, DROP_SIZE, DROP_SIZE);
      dropBufferCtx.globalCompositeOperation = "source-over";
      dropBufferCtx.drawImage(this.spriteColorImg, 0, 0, DROP_SIZE, DROP_SIZE);
      dropBufferCtx.globalCompositeOperation = "screen";
      dropBufferCtx.fillStyle = `rgba(0,0,${i},1)`;
      dropBufferCtx.fillRect(0, 0, DROP_SIZE, DROP_SIZE);
      dropCtx.globalCompositeOperation = "source-over";
      dropCtx.drawImage(this.spriteAlphaImg, 0, 0, DROP_SIZE, DROP_SIZE);
      dropCtx.globalCompositeOperation = "source-in";
      dropCtx.drawImage(dropBuffer, 0, 0, DROP_SIZE, DROP_SIZE);
      gfx.push(drop);
    }
    this.dropsGfx = gfx;
  }
  uploadShineTexture() {
    const gl = this.gl;
    if (!gl || gl.isContextLost() || !this.shineTex || !this.spriteShineImg) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shineTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.spriteShineImg);
  }
  initCanvasesAndSim() {
    const clearCanvas = this.doc.createElement("canvas");
    clearCanvas.width = 128;
    clearCanvas.height = 128;
    const clearCtx = clearCanvas.getContext("2d");
    if (clearCtx) {
      clearCtx.fillStyle = "#000";
      clearCtx.beginPath();
      clearCtx.arc(64, 64, 64, 0, Math.PI * 2);
      clearCtx.fill();
    }
    this.clearDropletsGfx = clearCanvas;
    const waterCanvas = this.doc.createElement("canvas");
    const dropletsCanvas = this.doc.createElement("canvas");
    this.waterCanvas = waterCanvas;
    this.waterCtx = waterCanvas.getContext("2d");
    this.dropletsCanvas = dropletsCanvas;
    this.dropletsCtx = dropletsCanvas.getContext("2d");
    const { glW, glH, dpi } = this.computeDimensions();
    waterCanvas.width = glW;
    waterCanvas.height = glH;
    dropletsCanvas.width = glW;
    dropletsCanvas.height = glH;
    this.sim = new RaindropSimulation(glW, glH, dpi);
  }
  computeDimensions() {
    const win = typeof window !== "undefined" ? window : null;
    const cssW = Math.max(320, Math.round(win?.innerWidth || 1280));
    const cssH = Math.max(240, Math.round(win?.innerHeight || 720));
    const dpi = clamp(win?.devicePixelRatio || 1, 1, 2);
    const glW = Math.round(cssW * dpi);
    const glH = Math.round(cssH * dpi);
    return { cssW, cssH, glW, glH, dpi };
  }
  initGlResources(gl, program) {
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    this.quadBuffer = quad;
    const posLoc = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    const names = [
      "u_waterMap",
      "u_textureShine",
      "u_textureFg",
      "u_textureBg",
      "u_resolution",
      "u_parallax",
      "u_parallaxFg",
      "u_parallaxBg",
      "u_textureRatio",
      "u_hasImage",
      "u_renderShine",
      "u_renderShadow",
      "u_minRefraction",
      "u_refractionDelta",
      "u_brightness",
      "u_alphaMultiply",
      "u_alphaSubtract"
    ];
    this.uniforms = {};
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    const createTex = (unit) => {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 0])
      );
      return tex;
    };
    this.waterTex = createTex(0);
    this.shineTex = createTex(1);
    this.fgTex = createTex(2);
    this.bgTex = createTex(3);
    gl.useProgram(program);
    gl.uniform1i(this.uniforms.u_waterMap, 0);
    gl.uniform1i(this.uniforms.u_textureShine, 1);
    gl.uniform1i(this.uniforms.u_textureFg, 2);
    gl.uniform1i(this.uniforms.u_textureBg, 3);
    gl.uniform1f(this.uniforms.u_parallaxBg, 5);
    gl.uniform1f(this.uniforms.u_parallaxFg, 20);
    gl.uniform1f(this.uniforms.u_renderShine, 0);
    gl.uniform1f(this.uniforms.u_renderShadow, 0);
    gl.uniform1f(this.uniforms.u_minRefraction, 256);
    gl.uniform1f(this.uniforms.u_refractionDelta, 256);
    gl.uniform1f(this.uniforms.u_brightness, 1.04);
    gl.uniform1f(this.uniforms.u_alphaMultiply, 6);
    gl.uniform1f(this.uniforms.u_alphaSubtract, 3);
  }
  uploadFallbackTextures() {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    const blank = new Uint8Array([0, 0, 0, 0]);
    for (const [unit, tex] of [
      [2, this.fgTex],
      [3, this.bgTex]
    ]) {
      if (!tex) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
    }
  }
  uploadBackgroundTextures() {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    if (!this.loadedImg) {
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
      return;
    }
    const { cssW, cssH } = this.computeDimensions();
    const aspect = cssW / Math.max(1, cssH);
    this.bgTextureRatio = aspect;
    const fgW = Math.min(1280, Math.max(640, Math.round(cssW)));
    const fgH = Math.max(360, Math.round(fgW / aspect));
    const fgCanvas = this.doc.createElement("canvas");
    fgCanvas.width = fgW;
    fgCanvas.height = fgH;
    const fgCtx = fgCanvas.getContext("2d");
    const bgW = 512;
    const bgH = Math.max(256, Math.round(bgW / aspect));
    const bgCanvas = this.doc.createElement("canvas");
    bgCanvas.width = bgW;
    bgCanvas.height = bgH;
    const bgCtx = bgCanvas.getContext("2d");
    if (!fgCtx || !bgCtx) {
      this.hasImageTexture = false;
      return;
    }
    try {
      drawFittedImage(fgCtx, this.loadedImg, fgW, fgH, this.bgFit, this.bgDim, 0);
      drawFittedImage(bgCtx, this.loadedImg, bgW, bgH, this.bgFit, this.bgDim, 8);
      if (this.fgTex) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fgCanvas);
      }
      if (this.bgTex) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bgCanvas);
      }
      this.hasImageTexture = true;
    } catch {
      this.hasImageTexture = false;
      this.uploadFallbackTextures();
    }
  }
  resizeCanvas() {
    if (!this.canvas || !this.gl || !this.waterCanvas || !this.dropletsCanvas || !this.sim) {
      return;
    }
    const { glW, glH, dpi } = this.computeDimensions();
    if (this.canvas.width !== glW || this.canvas.height !== glH) {
      this.canvas.width = glW;
      this.canvas.height = glH;
      this.gl.viewport(0, 0, glW, glH);
    }
    if (this.waterCanvas.width !== glW || this.waterCanvas.height !== glH) {
      this.waterCanvas.width = glW;
      this.waterCanvas.height = glH;
      this.dropletsCanvas.width = glW;
      this.dropletsCanvas.height = glH;
      this.sim.resize(glW, glH, dpi);
      if (this.loadedImg) {
        this.uploadBackgroundTextures();
      }
    }
  }
  /**
   * Exact 1:1 port of Codrops `Raindrops.prototype.drawDrop`.
   */
  drawDropTo(ctx, drop) {
    if (!this.sim || this.dropsGfx.length === 0) return;
    const x = drop.x;
    const y = drop.y;
    const r = drop.r;
    const spreadX = drop.spreadX;
    const spreadY = drop.spreadY;
    const scaleX = 1;
    const scaleY = 1.5;
    let d = Math.max(0, Math.min(1, (r - this.sim.options.minR) / this.sim.deltaR * 0.9));
    d *= 1 / ((spreadX + spreadY) * 0.5 + 1);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    const idx = Math.floor(d * (this.dropsGfx.length - 1));
    ctx.drawImage(
      this.dropsGfx[idx],
      (x - r * scaleX * (spreadX + 1)) * this.sim.scale,
      (y - r * scaleY * (spreadY + 1)) * this.sim.scale,
      r * 2 * scaleX * (spreadX + 1) * this.sim.scale,
      r * 2 * scaleY * (spreadY + 1) * this.sim.scale
    );
  }
  clearDropletsAt(x, y, r) {
    if (!this.dropletsCtx || !this.clearDropletsGfx || !this.sim) return;
    const scale = this.sim.scale;
    this.dropletsCtx.globalCompositeOperation = "destination-out";
    this.dropletsCtx.drawImage(
      this.clearDropletsGfx,
      (x - r) * scale,
      (y - r) * scale,
      r * 2 * scale,
      r * 2 * scale * 1.5
    );
  }
  renderSingleFrame(rawTimeScale) {
    const gl = this.gl;
    if (!gl || !this.program || !this.canvas || !this.waterCanvas || !this.waterCtx || !this.dropletsCanvas || !this.sim || this.contextLost || gl.isContextLost()) {
      return;
    }
    const wCtx = this.waterCtx;
    wCtx.clearRect(0, 0, this.waterCanvas.width, this.waterCanvas.height);
    wCtx.globalCompositeOperation = "source-over";
    wCtx.drawImage(this.dropletsCanvas, 0, 0, this.waterCanvas.width, this.waterCanvas.height);
    if (rawTimeScale > 0) {
      this.sim.step(rawTimeScale, {
        onSpawnDroplet: (x, y, r) => {
          if (!this.dropletsCtx) return;
          this.drawDropTo(this.dropletsCtx, {
            x,
            y,
            r,
            spreadX: 0,
            spreadY: 0,
            momentum: 0,
            momentumX: 0,
            lastSpawn: 0,
            nextSpawn: 0,
            parent: null,
            isNew: false,
            killed: false,
            shrink: 0
          });
        },
        onClearDroplets: (x, y, r) => this.clearDropletsAt(x, y, r),
        onDrawDrop: (drop) => this.drawDropTo(wCtx, drop)
      });
    } else {
      for (const drop of this.sim.drops) {
        if (!drop.killed) this.drawDropTo(wCtx, drop);
      }
    }
    if (this.reducedMotion) {
      this.parallaxX = 0;
      this.parallaxY = 0;
    } else {
      const lerp = clamp(0.08 * Math.max(0.5, rawTimeScale), 0.04, 0.2);
      this.parallaxX += (this.targetParallaxX - this.parallaxX) * lerp;
      this.parallaxY += (this.targetParallaxY - this.parallaxY) * lerp;
    }
    gl.useProgram(this.program);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.waterTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.waterTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.waterCanvas);
    }
    gl.uniform2f(this.uniforms.u_resolution, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.u_parallax, this.parallaxX, this.parallaxY);
    gl.uniform1f(
      this.uniforms.u_textureRatio,
      this.hasImageTexture ? this.bgTextureRatio : this.canvas.width / Math.max(1, this.canvas.height)
    );
    gl.uniform1f(this.uniforms.u_hasImage, this.hasImageTexture ? 1 : 0);
    gl.uniform1f(this.uniforms.u_alphaMultiply, this.hasImageTexture ? 6 : 7);
    gl.uniform1f(this.uniforms.u_alphaSubtract, 3);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  ensureLoop() {
    if (this.rafId !== null || this.reducedMotion || !this.enabled) return;
    if (typeof requestAnimationFrame !== "function") return;
    this.lastFrameTs = 0;
    const tick = (ts) => {
      this.rafId = null;
      if (!this.enabled || this.reducedMotion || this.contextLost) return;
      if (this.doc.visibilityState === "hidden") {
        this.lastFrameTs = 0;
        return;
      }
      const deltaMs = this.lastFrameTs > 0 ? ts - this.lastFrameTs : 16.67;
      this.lastFrameTs = ts;
      const timeScale = clamp(deltaMs / 16.6667, 0.1, 1.1);
      this.renderSingleFrame(timeScale);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
  stopLoop() {
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }
  attachEvents() {
    if (typeof window !== "undefined") {
      this.boundResize = () => this.resizeCanvas();
      window.addEventListener("resize", this.boundResize, { passive: true });
    }
    this.boundPointerMove = (e) => {
      if (this.reducedMotion || typeof window === "undefined") return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.targetParallaxX = clamp(e.clientX / w * 2 - 1, -1, 1);
      this.targetParallaxY = clamp(e.clientY / h * 2 - 1, -1, 1);
    };
    this.doc.addEventListener("pointermove", this.boundPointerMove, { passive: true });
    if (this.canvas) {
      this.boundContextLost = (e) => {
        e.preventDefault();
        this.contextLost = true;
        this.stopLoop();
      };
      this.boundContextRestored = () => {
        this.contextLost = false;
        if (this.enabled) this.start();
      };
      this.canvas.addEventListener("webglcontextlost", this.boundContextLost);
      this.canvas.addEventListener("webglcontextrestored", this.boundContextRestored);
    }
  }
  detachEvents() {
    if (typeof window !== "undefined" && this.boundResize) {
      window.removeEventListener("resize", this.boundResize);
      this.boundResize = null;
    }
    if (this.boundPointerMove) {
      this.doc.removeEventListener("pointermove", this.boundPointerMove);
      this.boundPointerMove = null;
    }
    if (this.canvas) {
      if (this.boundContextLost) {
        this.canvas.removeEventListener("webglcontextlost", this.boundContextLost);
      }
      if (this.boundContextRestored) {
        this.canvas.removeEventListener("webglcontextrestored", this.boundContextRestored);
      }
    }
    this.boundContextLost = null;
    this.boundContextRestored = null;
  }
  disposeGlAndCanvas() {
    this.spriteLoadSeq++;
    this.stopLoop();
    this.detachEvents();
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.waterTex) gl.deleteTexture(this.waterTex);
      if (this.shineTex) gl.deleteTexture(this.shineTex);
      if (this.fgTex) gl.deleteTexture(this.fgTex);
      if (this.bgTex) gl.deleteTexture(this.bgTex);
      if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.waterTex = null;
    this.shineTex = null;
    this.fgTex = null;
    this.bgTex = null;
    this.quadBuffer = null;
    this.program = null;
    this.gl = null;
    this.uniforms = {};
    this.canvas?.remove();
    this.canvas = null;
    this.waterCanvas = null;
    this.waterCtx = null;
    this.dropletsCanvas = null;
    this.dropletsCtx = null;
    this.dropsGfx = [];
    this.clearDropletsGfx = null;
    this.sim?.clear();
    this.sim = null;
  }
  dispose() {
    this.bgLoadSeq++;
    this.hasImageTexture = false;
    this.disposeGlAndCanvas();
  }
};

// src/filter-registry.ts
var SVG_NS = "http://www.w3.org/2000/svg";
var XLINK_NS = "http://www.w3.org/1999/xlink";
var STRENGTH_SCALE = {
  subtle: 0.7,
  balanced: 1.12,
  pronounced: 1.55
};
function createSvgEl(doc, tag, attrs) {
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
var GlassFilterRegistry = class {
  doc;
  svg = null;
  defs = null;
  filters = /* @__PURE__ */ new Map();
  counter = 0;
  epoch = 0;
  constructor(doc) {
    this.doc = doc;
  }
  ensureRoot() {
    if (this.defs && this.svg?.isConnected) return this.defs;
    this.epoch += 1;
    this.filters.clear();
    const svg = createSvgEl(this.doc, "svg", {
      id: "edgeever-liquid-glass-svg-defs",
      "aria-hidden": "true",
      focusable: "false",
      width: 0,
      height: 0
    });
    svg.style.cssText = "position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;z-index:-1;";
    const defs = createSvgEl(this.doc, "defs", {});
    svg.appendChild(defs);
    (this.doc.body ?? this.doc.documentElement).appendChild(svg);
    this.svg = svg;
    this.defs = defs;
    return defs;
  }
  cacheKey(spec) {
    const qw = Math.max(24, Math.round(spec.width / 8) * 8);
    const qh = Math.max(24, Math.round(spec.height / 8) * 8);
    const qr = Math.round(spec.radius / 2) * 2;
    const qb = Math.round(spec.bezel / 2) * 2;
    return `${qw}x${qh}|r${qr}|b${qb}|${spec.variant}|${spec.strength}|dpr${spec.dpr}`;
  }
  acquire(spec) {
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
    const variantFactor = spec.variant === "tinted" ? 0.62 : 1;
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
      "color-interpolation-filters": "sRGB"
    });
    filter.appendChild(
      createSvgEl(this.doc, "feFlood", {
        x: 0,
        y: 0,
        width: qw,
        height: qh,
        "flood-color": "rgb(128, 128, 128)",
        "flood-opacity": "1",
        result: "neutral-map"
      })
    );
    const mergeNodes = [createSvgEl(this.doc, "feMergeNode", { in: "neutral-map" })];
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
          result: res
        })
      );
      mergeNodes.push(createSvgEl(this.doc, "feMergeNode", { in: res }));
    }
    const merge = createSvgEl(this.doc, "feMerge", { result: "disp-map" });
    for (const node of mergeNodes) merge.appendChild(node);
    filter.appendChild(merge);
    const blurStd = spec.variant === "tinted" ? 5 : 0.75;
    filter.appendChild(
      createSvgEl(this.doc, "feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: blurStd,
        result: "soft-bg"
      })
    );
    filter.appendChild(
      createSvgEl(this.doc, "feDisplacementMap", {
        in: "soft-bg",
        in2: "disp-map",
        scale,
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: "refracted"
      })
    );
    filter.appendChild(
      createSvgEl(this.doc, "feColorMatrix", {
        in: "refracted",
        type: "saturate",
        values: "1.06"
      })
    );
    const defs = this.ensureRoot();
    defs.appendChild(filter);
    this.filters.set(key, { id: filterId, el: filter, refCount: 1 });
    return { filterId, key, epoch: this.epoch };
  }
  release(key, epoch) {
    if (epoch !== void 0 && epoch !== this.epoch) return;
    const entry = this.filters.get(key);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.el.remove();
      this.filters.delete(key);
    }
  }
  getActiveCount() {
    return this.filters.size;
  }
  dispose() {
    this.filters.clear();
    this.svg?.remove();
    this.svg = null;
    this.defs = null;
  }
};

// src/physics.ts
var INTERACTIVE_ATTR = "data-ee-lg-tactile";
function attachTactilePhysics(root, isReducedMotion, isFinePointer) {
  let activeEl = null;
  let startX = 0;
  let startY = 0;
  const findGlassTarget = (node) => {
    if (!(node instanceof Element)) return null;
    return node.closest(`[${INTERACTIVE_ATTR}="true"]`);
  };
  const resetActive = () => {
    if (!activeEl) return;
    const target = activeEl;
    activeEl = null;
    target.removeAttribute("data-ee-lg-pressed");
    target.style.removeProperty("--ee-lg-drag-sx");
    target.style.removeProperty("--ee-lg-drag-sy");
    target.style.removeProperty("--ee-lg-drag-tx");
  };
  const onPointerMove = (e) => {
    if (activeEl && !isReducedMotion()) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const stretchX = 1 + clamp(Math.abs(dx) / 240, 0, 0.045);
      const squashY = 1 - clamp(Math.abs(dx) / 480, 0, 0.025);
      const shiftX = clamp(dx * 0.08, -4, 4);
      activeEl.style.setProperty("--ee-lg-drag-sx", (0.96 * stretchX).toFixed(4));
      activeEl.style.setProperty("--ee-lg-drag-sy", (0.96 * squashY).toFixed(4));
      activeEl.style.setProperty("--ee-lg-drag-tx", `${shiftX.toFixed(2)}px`);
      if (Math.abs(dy) > 36) resetActive();
      return;
    }
    if (!isFinePointer() || isReducedMotion()) return;
    const hovered = findGlassTarget(e.target);
    if (!hovered) return;
    const rect = hovered.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const relY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    const angle = Math.atan2(relY - 0.5, relX - 0.5) * (180 / Math.PI) + 90;
    hovered.style.setProperty("--ee-lg-glint-x", `${(relX * 100).toFixed(1)}%`);
    hovered.style.setProperty("--ee-lg-glint-y", `${(relY * 100).toFixed(1)}%`);
    hovered.style.setProperty("--ee-lg-glint-angle", `${angle.toFixed(1)}deg`);
  };
  const onPointerDown = (e) => {
    if (e.button !== 0 || isReducedMotion()) return;
    const target = findGlassTarget(e.target);
    if (!target || target.matches(":disabled, [aria-disabled='true']")) return;
    activeEl = target;
    startX = e.clientX;
    startY = e.clientY;
    target.setAttribute("data-ee-lg-pressed", "true");
  };
  const onPointerEnd = () => resetActive();
  root.addEventListener("pointermove", onPointerMove, { passive: true });
  root.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerup", onPointerEnd, { passive: true });
  window.addEventListener("pointercancel", onPointerEnd, { passive: true });
  window.addEventListener("blur", onPointerEnd, { passive: true });
  return {
    dispose() {
      resetActive();
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("blur", onPointerEnd);
    }
  };
}

// src/enhancer.ts
function computeGlassOpacityVars(opacityPercent, dark, oledDark = false) {
  const pct = clamp(Math.round(opacityPercent), 0, 85);
  const darkBase = oledDark ? "0, 0, 0" : "12, 16, 20";
  const darkList = oledDark ? "0, 0, 0" : "14, 18, 22";
  if (pct === 0) {
    return {
      sidebarBg: dark ? `rgba(${darkBase}, 0.000)` : "rgba(255, 255, 255, 0.000)",
      listBg: dark ? `rgba(${darkList}, 0.000)` : "rgba(255, 255, 255, 0.000)",
      editorBg: dark ? `rgba(${darkBase}, 0.000)` : "rgba(252, 253, 254, 0.000)",
      cardActiveBg: dark ? "rgba(255, 255, 255, 0.060)" : "rgba(255, 255, 255, 0.140)",
      blurPx: "0px"
    };
  }
  const p = pct / 100;
  const blur = Math.round(p * 21.2 * 10) / 10;
  const editorBoost = Math.min(p * 1.4, 0.22);
  if (dark) {
    const sidebarA2 = clamp(p * 1.04, 0.01, 0.86);
    const listA2 = clamp(p * 1.18, 0.01, 0.88);
    const editorA2 = clamp(p + editorBoost, 0.02, 0.9);
    const cardA2 = clamp(0.06 + p * 0.34, 0.06, 0.36);
    return {
      sidebarBg: `rgba(${darkBase}, ${sidebarA2.toFixed(3)})`,
      listBg: `rgba(${darkList}, ${listA2.toFixed(3)})`,
      editorBg: `rgba(${darkBase}, ${editorA2.toFixed(3)})`,
      cardActiveBg: `rgba(255, 255, 255, ${cardA2.toFixed(3)})`,
      blurPx: `${blur}px`
    };
  }
  const sidebarA = clamp(p * 0.8, 0.01, 0.82);
  const listA = clamp(p, 0.01, 0.85);
  const editorA = clamp(p + editorBoost, 0.02, 0.92);
  const cardA = clamp(0.14 + p * 0.88, 0.14, 0.88);
  return {
    sidebarBg: `rgba(255, 255, 255, ${sidebarA.toFixed(3)})`,
    listBg: `rgba(255, 255, 255, ${listA.toFixed(3)})`,
    editorBg: `rgba(252, 253, 254, ${editorA.toFixed(3)})`,
    cardActiveBg: `rgba(255, 255, 255, ${cardA.toFixed(3)})`,
    blurPx: `${blur}px`
  };
}
var ROLE_ATTR = "data-ee-lg-role";
var TACTILE_ATTR = "data-ee-lg-tactile";
var POS_REL_ATTR = "data-ee-lg-pos-rel";
var SELECTOR_RULES = [
  { selector: ".edgeever-create-memo-split", role: "clear-bar", tactile: true },
  {
    selector: '#edgeever-notebook-sidebar nav[aria-label="\u8F85\u52A9\u5165\u53E3"], #edgeever-notebook-sidebar nav[aria-label*="Utility"], #edgeever-notebook-sidebar nav[aria-label*="Quick"]',
    role: "clear-bar",
    tactile: false
  },
  {
    selector: '#edgeever-notebook-sidebar nav[aria-label="\u8F85\u52A9\u5165\u53E3"] > button, #edgeever-notebook-sidebar nav[aria-label="\u8F85\u52A9\u5165\u53E3"] > a, #edgeever-notebook-sidebar nav[aria-label*="Utility"] > button',
    role: "clear-button",
    tactile: true
  },
  {
    selector: '.edgeever-workspace-editor button[class*="rounded-full"][class*="shadow"], .edgeever-workspace-shell button[class*="fixed"][class*="rounded-full"]',
    role: "clear-button",
    tactile: true
  },
  {
    selector: '.edgeever-workspace-editor div[class*="absolute"][class*="bottom-"][class*="rounded"], .edgeever-workspace-editor div[class*="fixed"][class*="bottom-"][class*="rounded"]',
    role: "clear-bar",
    tactile: false
  },
  { selector: '[data-ee-lg-surface="clear-bar"]', role: "clear-bar", tactile: true },
  { selector: '[data-ee-lg-surface="clear-button"]', role: "clear-button", tactile: true },
  { selector: '[data-ee-lg-surface="search"]', role: "search", tactile: false },
  { selector: '[data-ee-lg-surface="tinted-menu"]', role: "tinted-menu", tactile: false },
  {
    selector: '[data-radix-popper-content-wrapper] > [role="menu"], [data-radix-popper-content-wrapper] > [role="listbox"], [data-radix-popper-content-wrapper] > [data-state="open"]:not([role="tooltip"])',
    role: "tinted-menu",
    tactile: false
  },
  {
    selector: '[role="dialog"][data-state="open"]:not([data-ee-lg-solid="true"])',
    role: "tinted-dialog",
    tactile: false
  }
];
function bezelForRole(role, height) {
  switch (role) {
    case "clear-button":
      return Math.min(20, Math.max(10, height * 0.36));
    case "clear-bar":
      return Math.min(22, Math.max(11, height * 0.34));
    case "search":
      return Math.min(18, Math.max(10, height * 0.3));
    case "tinted-menu":
      return 18;
    case "tinted-dialog":
      return 20;
  }
}
function radiusForRole(role, el, width, height) {
  const halfMin = Math.min(width, height) / 2;
  if (role === "clear-bar" || role === "clear-button" || role === "search") {
    return halfMin;
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const parsed = Number.parseFloat(window.getComputedStyle(el).borderRadius || "");
    if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, halfMin);
  }
  return role === "tinted-dialog" ? 24 : 22;
}
var EdgeEverGlassEnhancer = class {
  doc;
  registry;
  managed = /* @__PURE__ */ new Map();
  onOverlayOpened;
  settings;
  env;
  mutationObserver = null;
  resizeObserver = null;
  tactile = null;
  scanScheduled = false;
  constructor(doc, settings, env, onOverlayOpened) {
    this.doc = doc;
    this.settings = settings;
    this.env = env;
    this.onOverlayOpened = onOverlayOpened;
    this.registry = new GlassFilterRegistry(doc);
  }
  start() {
    this.applyRootAttributes();
    this.tactile = attachTactilePhysics(
      this.doc.documentElement,
      () => this.env.reducedMotion,
      () => this.env.finePointer
    );
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target;
          if (this.managed.has(el)) this.refreshElementFilter(el);
        }
      });
    }
    if (typeof MutationObserver !== "undefined") {
      this.mutationObserver = new MutationObserver((records) => {
        const relevant = records.some((rec) => {
          const target = rec.target;
          if (!(target instanceof Element)) return true;
          const id = target.id || "";
          if (id.startsWith("edgeever-liquid-glass-") || id.startsWith("ee-lg-desktop-")) {
            return false;
          }
          if (target.closest(
            "#edgeever-liquid-glass-scan, #edgeever-liquid-glass-codrops-rain, #edgeever-liquid-glass-custom-bg"
          )) {
            return false;
          }
          return true;
        });
        if (relevant) this.scheduleScan();
      });
      this.mutationObserver.observe(this.doc.body ?? this.doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-state", "data-ee-lg-surface"]
      });
    }
    this.scan();
  }
  update(settings, env) {
    this.settings = settings;
    this.env = env;
    this.applyRootAttributes();
    this.refreshAllFilters();
    this.scan();
  }
  /** Re-asserts all root transparency attributes, CSS variables, and filters after tab/window switch. */
  reassert() {
    this.applyRootAttributes();
    this.refreshAllFilters();
    this.scan();
  }
  getStats() {
    return {
      managedCount: this.managed.size,
      activeFilters: this.registry.getActiveCount(),
      engine: this.resolveEngine()
    };
  }
  resolveEngine() {
    if (this.env.reducedTransparency || this.env.forcedColors) return "opaque";
    if (this.settings.surfaceMode === "clear" && this.env.supportsBackdropSvg) return "svg";
    return "frost";
  }
  applyRootAttributes() {
    const html = this.doc.documentElement;
    const engine = this.resolveEngine();
    const setAttr = (name, value) => {
      if (html.getAttribute(name) !== value) {
        html.setAttribute(name, value);
      }
    };
    const setVar = (name, value) => {
      if (html.style.getPropertyValue(name) !== value) {
        html.style.setProperty(name, value);
      }
    };
    setAttr("data-ee-lg-active", "true");
    setAttr("data-ee-lg-mode", this.settings.surfaceMode);
    setAttr("data-ee-lg-engine", engine);
    setAttr("data-ee-lg-clarity", this.settings.glassClarity);
    setAttr("data-ee-lg-opacity", String(clamp(Math.round(this.settings.glassOpacity), 0, 85)));
    setAttr("data-ee-lg-strength", this.settings.refractionStrength);
    setAttr("data-ee-lg-appearance", this.settings.appearanceMode);
    setAttr("data-ee-lg-palette", this.settings.materialPalette);
    setAttr("data-ee-lg-oled", this.settings.oledDark ? "true" : "false");
    setAttr("data-ee-lg-width", this.settings.readingWidth);
    setAttr("data-ee-lg-font", this.settings.fontPreset);
    setAttr("data-ee-lg-hide-scrollbar", this.settings.autoHideScrollbar ? "true" : "false");
    setAttr("data-ee-lg-list-style", this.settings.memoListStyle);
    setAttr("data-ee-lg-reduced-motion", this.env.reducedMotion ? "true" : "false");
    setAttr("data-ee-lg-reduced-transparency", this.env.reducedTransparency ? "true" : "false");
    const effectiveDark = this.settings.appearanceMode === "dark" ? true : this.settings.appearanceMode === "light" ? false : html.classList.contains("dark");
    const vars = computeGlassOpacityVars(
      this.settings.glassOpacity,
      effectiveDark,
      effectiveDark && this.settings.oledDark
    );
    setVar("--ee-lg-pane-sidebar-bg", vars.sidebarBg);
    setVar("--ee-lg-pane-list-bg", vars.listBg);
    setVar("--ee-lg-pane-editor-bg", vars.editorBg);
    setVar("--ee-lg-card-active-bg", vars.cardActiveBg);
    setVar("--ee-lg-pane-blur", vars.blurPx);
    setVar("--workspace-canvas", "transparent");
    setVar("--workspace-sidebar", vars.sidebarBg);
    setVar("--workspace-memo-list", vars.listBg);
    setVar("--workspace-editor", vars.editorBg);
  }
  scheduleScan() {
    if (this.scanScheduled) return;
    this.scanScheduled = true;
    const raf = typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame.bind(window) : (cb) => setTimeout(() => cb(0), 16);
    raf(() => {
      this.scanScheduled = false;
      this.scan();
    });
  }
  scan() {
    const found = /* @__PURE__ */ new Map();
    const searchInputs = this.doc.querySelectorAll(
      '.edgeever-workspace-memo-list input[role="searchbox"], .edgeever-workspace-shell input[type="search"]'
    );
    for (const input of searchInputs) {
      const container = input.closest("div, label") ?? input;
      if (!found.has(container)) {
        found.set(container, { role: "search", tactile: false });
      }
    }
    for (const rule of SELECTOR_RULES) {
      const nodes = this.doc.querySelectorAll(rule.selector);
      for (const el of nodes) {
        if (el.closest(".ProseMirror, .x6-graph-svg")) continue;
        if (!found.has(el)) {
          found.set(el, { role: rule.role, tactile: rule.tactile });
        }
      }
    }
    for (const [el] of this.managed) {
      if (!el.isConnected || !found.has(el)) {
        this.unmanage(el);
      }
    }
    for (const [el, spec] of found) {
      const existing = this.managed.get(el);
      if (!existing) {
        el.setAttribute(ROLE_ATTR, spec.role);
        if (spec.tactile) el.setAttribute(TACTILE_ATTR, "true");
        if ((spec.role === "clear-bar" || spec.role === "clear-button") && typeof window !== "undefined" && typeof window.getComputedStyle === "function" && window.getComputedStyle(el).position === "static") {
          el.setAttribute(POS_REL_ATTR, "true");
        }
        this.managed.set(el, { role: spec.role, filterKey: null });
        this.resizeObserver?.observe(el);
        this.refreshElementFilter(el);
        if (spec.role === "tinted-dialog" || spec.role === "tinted-menu") {
          this.onOverlayOpened?.(el);
        }
      } else if (existing.role !== spec.role) {
        existing.role = spec.role;
        el.setAttribute(ROLE_ATTR, spec.role);
        this.refreshElementFilter(el);
      }
    }
  }
  refreshAllFilters() {
    for (const [el] of this.managed) {
      this.refreshElementFilter(el);
    }
  }
  refreshElementFilter(el) {
    const state = this.managed.get(el);
    if (!state) return;
    const engine = this.resolveEngine();
    const forceMode = el.getAttribute("data-ee-lg-override-mode");
    const useSvg = engine === "svg" && forceMode !== "frosted" && (forceMode === "clear" || this.settings.surfaceMode === "clear");
    if (!useSvg) {
      if (state.filterKey) {
        this.registry.release(state.filterKey, state.filterEpoch);
        state.filterKey = null;
        state.filterEpoch = void 0;
      }
      el.style.removeProperty("--ee-lg-filter");
      return;
    }
    const rect = el.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : el.offsetWidth || 120;
    const height = rect.height > 0 ? rect.height : el.offsetHeight || 44;
    if (width < 16 || height < 16) return;
    const variant = state.role === "clear-bar" || state.role === "clear-button" ? "clear" : "tinted";
    const radius = radiusForRole(state.role, el, width, height);
    const bezel = bezelForRole(state.role, height);
    const { filterId, key, epoch } = this.registry.acquire({
      width,
      height,
      radius,
      bezel,
      variant,
      strength: this.settings.refractionStrength,
      dpr: this.env.dpr
    });
    if (state.filterKey && (state.filterKey !== key || state.filterEpoch !== epoch)) {
      this.registry.release(state.filterKey, state.filterEpoch);
    }
    state.filterKey = key;
    state.filterEpoch = epoch;
    el.style.setProperty("--ee-lg-filter", `url(#${filterId})`);
  }
  unmanage(el) {
    const state = this.managed.get(el);
    if (!state) return;
    if (state.filterKey) this.registry.release(state.filterKey, state.filterEpoch);
    this.resizeObserver?.unobserve(el);
    el.removeAttribute(ROLE_ATTR);
    el.removeAttribute(TACTILE_ATTR);
    el.removeAttribute(POS_REL_ATTR);
    el.removeAttribute("data-ee-lg-pressed");
    el.style.removeProperty("--ee-lg-filter");
    el.style.removeProperty("--ee-lg-glint-x");
    el.style.removeProperty("--ee-lg-glint-y");
    el.style.removeProperty("--ee-lg-glint-angle");
    el.style.removeProperty("--ee-lg-drag-sx");
    el.style.removeProperty("--ee-lg-drag-sy");
    el.style.removeProperty("--ee-lg-drag-tx");
    this.managed.delete(el);
  }
  dispose() {
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.tactile?.dispose();
    this.tactile = null;
    for (const el of Array.from(this.managed.keys())) {
      this.unmanage(el);
    }
    this.registry.dispose();
    const html = this.doc.documentElement;
    for (const attr of [
      "data-ee-lg-active",
      "data-ee-lg-mode",
      "data-ee-lg-engine",
      "data-ee-lg-clarity",
      "data-ee-lg-opacity",
      "data-ee-lg-strength",
      "data-ee-lg-reduced-motion",
      "data-ee-lg-reduced-transparency"
    ]) {
      html.removeAttribute(attr);
    }
    for (const prop of [
      "--ee-lg-pane-sidebar-bg",
      "--ee-lg-pane-list-bg",
      "--ee-lg-pane-editor-bg",
      "--ee-lg-card-active-bg",
      "--ee-lg-pane-blur",
      "--workspace-canvas",
      "--workspace-sidebar",
      "--workspace-memo-list",
      "--workspace-editor"
    ]) {
      html.style.removeProperty(prop);
    }
  }
};

// src/env.ts
var isBrowser = () => typeof window !== "undefined" && typeof document !== "undefined";
function cssSupports(property, value) {
  return isBrowser() && typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports(property, value);
}
function detectBackdropSvgSupport(navOverride) {
  if (!isBrowser()) return false;
  const nav = navOverride ?? navigator;
  const brands = nav.userAgentData?.brands;
  let isChromium;
  if (brands && brands.length > 0) {
    isChromium = brands.some(
      (entry) => /Chromium|Google Chrome|Microsoft Edge|Opera|Brave/i.test(entry.brand)
    );
  } else {
    const ua = nav.userAgent ?? "";
    const isIos = /iPhone|iPad|iPod/.test(ua) || /Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
    isChromium = !isIos && /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
  }
  return isChromium && cssSupports("backdrop-filter", "url(#lg-probe)");
}
function detectBackdropFilterSupport() {
  return cssSupports("backdrop-filter", "blur(1px)") || cssSupports("-webkit-backdrop-filter", "blur(1px)");
}
function matchMediaSafe(query) {
  return isBrowser() && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}
function readEnvironmentState() {
  const rawDpr = isBrowser() ? window.devicePixelRatio || 1 : 1;
  return {
    supportsBackdropSvg: detectBackdropSvgSupport(),
    supportsBackdropFilter: detectBackdropFilterSupport(),
    reducedMotion: matchMediaSafe("(prefers-reduced-motion: reduce)"),
    reducedTransparency: matchMediaSafe("(prefers-reduced-transparency: reduce)"),
    forcedColors: matchMediaSafe("(forced-colors: active)"),
    finePointer: matchMediaSafe("(hover: hover) and (pointer: fine)"),
    dpr: Math.max(1, Math.min(2, Math.round(rawDpr * 2) / 2))
  };
}
function watchEnvironment(onChange) {
  if (!isBrowser() || typeof window.matchMedia !== "function") {
    return () => {
    };
  }
  const queries = [
    "(prefers-reduced-motion: reduce)",
    "(prefers-reduced-transparency: reduce)",
    "(forced-colors: active)",
    "(hover: hover) and (pointer: fine)"
  ];
  const handler = () => onChange(readEnvironmentState());
  const lists = queries.map((q) => {
    const mql = window.matchMedia(q);
    mql.addEventListener("change", handler);
    return mql;
  });
  return () => {
    for (const mql of lists) mql.removeEventListener("change", handler);
  };
}

// src/types.ts
var CLARITY_OPACITY_PRESETS = {
  "ultra-clear": 0,
  crystal: 24,
  balanced: 48
};
function parseGlassOpacity(raw, fallback) {
  const num = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(num)) return Math.max(0, Math.min(85, Math.round(fallback)));
  return Math.max(0, Math.min(85, Math.round(num)));
}
var DEFAULT_SETTINGS = {
  surfaceMode: "clear",
  refractionStrength: "balanced",
  rainEffect: true,
  glassClarity: "ultra-clear",
  glassOpacity: 0,
  opticalScan: false,
  desktopWindowMaterial: false,
  desktopMaterialMode: "none",
  appearanceMode: "auto",
  materialPalette: "marble",
  oledDark: false,
  readingWidth: "balanced",
  fontPreset: "system",
  autoHideScrollbar: false,
  memoListStyle: "cards",
  floatingOutline: true,
  readingProgress: true
};

// src/inspector.ts
var TABS = [
  { id: "notes", label: "\u7B14\u8BB0" },
  { id: "search", label: "\u68C0\u7D22" },
  { id: "graph", label: "\u5BFC\u56FE" },
  { id: "glass", label: "\u73BB\u7483" }
];
var CLARITY_OPTIONS = [
  { value: "ultra-clear", label: "\u5168\u900F 0%" },
  { value: "crystal", label: "\u7EAF\u51C0\u6C34\u6676" },
  { value: "balanced", label: "\u67D4\u96FE\u62A4\u773C" }
];
function mountOpticalInspector(container, deps) {
  let current = deps.getSettings();
  let previewMode = current.surfaceMode;
  let stageTone = document.documentElement.classList.contains("dark") ? "dark" : "light";
  let activeIndex = 0;
  container.classList.add("ee-lg-inspector-root");
  container.innerHTML = `
    <div class="ee-lg-inspector">
      <header class="ee-lg-inspector__header">
        <div>
          <h2 class="ee-lg-inspector__title">\u6DB2\u6001\u73BB\u7483 \xB7 \u5149\u5B66\u5DE5\u574A</h2>
          <p class="ee-lg-inspector__subtitle">
            \u7528 0%\u201385% \u900F\u660E\u6ED1\u6761\u5B9E\u65F6\u5FAE\u8C03\u73BB\u7483\u8D28\u611F\uFF0C\u5E76\u7BA1\u7406\u81EA\u5B9A\u4E49\u80CC\u666F\u56FE\u7247\u4E0E SVG \u66F2\u9762\u6298\u5C04\u3002
          </p>
        </div>
        <div class="ee-lg-inspector__badges" data-role="badges"></div>
      </header>

      <div class="ee-lg-studio-tabs" role="tablist" aria-label="\u6DB2\u6001\u73BB\u7483\u8BBE\u7F6E\u5206\u9875">
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="appearance" aria-selected="true">\u5916\u89C2\u4E0E\u73BB\u7483</button>
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="background" aria-selected="false">\u80CC\u666F\u56FE\u7247</button>
      </div>

      <div data-studio-pane="appearance">
      <div class="ee-lg-inspector__toolbar">
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">\u73BB\u7483\u96E8\u6EF4</span>
          <div class="ee-lg-seg" role="group" aria-label="\u73BB\u7483\u96E8\u6EF4\u7279\u6548\u5F00\u5173">
            <button type="button" class="ee-lg-seg__btn" data-rain-toggle="on">\u5F00\u542F</button>
            <button type="button" class="ee-lg-seg__btn" data-rain-toggle="off">\u5173\u95ED</button>
          </div>
          <span class="ee-lg-control-label">\u81EA\u5B9A\u4E49\u80CC\u666F</span>
          <button type="button" class="ee-lg-btn-solid" data-action="open-bg-window">
            \u5207\u6362\u81F3\u80CC\u666F\u56FE\u7247\u2026
          </button>
          <span class="ee-lg-slider-hint" data-role="bg-status"></span>
        </div>

        <div class="ee-lg-control-row ee-lg-slider-row">
          <label class="ee-lg-control-label" for="ee-lg-opacity-range">\u900F\u660E\u6D53\u5EA6</label>
          <div class="ee-lg-slider-wrap">
            <span class="ee-lg-slider-hint">\u5168\u900F 0%</span>
            <input
              id="ee-lg-opacity-range"
              type="range"
              class="ee-lg-slider"
              min="0"
              max="85"
              step="1"
              value="${current.glassOpacity}"
              aria-label="\u8C03\u8282\u73BB\u7483\u9762\u677F\u900F\u660E\u5EA6\u767E\u5206\u6BD4\uFF080% \u4E3A\u5168\u900F\u660E\uFF09"
            />
            <span class="ee-lg-slider-hint">\u67D4\u96FE</span>
            <output class="ee-lg-slider-value" data-role="opacity-value">${current.glassOpacity}%</output>
          </div>
          <div class="ee-lg-seg" role="group" aria-label="\u73BB\u7483\u900F\u660E\u5FEB\u6377\u9884\u8BBE">
            ${CLARITY_OPTIONS.map(
    (o) => `<button type="button" class="ee-lg-seg__btn" data-clarity-pick="${o.value}">${o.label}</button>`
  ).join("")}
          </div>
        </div>

      <details class="ee-lg-advanced">
        <summary>\u9AD8\u7EA7\u5149\u5B66\u8C03\u8BD5\uFF08\u5F00\u53D1\u9884\u89C8\uFF09</summary>
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">\u5149\u5B66\u5BF9\u6BD4</span>
          <div class="ee-lg-seg" role="group" aria-label="\u540C\u4F4D\u7F6E\u6298\u5C04\u5BF9\u6BD4">
            <button type="button" class="ee-lg-seg__btn" data-action="mode-clear">\u6E05\u900F\u6298\u5C04\uFF08SVG\uFF09</button>
            <button type="button" class="ee-lg-seg__btn" data-action="mode-frosted">\u6821\u51C6\u78E8\u7802\uFF08\u964D\u7EA7\uFF09</button>
          </div>
          <div class="ee-lg-seg" role="group" aria-label="\u6D4B\u8BD5\u5E95\u7247\u660E\u6697">
            <button type="button" class="ee-lg-seg__btn" data-action="stage-dark">\u6697\u591C\u7F51\u683C</button>
            <button type="button" class="ee-lg-seg__btn" data-action="stage-light">\u9634\u96E8\u94F6\u7070\u7F51\u683C</button>
          </div>
        </div>
      <section class="ee-lg-stage" data-scene="${stageTone}" aria-label="\u65E0\u8272\u6DB2\u6001\u73BB\u7483\u6298\u5C04\u9A8C\u8BC1\u753B\u5E03">
        <div class="ee-lg-stage__backdrop" aria-hidden="true"></div>

        <div class="ee-lg-stage__top">
          <div class="ee-lg-demo-search" data-ee-lg-surface="search">
            <span aria-hidden="true">\u2315</span>
            <input
              type="search"
              class="ee-lg-demo-search__input"
              placeholder="\u68C0\u9A8C\u7EAF\u51C0\u65E0\u8272\u80F6\u56CA\u641C\u7D22\u6846\u4E0E\u7126\u70B9\u73AF\u2026"
              aria-label="\u6DB2\u6001\u73BB\u7483\u641C\u7D22\u6846\u9A8C\u6536\u8F93\u5165"
            />
          </div>
          <button type="button" class="ee-lg-demo-btn" data-ee-lg-surface="clear-button" data-action="run-scan">
            \u94F6\u767D\u5149\u5B66\u626B\u9762
          </button>
        </div>

        <div class="ee-lg-stage__dock">
          <nav
            class="ee-lg-demo-bar"
            data-ee-lg-surface="clear-bar"
            role="tablist"
            aria-label="\u53EF\u62D6\u52A8\u6DB2\u6001\u73BB\u7483\u80F6\u56CA\u5E95\u680F"
          >
            <div class="ee-lg-demo-bar__thumb" aria-hidden="true"></div>
            ${TABS.map(
    (tab, idx) => `
              <button
                type="button"
                role="tab"
                class="ee-lg-demo-bar__tab"
                data-tab-index="${idx}"
                aria-selected="${idx === 0 ? "true" : "false"}"
                tabindex="${idx === 0 ? "0" : "-1"}"
              >${tab.label}</button>
            `
  ).join("")}
          </nav>
        </div>
      </section>
      </details>
      </div>
      <div data-studio-pane="background" hidden></div>
    </div>
  `;
  const badgesEl = container.querySelector('[data-role="badges"]');
  const bgStatusEl = container.querySelector('[data-role="bg-status"]');
  const opacityInput = container.querySelector("#ee-lg-opacity-range");
  const opacityValueEl = container.querySelector('[data-role="opacity-value"]');
  const stageEl = container.querySelector(".ee-lg-stage");
  const barEl = container.querySelector(".ee-lg-demo-bar");
  const thumbEl = container.querySelector(".ee-lg-demo-bar__thumb");
  const tabButtons = Array.from(container.querySelectorAll(".ee-lg-demo-bar__tab"));
  const surfaceEls = Array.from(container.querySelectorAll("[data-ee-lg-surface]"));
  const appearancePane = container.querySelector('[data-studio-pane="appearance"]');
  const backgroundPane = container.querySelector('[data-studio-pane="background"]');
  const studioTabs = Array.from(container.querySelectorAll("[data-studio-tab]"));
  let disposeBgDialog = null;
  let activeStudioTab = "appearance";
  const setStudioTab = (tab) => {
    activeStudioTab = tab;
    appearancePane.hidden = tab !== "appearance";
    backgroundPane.hidden = tab !== "background";
    studioTabs.forEach((t) => {
      t.setAttribute("aria-selected", String(t.dataset.studioTab === tab));
    });
    if (tab === "background" && !disposeBgDialog && deps.onUpdateBackground && deps.onPreviewBackground) {
      disposeBgDialog = mountBackgroundImportDialog(backgroundPane, {
        context: deps.context,
        getBackground: deps.getBackground,
        onUpdateBackground: deps.onUpdateBackground,
        onPreviewBackground: deps.onPreviewBackground
      });
    }
  };
  const renderState = () => {
    current = deps.getSettings();
    previewMode = current.surfaceMode;
    const bg = deps.getBackground();
    badgesEl.innerHTML = `
      <span class="ee-lg-badge">${current.rainEffect ? "\u73BB\u7483\u96E8\u6EF4" : "\u7EAF\u51C0\u73BB\u7483"}</span>
      <span class="ee-lg-badge">\u900F\u660E\u5EA6\uFF1A${current.glassOpacity}%</span>
    `;
    stageEl.setAttribute("data-scene", stageTone);
    for (const el of surfaceEls) {
      el.setAttribute("data-ee-lg-override-mode", previewMode);
    }
    container.querySelectorAll("[data-rain-toggle]").forEach((btn) => {
      const wantOn = btn.dataset.rainToggle === "on";
      btn.setAttribute("aria-pressed", String(wantOn === current.rainEffect));
    });
    bgStatusEl.textContent = bg.src ? `\u5DF2\u5BFC\u5165\uFF1A${bg.fileName || "\u81EA\u5B9A\u4E49\u56FE\u7247"}` : "\u5F53\u524D\u65E0\u80CC\u666F\uFF08\u7EAF\u51C0\u7D20\u5E95\uFF09";
    container.querySelectorAll("[data-clarity-pick]").forEach((btn) => {
      const presetKey = btn.dataset.clarityPick;
      const matches = CLARITY_OPACITY_PRESETS[presetKey] === current.glassOpacity;
      btn.setAttribute("aria-pressed", String(matches));
    });
    opacityInput.value = String(current.glassOpacity);
    opacityValueEl.textContent = `${current.glassOpacity}%`;
    container.querySelector('[data-action="mode-clear"]')?.setAttribute("aria-pressed", String(previewMode === "clear"));
    container.querySelector('[data-action="mode-frosted"]')?.setAttribute("aria-pressed", String(previewMode === "frosted"));
    container.querySelector('[data-action="stage-dark"]')?.setAttribute("aria-pressed", String(stageTone === "dark"));
    container.querySelector('[data-action="stage-light"]')?.setAttribute("aria-pressed", String(stageTone === "light"));
    if (activeStudioTab === "appearance") deps.enhancer.scan();
  };
  const setActiveTab = (index, focus = false) => {
    activeIndex = clamp(index, 0, TABS.length - 1);
    tabButtons.forEach((btn, i) => {
      const selected = i === activeIndex;
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focus) btn.focus();
    });
    const pct = activeIndex / TABS.length * 100;
    thumbEl.style.width = `calc(${(100 / TABS.length).toFixed(4)}% - 8px)`;
    thumbEl.style.left = `calc(${pct.toFixed(4)}% + 4px)`;
    thumbEl.style.transform = "translate3d(0, 0, 0)";
  };
  let dragging = false;
  let dragStartX = 0;
  let dragStartIndex = 0;
  let dragOffsetPx = 0;
  const finishDrag = (commit) => {
    if (!dragging) return;
    dragging = false;
    barEl.removeAttribute("data-dragging");
    thumbEl.style.removeProperty("transition");
    if (commit) {
      const tabWidth = Math.max(1, barEl.clientWidth / TABS.length);
      setActiveTab(dragStartIndex + Math.round(dragOffsetPx / tabWidth), false);
    } else {
      setActiveTab(dragStartIndex, false);
    }
    dragOffsetPx = 0;
  };
  const onBarPointerDown = (e) => {
    if (e.button !== 0) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartIndex = activeIndex;
    dragOffsetPx = 0;
    barEl.setAttribute("data-dragging", "true");
    thumbEl.style.transition = "none";
  };
  const onWindowPointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const maxLeft = -dragStartIndex * (barEl.clientWidth / TABS.length);
    const maxRight = (TABS.length - 1 - dragStartIndex) * (barEl.clientWidth / TABS.length);
    dragOffsetPx = clamp(dx, maxLeft, maxRight);
    const stretch = 1 + clamp(Math.abs(dx) / 260, 0, 0.08);
    thumbEl.style.transform = `translate3d(${dragOffsetPx.toFixed(1)}px, 0, 0) scaleX(${stretch.toFixed(3)}) scaleY(0.96)`;
  };
  const onWindowPointerUp = () => finishDrag(true);
  const onWindowPointerCancel = () => finishDrag(false);
  const onKeyDown = (e) => {
    if (e.key === "Escape" && dragging) {
      e.preventDefault();
      finishDrag(false);
      return;
    }
    if (!barEl.contains(document.activeElement)) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab((activeIndex + 1) % TABS.length, true);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab((activeIndex - 1 + TABS.length) % TABS.length, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTab(0, true);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTab(TABS.length - 1, true);
    }
  };
  const onContainerClick = (e) => {
    const btn = e.target?.closest("button");
    if (!btn) return;
    if (btn.dataset.rainToggle) {
      const enabled = btn.dataset.rainToggle === "on";
      void deps.onPatchSettings({ rainEffect: enabled }).then(() => renderState());
      return;
    }
    if (btn.dataset.clarityPick) {
      const preset = btn.dataset.clarityPick;
      const presetOpacity = CLARITY_OPACITY_PRESETS[preset];
      void deps.onPatchSettings({ glassClarity: preset, glassOpacity: presetOpacity }).then(() => renderState());
      return;
    }
    if (btn.dataset.studioTab === "appearance" || btn.dataset.studioTab === "background") {
      setStudioTab(btn.dataset.studioTab);
      return;
    }
    const action = btn.dataset.action;
    if (action === "mode-clear") {
      previewMode = "clear";
      void deps.onPatchSettings({ surfaceMode: "clear" }).then(() => renderState());
    } else if (action === "mode-frosted") {
      previewMode = "frosted";
      void deps.onPatchSettings({ surfaceMode: "frosted" }).then(() => renderState());
    } else if (action === "stage-dark") {
      stageTone = "dark";
      renderState();
    } else if (action === "stage-light") {
      stageTone = "light";
      renderState();
    } else if (action === "open-bg-window") {
      if (deps.onUpdateBackground && deps.onPreviewBackground) {
        setStudioTab("background");
      } else {
        deps.onOpenBackgroundWindow();
      }
    } else if (action === "run-scan") {
      deps.onTriggerScan(stageEl);
    } else if (btn.dataset.tabIndex !== void 0) {
      setActiveTab(Number(btn.dataset.tabIndex), false);
    }
  };
  const onOpacityInput = () => {
    const raw = Number(opacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 24, 0, 85);
    opacityValueEl.textContent = `${val}%`;
    deps.onPreviewOpacity(val);
  };
  const onOpacityChange = () => {
    const raw = Number(opacityInput.value);
    const val = clamp(Number.isFinite(raw) ? raw : 24, 0, 85);
    opacityValueEl.textContent = `${val}%`;
    void deps.onPatchSettings({ glassOpacity: val }).then(() => renderState());
  };
  opacityInput.addEventListener("input", onOpacityInput);
  opacityInput.addEventListener("change", onOpacityChange);
  barEl.addEventListener("pointerdown", onBarPointerDown);
  container.addEventListener("click", onContainerClick);
  container.addEventListener("keydown", onKeyDown);
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
  window.addEventListener("pointerup", onWindowPointerUp);
  window.addEventListener("pointercancel", onWindowPointerCancel);
  setActiveTab(0, false);
  renderState();
  const unsubscribeExternal = deps.subscribe ? deps.subscribe(() => renderState()) : null;
  return () => {
    unsubscribeExternal?.();
    disposeBgDialog?.();
    disposeBgDialog = null;
    opacityInput.removeEventListener("input", onOpacityInput);
    opacityInput.removeEventListener("change", onOpacityChange);
    barEl.removeEventListener("pointerdown", onBarPointerDown);
    container.removeEventListener("click", onContainerClick);
    container.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onWindowPointerUp);
    window.removeEventListener("pointercancel", onWindowPointerCancel);
    container.classList.remove("ee-lg-inspector-root");
  };
}

// src/reading-enhancer.ts
function estimateReadingTime(text) {
  const trimmed = text.trim();
  if (!trimmed) return { chars: 0, words: 0, minutes: 0 };
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g, " ");
  const latinWords = nonCjk.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.ceil(cjkCount / 320 + latinWords / 210));
  return {
    chars: cjkCount + latinWords,
    words: latinWords,
    minutes
  };
}
var ReadingEnhancer = class {
  doc;
  outlineEnabled;
  progressEnabled;
  outlineEl = null;
  ticksEl = null;
  menuEl = null;
  progressBarEl = null;
  progressPillEl = null;
  headings = [];
  scroller = null;
  mutationObserver = null;
  refreshTimer = 0;
  scrollRaf = 0;
  onScrollBound;
  constructor(doc, outlineEnabled, progressEnabled) {
    this.doc = doc;
    this.outlineEnabled = outlineEnabled;
    this.progressEnabled = progressEnabled;
    this.onScrollBound = () => this.scheduleScrollUpdate();
  }
  start() {
    if (typeof window === "undefined") return;
    this.ensureDom();
    this.bindScrollerAndObserve();
    this.refresh();
  }
  update(outlineEnabled, progressEnabled) {
    this.outlineEnabled = outlineEnabled;
    this.progressEnabled = progressEnabled;
    if (typeof window === "undefined") return;
    if (!outlineEnabled && !progressEnabled) {
      this.dispose();
      return;
    }
    this.ensureDom();
    this.bindScrollerAndObserve();
    this.refresh();
  }
  ensureDom() {
    const host = this.doc.body ?? this.doc.documentElement;
    if (this.outlineEnabled && !this.outlineEl?.isConnected) {
      const outline = this.doc.createElement("aside");
      outline.id = "ee-lg-reading-outline";
      outline.className = "ee-lg-outline";
      outline.setAttribute("aria-label", "\u6587\u7AE0\u5927\u7EB2\u76EE\u5F55");
      outline.hidden = true;
      const ticks = this.doc.createElement("div");
      ticks.className = "ee-lg-outline__ticks";
      const menu = this.doc.createElement("nav");
      menu.className = "ee-lg-outline__menu";
      outline.append(ticks, menu);
      host.appendChild(outline);
      this.outlineEl = outline;
      this.ticksEl = ticks;
      this.menuEl = menu;
    } else if (!this.outlineEnabled && this.outlineEl) {
      this.outlineEl.remove();
      this.outlineEl = null;
      this.ticksEl = null;
      this.menuEl = null;
    }
    if (this.progressEnabled && !this.progressBarEl?.isConnected) {
      const bar = this.doc.createElement("div");
      bar.id = "ee-lg-reading-progress-bar";
      bar.className = "ee-lg-progress-bar";
      bar.setAttribute("aria-hidden", "true");
      host.appendChild(bar);
      this.progressBarEl = bar;
    } else if (!this.progressEnabled && this.progressBarEl) {
      this.progressBarEl.remove();
      this.progressBarEl = null;
    }
    if (this.progressEnabled && !this.progressPillEl?.isConnected) {
      const pill = this.doc.createElement("div");
      pill.id = "ee-lg-reading-progress-pill";
      pill.className = "ee-lg-progress-pill";
      pill.setAttribute("aria-live", "off");
      pill.hidden = true;
      host.appendChild(pill);
      this.progressPillEl = pill;
    } else if (!this.progressEnabled && this.progressPillEl) {
      this.progressPillEl.remove();
      this.progressPillEl = null;
    }
  }
  findEditorAndScroller() {
    const editorRoot = this.doc.querySelector(".edgeever-workspace-editor");
    if (!editorRoot) return { editor: null, scroller: null };
    const prose = editorRoot.querySelector(".ProseMirror") ?? editorRoot;
    let node = prose;
    while (node && node !== this.doc.body) {
      const ov = typeof window !== "undefined" && typeof window.getComputedStyle === "function" ? window.getComputedStyle(node).overflowY : "";
      if (ov === "auto" || ov === "scroll") {
        return { editor: prose, scroller: node };
      }
      node = node.parentElement;
    }
    return { editor: prose, scroller: editorRoot };
  }
  bindScrollerAndObserve() {
    const { scroller } = this.findEditorAndScroller();
    if (scroller !== this.scroller) {
      this.scroller?.removeEventListener("scroll", this.onScrollBound);
      this.scroller = scroller;
      this.scroller?.addEventListener("scroll", this.onScrollBound, { passive: true });
    }
    if (!this.mutationObserver && typeof MutationObserver !== "undefined") {
      this.mutationObserver = new MutationObserver(() => {
        if (this.refreshTimer) return;
        this.refreshTimer = window.setTimeout(() => {
          this.refreshTimer = 0;
          this.refresh();
        }, 280);
      });
      this.mutationObserver.observe(this.doc.body ?? this.doc.documentElement, {
        childList: true,
        subtree: true
      });
    }
  }
  refresh() {
    const { editor, scroller } = this.findEditorAndScroller();
    if (scroller !== this.scroller) {
      this.scroller?.removeEventListener("scroll", this.onScrollBound);
      this.scroller = scroller;
      this.scroller?.addEventListener("scroll", this.onScrollBound, { passive: true });
    }
    if (this.outlineEnabled && this.outlineEl && this.ticksEl && this.menuEl) {
      const nodes = editor ? Array.from(editor.querySelectorAll("h1, h2, h3, h4")) : [];
      this.headings = nodes.map((el, idx) => ({
        id: `ee-lg-h-${idx}`,
        level: Number(el.tagName.slice(1)) || 2,
        text: (el.textContent ?? "").trim(),
        el
      })).filter((h) => h.text.length > 0);
      if (this.headings.length < 2) {
        this.outlineEl.hidden = true;
      } else {
        this.outlineEl.hidden = false;
        this.ticksEl.textContent = "";
        this.menuEl.textContent = "";
        const fragTicks = this.doc.createDocumentFragment();
        const fragMenu = this.doc.createDocumentFragment();
        for (const h of this.headings) {
          const tick = this.doc.createElement("span");
          tick.className = "ee-lg-outline__tick";
          tick.dataset.level = String(h.level);
          fragTicks.appendChild(tick);
          const btn = this.doc.createElement("button");
          btn.type = "button";
          btn.className = "ee-lg-outline__item";
          btn.dataset.level = String(h.level);
          btn.textContent = h.text;
          btn.addEventListener("click", () => {
            h.el.scrollIntoView({ behavior: "smooth", block: "start" });
          });
          fragMenu.appendChild(btn);
        }
        this.ticksEl.appendChild(fragTicks);
        this.menuEl.appendChild(fragMenu);
      }
    }
    this.updateScrollUi(editor);
  }
  scheduleScrollUpdate() {
    if (this.scrollRaf) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = 0;
      const { editor } = this.findEditorAndScroller();
      this.updateScrollUi(editor);
    });
  }
  updateScrollUi(editor) {
    if (!this.progressEnabled || !this.progressBarEl || !this.progressPillEl) return;
    if (!editor || !this.scroller) {
      this.progressBarEl.style.transform = "scaleX(0)";
      this.progressPillEl.hidden = true;
      return;
    }
    const maxScroll = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
    const pct = maxScroll > 8 ? Math.max(0, Math.min(100, Math.round(this.scroller.scrollTop / maxScroll * 100))) : 100;
    this.progressBarEl.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
    const metrics = estimateReadingTime(editor.textContent ?? "");
    if (metrics.chars < 30) {
      this.progressPillEl.hidden = true;
      return;
    }
    this.progressPillEl.hidden = false;
    this.progressPillEl.textContent = `${pct}% \xB7 \u7EA6 ${metrics.minutes} \u5206\u949F`;
    if (this.outlineEnabled && this.menuEl && this.headings.length >= 2) {
      const topLine = this.scroller.getBoundingClientRect().top + 80;
      let activeIdx = 0;
      for (let i = 0; i < this.headings.length; i++) {
        if (this.headings[i].el.getBoundingClientRect().top <= topLine) {
          activeIdx = i;
        }
      }
      const items = this.menuEl.querySelectorAll(".ee-lg-outline__item");
      const ticks = this.ticksEl?.querySelectorAll(".ee-lg-outline__tick");
      items.forEach((el, idx) => el.setAttribute("data-active", String(idx === activeIdx)));
      ticks?.forEach((el, idx) => el.setAttribute("data-active", String(idx === activeIdx)));
    }
  }
  dispose() {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = 0;
    }
    if (this.scrollRaf) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = 0;
    }
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.scroller?.removeEventListener("scroll", this.onScrollBound);
    this.scroller = null;
    this.headings = [];
    this.outlineEl?.remove();
    this.outlineEl = null;
    this.ticksEl = null;
    this.menuEl = null;
    this.progressBarEl?.remove();
    this.progressBarEl = null;
    this.progressPillEl?.remove();
    this.progressPillEl = null;
  }
};

// src/scan-effect.ts
var smoothstep = (v, a, b) => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
function computeScanPose(elapsedSec, reducedMotion = false) {
  if (reducedMotion || elapsedSec >= 1.05) {
    return { beam: 0, reveal: 1, alpha: 0, detail: 1, finished: true };
  }
  const t = Math.max(0, elapsedSec);
  const reveal = smoothstep(t, 0.1, 0.96);
  const beam = smoothstep(t, 0, 0.16) * (1 - smoothstep(t, 0.8, 0.96));
  const detail = smoothstep(t, 0.22, 0.98);
  const alpha = smoothstep(t, 0, 0.12) * (1 - smoothstep(t, 0.86, 1.02));
  return { beam, reveal, alpha, detail, finished: false };
}
var OpticalScanController = class {
  doc;
  overlay = null;
  beamEl = null;
  trailEl = null;
  rafId = 0;
  startTs = 0;
  activeRect = null;
  enabled;
  reducedMotion;
  constructor(doc, enabled, reducedMotion) {
    this.doc = doc;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
  }
  update(enabled, reducedMotion) {
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
    if (!enabled || reducedMotion) this.clear();
  }
  triggerOnElement(el) {
    if (!this.enabled || this.reducedMotion || !el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 48 || rect.height < 36) return;
    const radius = Number.parseFloat(window.getComputedStyle(el).borderRadius || "24") || 24;
    this.activeRect = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      radius
    };
    this.ensureOverlay();
    this.startTs = performance.now();
    this.runLoop();
  }
  ensureOverlay() {
    if (this.overlay?.isConnected) return;
    const overlay = this.doc.createElement("div");
    overlay.id = "edgeever-liquid-glass-scan";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText = "position:fixed;pointer-events:none;z-index:46;overflow:hidden;display:none;";
    const trail = this.doc.createElement("div");
    trail.style.cssText = "position:absolute;left:0;right:0;height:84px;pointer-events:none;";
    const beam = this.doc.createElement("div");
    beam.style.cssText = "position:absolute;left:0;right:0;height:2px;pointer-events:none;";
    overlay.append(trail, beam);
    (this.doc.body ?? this.doc.documentElement).appendChild(overlay);
    this.overlay = overlay;
    this.trailEl = trail;
    this.beamEl = beam;
  }
  runLoop() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const step = (now) => {
      if (!this.overlay || !this.beamEl || !this.trailEl || !this.activeRect) {
        this.rafId = 0;
        return;
      }
      const elapsed = (now - this.startTs) / 1e3;
      const pose = computeScanPose(elapsed, this.reducedMotion);
      if (pose.finished) {
        this.clear();
        return;
      }
      const r = this.activeRect;
      const y = r.height * pose.reveal;
      const isDark = this.doc.documentElement.classList.contains("dark");
      const coreColor = isDark ? "rgba(242, 246, 250, 0.88)" : "rgba(255, 255, 255, 0.94)";
      const glowColor = isDark ? "rgba(215, 224, 232, 0.24)" : "rgba(255, 255, 255, 0.34)";
      const trailMid = isDark ? "rgba(220, 228, 236, 0.08)" : "rgba(255, 255, 255, 0.14)";
      this.overlay.style.display = "block";
      this.overlay.style.left = `${r.left}px`;
      this.overlay.style.top = `${r.top}px`;
      this.overlay.style.width = `${r.width}px`;
      this.overlay.style.height = `${r.height}px`;
      this.overlay.style.borderRadius = `${r.radius}px`;
      this.overlay.style.opacity = pose.alpha.toFixed(3);
      this.beamEl.style.top = `${Math.max(0, y - 1)}px`;
      this.beamEl.style.opacity = pose.beam.toFixed(3);
      this.beamEl.style.background = `linear-gradient(90deg, transparent 0%, ${coreColor} 22%, #FFFFFF 50%, ${coreColor} 78%, transparent 100%)`;
      this.beamEl.style.boxShadow = `0 0 18px ${glowColor}, 0 0 6px ${coreColor}`;
      this.trailEl.style.top = `${y - 84}px`;
      this.trailEl.style.opacity = (pose.beam * 0.9).toFixed(3);
      this.trailEl.style.background = `linear-gradient(180deg, transparent 0%, ${trailMid} 76%, ${glowColor} 100%)`;
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }
  clear() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.overlay) this.overlay.style.display = "none";
    this.activeRect = null;
  }
  dispose() {
    this.clear();
    this.overlay?.remove();
    this.overlay = null;
    this.beamEl = null;
    this.trailEl = null;
  }
};

// src/index.ts
var PLUGIN_ID = "com.stylekit.edgeever.liquid-glass";
var INSPECTOR_PANEL_ID = "liquid-glass-inspector";
var BACKGROUND_PANEL_ID = "liquid-glass-background";
var FALLBACK_STYLE_ID = "ee-lg-inline-styles";
function ensureFallbackStyles(pluginId) {
  if (typeof document === "undefined") return null;
  const hostStyle = document.querySelector(`style[data-edgeever-plugin-style="${pluginId}"]`);
  if (hostStyle) return null;
  const css = true ? '/* ==========================================================================\r\n * EdgeEver Liquid Glass v3.0 \u2014 Pure Colorless Optical Glass & Real Rain Window\r\n * Strictly achromatic, authentic transparent glass material (zero rainbow / zero neon).\r\n * ========================================================================== */\r\n\r\nhtml[data-ee-lg-active="true"] {\r\n  /* StyleKit Neutral Glass Anchors */\r\n  --color-paper: #ECEFF2;\r\n  --color-ink: #161A1E;\r\n  --color-glass-scene: #25414A;\r\n  --color-glass-mist: #E6EAEE;\r\n  --color-glass-glint: #FFFFFF;\r\n  --color-focus: #557B79;\r\n\r\n  --ee-lg-font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", ui-sans-serif, system-ui, sans-serif;\r\n  --ee-lg-radius-pill: 999px;\r\n  --ee-lg-radius-pane: 24px;\r\n  --ee-lg-radius-card: 18px;\r\n  --ee-lg-radius-menu: 24px;\r\n\r\n  /* True Clear Glass Panels (Light: crisp transparent glass, lower opacity & lighter blur) */\r\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.19);\r\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.24);\r\n  --ee-lg-pane-editor-bg: rgba(252, 253, 254, 0.50);\r\n  --ee-lg-pane-blur: 7px;\r\n  --ee-lg-pane-sat: 1.06;\r\n\r\n  --surface-clear-glass: rgba(255, 255, 255, 0.20);\r\n  --surface-clear-glass-on-light: rgba(255, 255, 255, 0.32);\r\n  --surface-tinted-glass: rgba(248, 250, 252, 0.78);\r\n  --surface-solid-content: rgba(250, 251, 252, 0.94);\r\n\r\n  /* Crisp Optical Glass Cut-Edge Specular Highlights (pure white / neutral shadow only) */\r\n  --ee-lg-pane-border: rgba(255, 255, 255, 0.62);\r\n  --ee-lg-pane-shadow:\r\n    0 18px 42px rgba(12, 18, 24, 0.14),\r\n    0 2px 6px rgba(12, 18, 24, 0.06),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.92),\r\n    inset 1px 0 0 rgba(255, 255, 255, 0.48),\r\n    inset 0 -1px 0 rgba(22, 28, 34, 0.08);\r\n\r\n  --ee-lg-shadow-floating:\r\n    0 10px 26px rgba(12, 18, 24, 0.14),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.92),\r\n    inset 0 0 0 1px rgba(255, 255, 255, 0.42),\r\n    inset 0 -1px 0 rgba(20, 26, 32, 0.10);\r\n\r\n  --ee-lg-shadow-transient:\r\n    0 22px 52px rgba(10, 14, 18, 0.22),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.90),\r\n    inset 0 0 0 1px rgba(255, 255, 255, 0.36);\r\n\r\n  --ee-lg-shadow-card-active:\r\n    0 8px 20px rgba(12, 18, 24, 0.10),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.94),\r\n    inset 0 0 0 1px rgba(22, 28, 34, 0.10);\r\n\r\n  /* StyleKit Tactile Spring Curves */\r\n  --ee-lg-press-duration: 110ms;\r\n  --ee-lg-spring-duration: 420ms;\r\n  --ee-lg-spring-ease: cubic-bezier(0.22, 1.32, 0.36, 1);\r\n\r\n  /* EdgeEver Host Workspace Variables (Strictly Achromatic Light Glass) */\r\n  --workspace-canvas: transparent;\r\n  --workspace-sidebar: var(--ee-lg-pane-sidebar-bg);\r\n  --workspace-memo-list: var(--ee-lg-pane-list-bg);\r\n  --workspace-editor: var(--ee-lg-pane-editor-bg);\r\n  --workspace-divider: rgba(255, 255, 255, 0.44);\r\n  --workspace-memo-divider: rgba(20, 26, 32, 0.08);\r\n  --workspace-selection: rgba(255, 255, 255, 0.62);\r\n  --workspace-sidebar-selection: rgba(255, 255, 255, 0.54);\r\n  --workspace-hover: rgba(255, 255, 255, 0.38);\r\n\r\n  --foreground: 210 14% 11%;\r\n  --card: 210 20% 98%;\r\n  --card-foreground: 210 14% 11%;\r\n  --popover: 210 20% 97%;\r\n  --popover-foreground: 210 14% 11%;\r\n  --ring: 177 18% 41%;\r\n\r\n  /* Neutral Graphite Accent (no flashy rainbow or neon buttons) */\r\n  --brand-green: #2B333A;\r\n  --brand-green-hover: #181E24;\r\n  --brand-green-muted: rgba(32, 40, 48, 0.10);\r\n  --brand-green-soft: rgba(255, 255, 255, 0.45);\r\n  --brand-green-border: rgba(32, 40, 48, 0.20);\r\n  --brand-green-text: #1F262C;\r\n  --brand-green-rgb: 43 51 58;\r\n  --brand-green-hover-rgb: 24 30 36;\r\n\r\n  --edgeever-theme-create-memo-button-start: #2A3138;\r\n  --edgeever-theme-create-memo-button-end: #171C21;\r\n  --edgeever-theme-create-memo-button-foreground: #FFFFFF;\r\n\r\n  --tooltip-bg: rgba(248, 250, 252, 0.90);\r\n  --tooltip-fg: #161A1E;\r\n  --tooltip-border: rgba(255, 255, 255, 0.72);\r\n  --tooltip-shadow: var(--ee-lg-shadow-floating);\r\n\r\n  font-family: var(--ee-lg-font-sans);\r\n}\r\n\r\n/* Clarity Presets (Light) */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-clarity="ultra-clear"] {\r\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.11);\r\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.15);\r\n  --ee-lg-pane-editor-bg: rgba(255, 255, 255, 0.36);\r\n  --ee-lg-pane-blur: 3.5px;\r\n  --ee-lg-pane-sat: 1.03;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-clarity="balanced"] {\r\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.36);\r\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.44);\r\n  --ee-lg-pane-editor-bg: rgba(252, 253, 254, 0.72);\r\n  --ee-lg-pane-blur: 14px;\r\n  --ee-lg-pane-sat: 1.08;\r\n}\r\n\r\n/* Dark Mode: Smoked Obsidian Rain Window (purely neutral charcoal & crisp silver speculars) */\r\nhtml.dark[data-ee-lg-active="true"] {\r\n  --color-paper: #0D1115;\r\n  --color-ink: #F4F7FA;\r\n  --color-glass-scene: #182026;\r\n  --color-glass-mist: #1C2228;\r\n  --color-focus: #AEBEC4;\r\n\r\n  --ee-lg-pane-sidebar-bg: rgba(12, 16, 20, 0.26);\r\n  --ee-lg-pane-list-bg: rgba(14, 18, 22, 0.30);\r\n  --ee-lg-pane-editor-bg: rgba(12, 16, 20, 0.46);\r\n  --ee-lg-pane-blur: 7px;\r\n  --ee-lg-pane-sat: 1.05;\r\n\r\n  --surface-clear-glass: rgba(255, 255, 255, 0.09);\r\n  --surface-clear-glass-on-light: rgba(22, 27, 32, 0.42);\r\n  --surface-tinted-glass: rgba(18, 22, 27, 0.78);\r\n  --surface-solid-content: rgba(18, 22, 27, 0.94);\r\n\r\n  --ee-lg-pane-border: rgba(255, 255, 255, 0.16);\r\n  --ee-lg-pane-shadow:\r\n    0 24px 56px rgba(0, 0, 0, 0.58),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.28),\r\n    inset 1px 0 0 rgba(255, 255, 255, 0.12),\r\n    inset 0 -1px 0 rgba(0, 0, 0, 0.36);\r\n\r\n  --ee-lg-shadow-floating:\r\n    0 12px 32px rgba(0, 0, 0, 0.50),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.36),\r\n    inset 0 0 0 1px rgba(255, 255, 255, 0.14),\r\n    inset 0 -1px 0 rgba(0, 0, 0, 0.32);\r\n\r\n  --ee-lg-shadow-transient:\r\n    0 26px 60px rgba(0, 0, 0, 0.66),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.32),\r\n    inset 0 0 0 1px rgba(255, 255, 255, 0.14);\r\n\r\n  --ee-lg-shadow-card-active:\r\n    0 10px 26px rgba(0, 0, 0, 0.42),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.28),\r\n    inset 0 0 0 1px rgba(255, 255, 255, 0.18);\r\n\r\n  --workspace-canvas: transparent;\r\n  --workspace-sidebar: var(--ee-lg-pane-sidebar-bg);\r\n  --workspace-memo-list: var(--ee-lg-pane-list-bg);\r\n  --workspace-editor: var(--ee-lg-pane-editor-bg);\r\n  --workspace-divider: rgba(255, 255, 255, 0.11);\r\n  --workspace-memo-divider: rgba(255, 255, 255, 0.07);\r\n  --workspace-selection: rgba(255, 255, 255, 0.13);\r\n  --workspace-sidebar-selection: rgba(255, 255, 255, 0.14);\r\n  --workspace-hover: rgba(255, 255, 255, 0.08);\r\n\r\n  --foreground: 210 20% 95%;\r\n  --card: 212 16% 11%;\r\n  --card-foreground: 210 20% 95%;\r\n  --popover: 212 16% 12%;\r\n  --popover-foreground: 210 20% 95%;\r\n  --ring: 205 16% 74%;\r\n\r\n  --brand-green: #DCE3E8;\r\n  --brand-green-hover: #FFFFFF;\r\n  --brand-green-muted: rgba(255, 255, 255, 0.12);\r\n  --brand-green-soft: rgba(255, 255, 255, 0.08);\r\n  --brand-green-border: rgba(255, 255, 255, 0.22);\r\n  --brand-green-text: #EDF1F4;\r\n  --brand-green-rgb: 220 227 232;\r\n  --brand-green-hover-rgb: 255 255 255;\r\n\r\n  --edgeever-theme-create-memo-button-start: #F2F5F8;\r\n  --edgeever-theme-create-memo-button-end: #CFD6DC;\r\n  --edgeever-theme-create-memo-button-foreground: #12161A;\r\n\r\n  --tooltip-bg: rgba(18, 22, 27, 0.90);\r\n  --tooltip-fg: #F2F5F8;\r\n  --tooltip-border: rgba(255, 255, 255, 0.18);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-clarity="ultra-clear"] {\r\n  --ee-lg-pane-sidebar-bg: rgba(10, 14, 18, 0.15);\r\n  --ee-lg-pane-list-bg: rgba(12, 16, 20, 0.19);\r\n  --ee-lg-pane-editor-bg: rgba(10, 14, 18, 0.34);\r\n  --ee-lg-pane-blur: 3.5px;\r\n  --ee-lg-pane-sat: 1.03;\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-clarity="balanced"] {\r\n  --ee-lg-pane-sidebar-bg: rgba(12, 16, 20, 0.44);\r\n  --ee-lg-pane-list-bg: rgba(14, 18, 22, 0.50);\r\n  --ee-lg-pane-editor-bg: rgba(12, 16, 20, 0.68);\r\n  --ee-lg-pane-blur: 14px;\r\n  --ee-lg-pane-sat: 1.06;\r\n}\r\n\r\n/* ==========================================================================\r\n * Clean Neutral Base Canvas (No Fake Procedural Backdrop)\r\n * Reveals custom imported background image when present (z-index: 0)\r\n * ========================================================================== */\r\n\r\nhtml[data-ee-lg-active="true"],\r\nhtml[data-ee-lg-active="true"] body,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="light"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="light"] body {\r\n  background: #F2F4F7 !important;\r\n  background-color: #F2F4F7 !important;\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"],\r\nhtml.dark[data-ee-lg-active="true"] body,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="dark"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="dark"] body {\r\n  background: #121519 !important;\r\n  background-color: #121519 !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-has-bg="true"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-has-bg="true"] body,\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-has-bg="true"],\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-has-bg="true"] body,\r\nhtml[data-ee-lg-active="true"][data-edgeever-window-transparent="true"],\r\nhtml[data-ee-lg-active="true"][data-edgeever-window-transparent="true"] body,\r\nhtml.dark[data-ee-lg-active="true"][data-edgeever-window-transparent="true"],\r\nhtml.dark[data-ee-lg-active="true"][data-edgeever-window-transparent="true"] body {\r\n  background: transparent !important;\r\n  background-color: transparent !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] #root {\r\n  position: relative;\r\n  z-index: 1;\r\n  background: transparent !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-shell {\r\n  background: transparent !important;\r\n  color: var(--color-ink);\r\n}\r\n\r\n/* Keep non-workspace routes (/plugins, /settings) transparent so opening Plugin Settings\r\n * never flashes back to an opaque white/slate backdrop covering the glass & custom background layer. */\r\nhtml[data-ee-lg-active="true"] #root > div[class*="bg-"],\r\nhtml[data-ee-lg-active="true"] #root > div[class*="min-h-"],\r\nhtml[data-ee-lg-active="true"] #root > main,\r\nhtml[data-ee-lg-active="true"] #root > div > main[class*="bg-"] {\r\n  background-color: transparent !important;\r\n  background-image: none !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-white"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-slate-50"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-slate-100"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-background"] {\r\n  background-color: transparent !important;\r\n}\r\n\r\n/* Keep interactive inputs, buttons, tooltips, and dialogs readable even at 0% panel opacity */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="dialog"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="menu"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="tooltip"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="listbox"] {\r\n  background-color: var(--surface-tinted-glass) !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-opacity="0"]) #root main > div[class*="rounded"][class*="border"],\r\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-opacity="0"]) #root > div > div[class*="max-w-"] > div[class*="rounded"][class*="border"] {\r\n  background-color: var(--ee-lg-pane-editor-bg) !important;\r\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n}\r\n\r\n/* ==========================================================================\r\n * Floating Three-Pane Pure Optical Glass Architecture\r\n * ========================================================================== */\r\n\r\n@media (min-width: 1024px) {\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--editor,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--single-right,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--memo-and-editor {\r\n    padding: 14px;\r\n    gap: 14px;\r\n    box-sizing: border-box;\r\n  }\r\n\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n    border-radius: var(--ee-lg-radius-pane);\r\n    border: 1px solid var(--ee-lg-pane-border) !important;\r\n    box-shadow: var(--ee-lg-pane-shadow);\r\n    overflow: hidden;\r\n  }\r\n}\r\n\r\n/* Subtle diagonal glass sheen reflection across panes (achromatic pure white only) */\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar {\r\n  background:\r\n    linear-gradient(155deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0) 42%),\r\n    var(--ee-lg-pane-sidebar-bg) !important;\r\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar {\r\n  background:\r\n    linear-gradient(155deg, rgba(255, 255, 255, 0.06) 0%, rgba(255, 255, 255, 0) 40%),\r\n    var(--ee-lg-pane-sidebar-bg) !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar-footer {\r\n  background: transparent !important;\r\n  border-top: 1px solid var(--workspace-divider);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\r\n  background:\r\n    linear-gradient(155deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0) 38%),\r\n    var(--ee-lg-pane-list-bg) !important;\r\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\r\n  background:\r\n    linear-gradient(155deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0) 38%),\r\n    var(--ee-lg-pane-list-bg) !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n  background: var(--ee-lg-pane-editor-bg) !important;\r\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\r\n}\r\n\r\n/* At 0% opacity, panels become strictly crystal-clear transparent glass with zero frosted haze */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-memo-list,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor {\r\n  background: transparent !important;\r\n  backdrop-filter: none !important;\r\n  -webkit-backdrop-filter: none !important;\r\n}\r\n\r\n/* Keep editor & mind-map canvas translucent so the glass background subtly shines through */\r\nhtml[data-ee-lg-active="true"] {\r\n  --edgeever-diagram-canvas: transparent;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor > div,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-diagram-scroller,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-diagram-canvas,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .x6-graph-scroller-content,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-editor {\r\n  background-color: transparent !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .ProseMirror {\r\n  color: var(--color-ink);\r\n}\r\n\r\n/* Deepened high-contrast typography tokens inside transparent sidebar, memo list & editor\r\n * so note titles, body text, excerpts, timestamps, and tags stay crisp and never wash out to gray. */\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n  --slate-950-rgb: 10 14 18;\r\n  --slate-900-rgb: 14 19 24;\r\n  --slate-800-rgb: 22 28 34;\r\n  --slate-700-rgb: 30 37 44;\r\n  --slate-600-rgb: 40 48 56;\r\n  --slate-500-rgb: 52 61 70;\r\n  --slate-400-rgb: 72 82 92;\r\n  --muted-foreground: 208 16% 24%;\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n  --slate-950-rgb: 252 254 255;\r\n  --slate-900-rgb: 246 249 252;\r\n  --slate-800-rgb: 236 241 246;\r\n  --slate-700-rgb: 224 231 238;\r\n  --slate-600-rgb: 210 219 228;\r\n  --slate-500-rgb: 194 205 216;\r\n  --slate-400-rgb: 176 188 200;\r\n  --muted-foreground: 210 18% 80%;\r\n}\r\n\r\n/* Subtle readability veil on text when panels are set to 0% full transparency */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor .ProseMirror {\r\n  text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor .ProseMirror {\r\n  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);\r\n}\r\n\r\n/* Clean Transparent Glass Note Cards */\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article {\r\n  border-radius: var(--ee-lg-radius-card);\r\n  margin: 4px 8px;\r\n  border: 1px solid transparent;\r\n  transition: background-color 180ms ease, box-shadow 200ms ease, border-color 180ms ease;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article h2,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article h3,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article [class*="font-semibold"],\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article [class*="font-medium"] {\r\n  color: rgb(var(--slate-950-rgb));\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article p {\r\n  color: rgb(var(--slate-700-rgb));\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article:hover {\r\n  background: rgba(255, 255, 255, 0.24);\r\n  border-color: rgba(255, 255, 255, 0.48);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list article:hover {\r\n  background: rgba(255, 255, 255, 0.06);\r\n  border-color: rgba(255, 255, 255, 0.14);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection-desktop {\r\n  background: var(--ee-lg-card-active-bg, rgba(255, 255, 255, 0.42)) !important;\r\n  border-color: rgba(255, 255, 255, 0.78) !important;\r\n  box-shadow: var(--ee-lg-shadow-card-active);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection,\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection-desktop {\r\n  background: var(--ee-lg-card-active-bg, rgba(255, 255, 255, 0.10)) !important;\r\n  border-color: rgba(255, 255, 255, 0.24) !important;\r\n  box-shadow: var(--ee-lg-shadow-card-active);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar .edgeever-workspace-selection {\r\n  border-radius: 12px;\r\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.68), 0 4px 12px rgba(10, 14, 18, 0.08);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar .edgeever-workspace-selection {\r\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 4px 12px rgba(0, 0, 0, 0.34);\r\n}\r\n\r\n/* ==========================================================================\r\n * Level 1: Clear Liquid Glass Controls (Real SVG Displacement + 1px Specular Edge)\r\n * ========================================================================== */\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-pos-rel="true"] {\r\n  position: relative;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"],\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"] {\r\n  border-radius: var(--ee-lg-radius-pill) !important;\r\n  background-color: var(--surface-clear-glass-on-light);\r\n  border: 1px solid rgba(255, 255, 255, 0.56);\r\n  box-shadow: var(--ee-lg-shadow-floating);\r\n  backdrop-filter: var(--ee-lg-filter, blur(10px) saturate(1.12));\r\n  -webkit-backdrop-filter: blur(10px) saturate(1.12);\r\n  transition:\r\n    transform var(--ee-lg-spring-duration) var(--ee-lg-spring-ease),\r\n    box-shadow 220ms ease,\r\n    background-color 220ms ease,\r\n    border-color 220ms ease;\r\n}\r\n\r\n/* Pure white directional 1px glass bevel glint tracking pointer */\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"]::before,\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"]::before {\r\n  content: "";\r\n  position: absolute;\r\n  inset: 0;\r\n  border-radius: inherit;\r\n  padding: 1px;\r\n  pointer-events: none;\r\n  background: linear-gradient(\r\n    var(--ee-lg-glint-angle, 155deg),\r\n    rgba(255, 255, 255, 0.92) 0%,\r\n    rgba(255, 255, 255, 0.22) 34%,\r\n    rgba(255, 255, 255, 0.03) 68%,\r\n    rgba(255, 255, 255, 0.42) 100%\r\n  );\r\n  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);\r\n  -webkit-mask-composite: xor;\r\n  mask-composite: exclude;\r\n  opacity: 0.94;\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"],\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"] {\r\n  background-color: var(--surface-clear-glass);\r\n  border-color: rgba(255, 255, 255, 0.22);\r\n  color: #FFFFFF;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] .edgeever-create-memo-split {\r\n  min-height: 44px;\r\n  padding-inline: 4px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label][data-ee-lg-role="clear-bar"] {\r\n  padding: 4px 6px;\r\n  margin-inline: 8px;\r\n  margin-top: 6px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"] {\r\n  background-color: transparent;\r\n  border-color: transparent;\r\n  box-shadow: none;\r\n  backdrop-filter: none;\r\n  -webkit-backdrop-filter: none;\r\n  min-width: 34px;\r\n  min-height: 34px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]::before {\r\n  display: none;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]:hover {\r\n  background-color: rgba(255, 255, 255, 0.56);\r\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.88);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]:hover {\r\n  background-color: rgba(255, 255, 255, 0.14);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-tactile="true"][data-ee-lg-pressed="true"] {\r\n  transition-duration: var(--ee-lg-press-duration);\r\n  transition-timing-function: cubic-bezier(0.2, 0, 0, 1);\r\n  transform: translate3d(var(--ee-lg-drag-tx, 0px), 0, 0)\r\n    scaleX(var(--ee-lg-drag-sx, 0.96))\r\n    scaleY(var(--ee-lg-drag-sy, 0.96));\r\n}\r\n\r\n/* ==========================================================================\r\n * Level 2: Neutral Tinted Glass (Search Capsule, Transient Menus & Dialogs)\r\n * ========================================================================== */\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] {\r\n  min-height: 44px;\r\n  border-radius: var(--ee-lg-radius-pill) !important;\r\n  background-color: rgba(255, 255, 255, 0.50) !important;\r\n  border: 1px solid rgba(255, 255, 255, 0.70);\r\n  box-shadow:\r\n    0 6px 18px rgba(12, 18, 24, 0.08),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.92);\r\n  backdrop-filter: var(--ee-lg-filter, blur(12px) saturate(1.10));\r\n  -webkit-backdrop-filter: blur(12px) saturate(1.10);\r\n  padding-inline: 14px;\r\n  transition: box-shadow 180ms ease, border-color 180ms ease, background-color 180ms ease;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] input {\r\n  color: var(--color-ink);\r\n  background: transparent !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] input::placeholder {\r\n  color: rgba(22, 26, 30, 0.54);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="search"] {\r\n  background-color: rgba(255, 255, 255, 0.07) !important;\r\n  border-color: rgba(255, 255, 255, 0.18);\r\n  box-shadow:\r\n    0 8px 22px rgba(0, 0, 0, 0.36),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.24);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="search"] input::placeholder {\r\n  color: rgba(242, 245, 248, 0.56);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"]:focus-within {\r\n  outline: 2px solid var(--color-focus);\r\n  outline-offset: 2px;\r\n  border-color: var(--color-focus);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] {\r\n  border-radius: 22px !important;\r\n  background-color: var(--surface-tinted-glass) !important;\r\n  border: 1px solid rgba(255, 255, 255, 0.68) !important;\r\n  box-shadow: var(--ee-lg-shadow-transient) !important;\r\n  backdrop-filter: var(--ee-lg-filter, blur(18px) saturate(1.12));\r\n  -webkit-backdrop-filter: blur(18px) saturate(1.12);\r\n  color: var(--color-ink);\r\n  padding: 6px;\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] {\r\n  border-color: rgba(255, 255, 255, 0.18) !important;\r\n  color: #F2F5F8;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] [role="menuitem"],\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] [role="option"] {\r\n  min-height: 36px;\r\n  border-radius: 12px;\r\n  padding-inline: 10px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-dialog"] {\r\n  border-radius: var(--ee-lg-radius-menu) !important;\r\n  background-color: rgba(248, 250, 252, 0.84) !important;\r\n  border: 1px solid rgba(255, 255, 255, 0.74) !important;\r\n  box-shadow: var(--ee-lg-shadow-transient) !important;\r\n  backdrop-filter: var(--ee-lg-filter, blur(20px) saturate(1.10));\r\n  -webkit-backdrop-filter: blur(20px) saturate(1.10);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="tinted-dialog"] {\r\n  background-color: rgba(16, 20, 25, 0.84) !important;\r\n  border-color: rgba(255, 255, 255, 0.18) !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"]:focus-visible,\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"]:focus-visible,\r\nhtml[data-ee-lg-active="true"] .ee-lg-inspector button:focus-visible,\r\nhtml[data-ee-lg-active="true"] .ee-lg-inspector input:focus-visible {\r\n  outline: 2px solid var(--color-focus) !important;\r\n  outline-offset: 2px !important;\r\n}\r\n\r\n/* ==========================================================================\r\n * Explicit Frosted Mode & Accessibility Fallbacks\r\n * ========================================================================== */\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-engine="frost"] [data-ee-lg-role="clear-bar"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-engine="frost"] [data-ee-lg-role="clear-button"],\r\nhtml[data-ee-lg-active="true"] [data-ee-lg-override-mode="frosted"] {\r\n  backdrop-filter: blur(18px) saturate(1.06) !important;\r\n  -webkit-backdrop-filter: blur(18px) saturate(1.06) !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] [data-ee-lg-role],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-memo-list,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-editor {\r\n  backdrop-filter: none !important;\r\n  -webkit-backdrop-filter: none !important;\r\n  background: var(--surface-solid-content) !important;\r\n  border-color: rgba(22, 26, 30, 0.2) !important;\r\n}\r\n\r\n@media (prefers-reduced-transparency: reduce) {\r\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n    backdrop-filter: none !important;\r\n    -webkit-backdrop-filter: none !important;\r\n    background: var(--surface-solid-content) !important;\r\n    border-color: rgba(22, 26, 30, 0.2) !important;\r\n  }\r\n}\r\n\r\n@media (prefers-reduced-motion: reduce) {\r\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\r\n  html[data-ee-lg-active="true"] [data-ee-lg-tactile="true"],\r\n  html[data-ee-lg-active="true"] .ee-lg-demo-bar__thumb {\r\n    transition: none !important;\r\n    transform: none !important;\r\n  }\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-motion="true"] [data-ee-lg-tactile="true"] {\r\n  transition: none !important;\r\n  transform: none !important;\r\n}\r\n\r\n@media (forced-colors: active) {\r\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\r\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\r\n    backdrop-filter: none !important;\r\n    background: Canvas !important;\r\n    color: CanvasText !important;\r\n    border: 1px solid ButtonText !important;\r\n    box-shadow: none !important;\r\n  }\r\n}\r\n\r\n/* ==========================================================================\r\n * Pure Glass & Rain Window Optical Inspector\r\n * ========================================================================== */\r\n\r\n.ee-lg-inspector {\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 14px;\r\n  color: var(--color-ink, #161A1E);\r\n  font-family: var(--ee-lg-font-sans);\r\n}\r\n\r\n.ee-lg-inspector__header {\r\n  display: flex;\r\n  flex-wrap: wrap;\r\n  justify-content: space-between;\r\n  align-items: flex-start;\r\n  gap: 10px;\r\n}\r\n\r\n.ee-lg-inspector__title {\r\n  margin: 0;\r\n  font-size: 18px;\r\n  font-weight: 600;\r\n  letter-spacing: -0.02em;\r\n}\r\n\r\n.ee-lg-inspector__subtitle {\r\n  margin: 4px 0 0;\r\n  font-size: 12.5px;\r\n  line-height: 1.5;\r\n  opacity: 0.76;\r\n}\r\n\r\n.ee-lg-inspector__badges {\r\n  display: flex;\r\n  flex-wrap: wrap;\r\n  gap: 6px;\r\n}\r\n\r\n.ee-lg-badge {\r\n  display: inline-flex;\r\n  align-items: center;\r\n  padding: 4px 10px;\r\n  border-radius: 999px;\r\n  font-size: 11.5px;\r\n  font-weight: 500;\r\n  background: rgba(22, 26, 30, 0.08);\r\n  color: var(--color-ink, #161A1E);\r\n}\r\n\r\nhtml.dark .ee-lg-badge {\r\n  background: rgba(255, 255, 255, 0.12);\r\n  color: #F2F5F8;\r\n}\r\n\r\n.ee-lg-inspector__toolbar {\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 8px;\r\n}\r\n\r\n.ee-lg-control-row {\r\n  display: flex;\r\n  flex-wrap: wrap;\r\n  align-items: center;\r\n  gap: 8px;\r\n}\r\n\r\n.ee-lg-control-label {\r\n  font-size: 12px;\r\n  font-weight: 600;\r\n  opacity: 0.72;\r\n  min-width: 54px;\r\n}\r\n\r\n.ee-lg-seg {\r\n  display: inline-flex;\r\n  padding: 3px;\r\n  border-radius: 999px;\r\n  background: rgba(22, 26, 30, 0.07);\r\n  gap: 2px;\r\n}\r\n\r\nhtml.dark .ee-lg-seg {\r\n  background: rgba(255, 255, 255, 0.09);\r\n}\r\n\r\n.ee-lg-seg__btn {\r\n  min-height: 32px;\r\n  padding: 0 12px;\r\n  border: 0;\r\n  border-radius: 999px;\r\n  background: transparent;\r\n  color: inherit;\r\n  font-size: 12px;\r\n  font-weight: 500;\r\n  cursor: pointer;\r\n  transition: background-color 180ms ease, color 180ms ease, box-shadow 180ms ease;\r\n}\r\n\r\n.ee-lg-seg__btn[aria-pressed="true"] {\r\n  background: rgba(255, 255, 255, 0.94);\r\n  color: #12161A;\r\n  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);\r\n}\r\n\r\n.ee-lg-seg__btn:disabled,\r\n.ee-lg-seg__btn[aria-disabled="true"] {\r\n  opacity: 0.42;\r\n  cursor: not-allowed;\r\n}\r\n\r\n.ee-lg-studio-tabs {\r\n  display: inline-flex;\r\n  gap: 4px;\r\n  padding: 3px;\r\n  border-radius: 999px;\r\n  background: rgba(15, 23, 32, 0.08);\r\n  margin-bottom: 10px;\r\n}\r\n\r\nhtml.dark .ee-lg-studio-tabs {\r\n  background: rgba(255, 255, 255, 0.10);\r\n}\r\n\r\n.ee-lg-studio-tab {\r\n  border: 0;\r\n  background: transparent;\r\n  color: inherit;\r\n  font-size: 12.5px;\r\n  font-weight: 600;\r\n  padding: 6px 14px;\r\n  border-radius: 999px;\r\n  cursor: pointer;\r\n}\r\n\r\n.ee-lg-studio-tab[aria-selected="true"] {\r\n  background: rgba(15, 23, 32, 0.88);\r\n  color: #ffffff;\r\n}\r\n\r\nhtml.dark .ee-lg-studio-tab[aria-selected="true"] {\r\n  background: rgba(255, 255, 255, 0.92);\r\n  color: #101418;\r\n}\r\n\r\n.ee-lg-advanced {\r\n  margin-top: 8px;\r\n  border-top: 1px dashed rgba(15, 23, 32, 0.14);\r\n  padding-top: 8px;\r\n}\r\n\r\nhtml.dark .ee-lg-advanced {\r\n  border-top-color: rgba(255, 255, 255, 0.16);\r\n}\r\n\r\n.ee-lg-advanced > summary {\r\n  cursor: pointer;\r\n  font-size: 12px;\r\n  font-weight: 600;\r\n  opacity: 0.72;\r\n  user-select: none;\r\n  margin-bottom: 8px;\r\n}\r\n\r\n.ee-lg-advanced > summary:hover {\r\n  opacity: 1;\r\n}\r\n\r\n.ee-lg-slider-wrap {\r\n  display: flex;\r\n  align-items: center;\r\n  gap: 10px;\r\n  flex: 1 1 240px;\r\n  min-height: 36px;\r\n  padding: 0 12px;\r\n  border-radius: 999px;\r\n  background: rgba(22, 26, 30, 0.07);\r\n}\r\n\r\nhtml.dark .ee-lg-slider-wrap {\r\n  background: rgba(255, 255, 255, 0.09);\r\n}\r\n\r\n.ee-lg-slider-hint {\r\n  font-size: 11.5px;\r\n  opacity: 0.68;\r\n  white-space: nowrap;\r\n}\r\n\r\n.ee-lg-slider {\r\n  flex: 1 1 auto;\r\n  height: 4px;\r\n  accent-color: var(--color-focus, #557B79);\r\n  cursor: pointer;\r\n}\r\n\r\n.ee-lg-slider-value {\r\n  min-width: 38px;\r\n  text-align: right;\r\n  font-size: 12px;\r\n  font-weight: 600;\r\n  font-variant-numeric: tabular-nums;\r\n}\r\n\r\n.ee-lg-bg-status {\r\n  font-size: 12px;\r\n  opacity: 0.72;\r\n  margin-right: 6px;\r\n}\r\n\r\n/* ==========================================================================\r\n * Custom Background Import Window ("\u5BFC\u5165\u80CC\u666F\u56FE\u7247")\r\n * ========================================================================== */\r\n\r\n.ee-lg-bg-dialog {\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 14px;\r\n  color: var(--color-ink, #161A1E);\r\n  font-family: var(--ee-lg-font-sans);\r\n}\r\n\r\n.ee-lg-dropzone {\r\n  position: relative;\r\n  min-height: 176px;\r\n  border-radius: 20px;\r\n  border: 1.5px dashed rgba(22, 26, 30, 0.24);\r\n  background: rgba(22, 26, 30, 0.04);\r\n  display: flex;\r\n  align-items: center;\r\n  justify-content: center;\r\n  padding: 20px;\r\n  text-align: center;\r\n  cursor: pointer;\r\n  overflow: hidden;\r\n  transition: border-color 160ms ease, background-color 160ms ease;\r\n}\r\n\r\nhtml.dark .ee-lg-dropzone {\r\n  border-color: rgba(255, 255, 255, 0.24);\r\n  background: rgba(255, 255, 255, 0.05);\r\n}\r\n\r\n.ee-lg-dropzone:hover,\r\n.ee-lg-dropzone.is-dragover {\r\n  border-color: var(--color-focus, #557B79);\r\n  background: rgba(85, 123, 121, 0.09);\r\n}\r\n\r\n.ee-lg-file-input {\r\n  position: absolute;\r\n  width: 1px;\r\n  height: 1px;\r\n  opacity: 0;\r\n  pointer-events: none;\r\n}\r\n\r\n.ee-lg-dropzone__preview {\r\n  position: absolute;\r\n  inset: 0;\r\n  opacity: 0;\r\n  transition: opacity 200ms ease;\r\n  pointer-events: none;\r\n}\r\n\r\n.ee-lg-dropzone__img {\r\n  width: 100%;\r\n  height: 100%;\r\n  display: block;\r\n  object-fit: cover;\r\n}\r\n\r\n.ee-lg-dropzone__preview.is-visible {\r\n  opacity: 0.42;\r\n}\r\n\r\n.ee-lg-dropzone__prompt {\r\n  position: relative;\r\n  z-index: 1;\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 6px;\r\n  padding: 10px 16px;\r\n  border-radius: 14px;\r\n  background: rgba(255, 255, 255, 0.78);\r\n  backdrop-filter: blur(8px);\r\n}\r\n\r\nhtml.dark .ee-lg-dropzone__prompt {\r\n  background: rgba(18, 22, 27, 0.78);\r\n}\r\n\r\n.ee-lg-dropzone__title {\r\n  font-size: 13.5px;\r\n  font-weight: 600;\r\n}\r\n\r\n.ee-lg-dropzone__hint {\r\n  font-size: 12px;\r\n  opacity: 0.72;\r\n}\r\n\r\n.ee-lg-url-form {\r\n  display: flex;\r\n  gap: 8px;\r\n}\r\n\r\n.ee-lg-url-input {\r\n  flex: 1 1 auto;\r\n  min-height: 40px;\r\n  padding: 0 14px;\r\n  border-radius: 999px;\r\n  border: 1px solid rgba(22, 26, 30, 0.16);\r\n  background: rgba(255, 255, 255, 0.78);\r\n  color: inherit;\r\n  font-size: 13px;\r\n}\r\n\r\nhtml.dark .ee-lg-url-input {\r\n  border-color: rgba(255, 255, 255, 0.18);\r\n  background: rgba(255, 255, 255, 0.08);\r\n}\r\n\r\n.ee-lg-btn-solid {\r\n  min-height: 36px;\r\n  padding: 0 16px;\r\n  border: 0;\r\n  border-radius: 999px;\r\n  background: #1B2026;\r\n  color: #FFFFFF;\r\n  font-size: 12.5px;\r\n  font-weight: 600;\r\n  cursor: pointer;\r\n}\r\n\r\nhtml.dark .ee-lg-btn-solid {\r\n  background: #EDF1F5;\r\n  color: #12161A;\r\n}\r\n\r\n.ee-lg-btn-ghost {\r\n  min-height: 34px;\r\n  padding: 0 14px;\r\n  border-radius: 999px;\r\n  border: 1px solid rgba(22, 26, 30, 0.18);\r\n  background: transparent;\r\n  color: inherit;\r\n  font-size: 12.5px;\r\n  font-weight: 500;\r\n  cursor: pointer;\r\n}\r\n\r\nhtml.dark .ee-lg-btn-ghost {\r\n  border-color: rgba(255, 255, 255, 0.20);\r\n}\r\n\r\n.ee-lg-btn-ghost:disabled {\r\n  opacity: 0.42;\r\n  cursor: not-allowed;\r\n}\r\n\r\n.ee-lg-bg-error {\r\n  margin: 0;\r\n  font-size: 12.5px;\r\n  color: #C93545;\r\n}\r\n\r\nhtml.dark .ee-lg-bg-error {\r\n  color: #FF8A96;\r\n}\r\n\r\n.ee-lg-stage {\r\n  position: relative;\r\n  min-height: 268px;\r\n  border-radius: 22px;\r\n  overflow: hidden;\r\n  padding: 20px;\r\n  display: flex;\r\n  flex-direction: column;\r\n  justify-content: space-between;\r\n  gap: 16px;\r\n  border: 1px solid rgba(255, 255, 255, 0.34);\r\n}\r\n\r\n.ee-lg-stage__backdrop {\r\n  position: absolute;\r\n  inset: 0;\r\n  pointer-events: none;\r\n}\r\n\r\n/* Monochrome architectural optical grid to prove pure geometric glass refraction */\r\n.ee-lg-stage[data-scene="dark"] {\r\n  background: linear-gradient(180deg, #12171C 0%, #1F262E 52%, #0E1216 100%);\r\n  color: #FFFFFF;\r\n}\r\n\r\n.ee-lg-stage[data-scene="dark"] .ee-lg-stage__backdrop {\r\n  background-image:\r\n    radial-gradient(circle at 26% 32%, rgba(255, 255, 255, 0.22), transparent 36%),\r\n    radial-gradient(circle at 74% 64%, rgba(235, 230, 218, 0.16), transparent 40%),\r\n    linear-gradient(to right, rgba(255, 255, 255, 0.22) 1px, transparent 1px),\r\n    linear-gradient(to bottom, rgba(255, 255, 255, 0.22) 1px, transparent 1px);\r\n  background-size: auto, auto, 22px 22px, 22px 22px;\r\n}\r\n\r\n.ee-lg-stage[data-scene="light"] {\r\n  background: linear-gradient(180deg, #CBD3DA 0%, #E1E6EA 52%, #B8C2CA 100%);\r\n  color: #161A1E;\r\n}\r\n\r\n.ee-lg-stage[data-scene="light"] .ee-lg-stage__backdrop {\r\n  background-image:\r\n    radial-gradient(circle at 24% 28%, rgba(255, 255, 255, 0.56), transparent 42%),\r\n    linear-gradient(to right, rgba(22, 28, 34, 0.20) 1px, transparent 1px),\r\n    linear-gradient(to bottom, rgba(22, 28, 34, 0.20) 1px, transparent 1px);\r\n  background-size: auto, 22px 22px, 22px 22px;\r\n}\r\n\r\n.ee-lg-stage__top,\r\n.ee-lg-stage__dock {\r\n  position: relative;\r\n  z-index: 1;\r\n}\r\n\r\n.ee-lg-stage__top {\r\n  display: flex;\r\n  flex-wrap: wrap;\r\n  align-items: center;\r\n  justify-content: space-between;\r\n  gap: 12px;\r\n}\r\n\r\n.ee-lg-demo-search {\r\n  display: flex;\r\n  align-items: center;\r\n  gap: 8px;\r\n  flex: 1 1 220px;\r\n  max-width: 340px;\r\n  min-height: 44px;\r\n  padding: 0 14px;\r\n  border-radius: 999px;\r\n}\r\n\r\n.ee-lg-demo-search__input {\r\n  width: 100%;\r\n  border: 0;\r\n  outline: none;\r\n  background: transparent;\r\n  color: #161A1E;\r\n  font-size: 13.5px;\r\n}\r\n\r\n.ee-lg-demo-btn {\r\n  min-height: 44px;\r\n  padding: 0 18px;\r\n  font-size: 13.5px;\r\n  font-weight: 500;\r\n  cursor: pointer;\r\n}\r\n\r\n.ee-lg-stage[data-scene="dark"] .ee-lg-demo-btn,\r\n.ee-lg-stage[data-scene="dark"] .ee-lg-demo-bar {\r\n  background-color: rgba(255, 255, 255, 0.11);\r\n  color: #FFFFFF;\r\n}\r\n\r\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-btn,\r\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-bar {\r\n  background-color: rgba(255, 255, 255, 0.36);\r\n  color: #161A1E;\r\n}\r\n\r\n.ee-lg-stage__dock {\r\n  display: flex;\r\n  justify-content: center;\r\n}\r\n\r\n.ee-lg-demo-bar {\r\n  position: relative;\r\n  display: grid;\r\n  grid-template-columns: repeat(4, minmax(68px, 1fr));\r\n  align-items: center;\r\n  height: 58px;\r\n  padding: 4px;\r\n  border-radius: 999px;\r\n  user-select: none;\r\n  touch-action: pan-y;\r\n}\r\n\r\n.ee-lg-demo-bar__thumb {\r\n  position: absolute;\r\n  top: 4px;\r\n  bottom: 4px;\r\n  border-radius: 999px;\r\n  background: rgba(255, 255, 255, 0.24);\r\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.78);\r\n  pointer-events: none;\r\n  transition: left 420ms var(--ee-lg-spring-ease), transform 420ms var(--ee-lg-spring-ease);\r\n}\r\n\r\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-bar__thumb {\r\n  background: rgba(255, 255, 255, 0.64);\r\n}\r\n\r\n.ee-lg-demo-bar__tab {\r\n  position: relative;\r\n  z-index: 1;\r\n  min-height: 44px;\r\n  border: 0;\r\n  border-radius: 999px;\r\n  background: transparent;\r\n  color: inherit;\r\n  font-size: 14px;\r\n  font-weight: 500;\r\n  cursor: pointer;\r\n}\r\n\r\n/* =========================================================================\r\n * bilalgursen/liquid-glass Inspired Architectural Materials & Reading Polish\r\n * ========================================================================= */\r\n\r\n/* 1. Architectural Material Palettes (restrained, zero neon/rainbow gradients) */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="champagne"] {\r\n  --ee-lg-edge-hairline: rgba(120, 96, 62, 0.16);\r\n  --ee-lg-edge-shine: rgba(255, 246, 224, 0.85);\r\n}\r\n\r\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-palette="champagne"],\r\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="dark"][data-ee-lg-palette="champagne"] {\r\n  --ee-lg-edge-hairline: rgba(226, 198, 146, 0.24);\r\n  --ee-lg-edge-shine: rgba(255, 236, 198, 0.42);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="slate"] {\r\n  --ee-lg-edge-hairline: rgba(58, 72, 88, 0.18);\r\n  --ee-lg-edge-shine: rgba(238, 244, 250, 0.84);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="marble"],\r\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-palette]) {\r\n  --ee-lg-edge-hairline: rgba(15, 23, 32, 0.12);\r\n  --ee-lg-edge-shine: rgba(255, 255, 255, 0.90);\r\n}\r\n\r\n/* Three-layer architectural glass edge (hairline + top shine + subtle inner sheen) */\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\r\n  box-shadow:\r\n    inset -1px 0 0 var(--ee-lg-edge-hairline),\r\n    inset 0 1px 0 var(--ee-lg-edge-shine);\r\n}\r\n\r\n/* 2. OLED Pure Black Dark Mode */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] {\r\n  background-color: #000000 !important;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-shell,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-shell {\r\n  background-color: #000000;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-memo-list,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-sidebar,\r\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-memo-list {\r\n  box-shadow:\r\n    inset -1px 0 0 rgba(255, 255, 255, 0.14),\r\n    inset 0 1px 0 rgba(255, 255, 255, 0.22);\r\n}\r\n\r\n/* 3. Reading Width Presets */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-width="focus"] .edgeever-workspace-editor .ProseMirror {\r\n  max-width: 640px;\r\n  margin-inline: auto;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-width="balanced"] .edgeever-workspace-editor .ProseMirror {\r\n  max-width: 780px;\r\n  margin-inline: auto;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-width="wide"] .edgeever-workspace-editor .ProseMirror {\r\n  max-width: 920px;\r\n  margin-inline: auto;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-width="full"] .edgeever-workspace-editor .ProseMirror {\r\n  max-width: none;\r\n}\r\n\r\n/* 4. Local Zero-CDN Typography Presets */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-font="serif"] .edgeever-workspace-editor .ProseMirror {\r\n  font-family: Georgia, "Songti SC", "STSong", "Noto Serif SC", "SimSun", serif;\r\n  letter-spacing: 0.01em;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-font="relaxed"] .edgeever-workspace-editor .ProseMirror {\r\n  line-height: 1.85;\r\n  letter-spacing: 0.02em;\r\n}\r\n\r\n/* 5. Auto-Hide Scrollbars */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *::-webkit-scrollbar {\r\n  width: 6px;\r\n  height: 6px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *::-webkit-scrollbar-thumb {\r\n  background: transparent;\r\n  border-radius: 999px;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *:hover::-webkit-scrollbar-thumb {\r\n  background: rgba(120, 134, 148, 0.36);\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] * {\r\n  scrollbar-width: thin;\r\n  scrollbar-color: transparent transparent;\r\n}\r\n\r\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *:hover {\r\n  scrollbar-color: rgba(120, 134, 148, 0.36) transparent;\r\n}\r\n\r\n/* 6. Minimal Hairline Note List Style */\r\nhtml[data-ee-lg-active="true"][data-ee-lg-list-style="lines"] .edgeever-workspace-memo-list article {\r\n  margin: 0 !important;\r\n  border-radius: 0 !important;\r\n  border: 0 !important;\r\n  border-bottom: 1px solid var(--workspace-divider, rgba(15, 23, 32, 0.08)) !important;\r\n  box-shadow: none !important;\r\n}\r\n\r\n/* 7. Floating Liquid Glass Outline */\r\n.ee-lg-outline {\r\n  position: fixed;\r\n  right: 12px;\r\n  top: 50%;\r\n  transform: translateY(-50%);\r\n  z-index: 32;\r\n  display: flex;\r\n  flex-direction: column;\r\n  align-items: flex-end;\r\n  pointer-events: auto;\r\n}\r\n\r\n.ee-lg-outline__ticks {\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 7px;\r\n  padding: 8px 6px;\r\n  border-radius: 999px;\r\n  background: rgba(255, 255, 255, 0.24);\r\n  border: 1px solid rgba(255, 255, 255, 0.45);\r\n  backdrop-filter: blur(10px);\r\n  -webkit-backdrop-filter: blur(10px);\r\n}\r\n\r\nhtml.dark .ee-lg-outline__ticks {\r\n  background: rgba(14, 18, 22, 0.34);\r\n  border-color: rgba(255, 255, 255, 0.16);\r\n}\r\n\r\n.ee-lg-outline__tick {\r\n  display: block;\r\n  height: 2px;\r\n  width: 14px;\r\n  border-radius: 999px;\r\n  background: rgba(18, 24, 32, 0.36);\r\n  transition: width 160ms ease, background-color 160ms ease;\r\n}\r\n\r\n.ee-lg-outline__tick[data-level="2"] { width: 11px; }\r\n.ee-lg-outline__tick[data-level="3"] { width: 8px; }\r\n.ee-lg-outline__tick[data-level="4"] { width: 6px; }\r\n.ee-lg-outline__tick[data-active="true"] {\r\n  width: 18px;\r\n  background: rgba(15, 23, 32, 0.90);\r\n}\r\n\r\nhtml.dark .ee-lg-outline__tick {\r\n  background: rgba(255, 255, 255, 0.32);\r\n}\r\n\r\nhtml.dark .ee-lg-outline__tick[data-active="true"] {\r\n  background: rgba(255, 255, 255, 0.92);\r\n}\r\n\r\n.ee-lg-outline__menu {\r\n  position: absolute;\r\n  right: 0;\r\n  top: 50%;\r\n  transform: translateY(-50%) translateX(8px);\r\n  opacity: 0;\r\n  pointer-events: none;\r\n  min-width: 190px;\r\n  max-width: 260px;\r\n  max-height: 62vh;\r\n  overflow-y: auto;\r\n  padding: 8px;\r\n  border-radius: 16px;\r\n  background: rgba(255, 255, 255, 0.78);\r\n  border: 1px solid rgba(255, 255, 255, 0.68);\r\n  box-shadow: 0 12px 32px rgba(10, 16, 24, 0.16);\r\n  backdrop-filter: blur(18px) saturate(140%);\r\n  -webkit-backdrop-filter: blur(18px) saturate(140%);\r\n  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);\r\n}\r\n\r\nhtml.dark .ee-lg-outline__menu {\r\n  background: rgba(16, 20, 26, 0.80);\r\n  border-color: rgba(255, 255, 255, 0.16);\r\n  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);\r\n}\r\n\r\n.ee-lg-outline:hover .ee-lg-outline__menu,\r\n.ee-lg-outline:focus-within .ee-lg-outline__menu {\r\n  opacity: 1;\r\n  pointer-events: auto;\r\n  transform: translateY(-50%) translateX(0);\r\n}\r\n\r\n.ee-lg-outline__item {\r\n  display: block;\r\n  width: 100%;\r\n  text-align: left;\r\n  border: 0;\r\n  background: transparent;\r\n  color: inherit;\r\n  font-size: 12px;\r\n  line-height: 1.4;\r\n  padding: 5px 8px;\r\n  border-radius: 8px;\r\n  cursor: pointer;\r\n  white-space: nowrap;\r\n  overflow: hidden;\r\n  text-overflow: ellipsis;\r\n  opacity: 0.78;\r\n}\r\n\r\n.ee-lg-outline__item[data-level="2"] { padding-left: 16px; }\r\n.ee-lg-outline__item[data-level="3"] { padding-left: 24px; }\r\n.ee-lg-outline__item[data-level="4"] { padding-left: 32px; }\r\n.ee-lg-outline__item:hover,\r\n.ee-lg-outline__item[data-active="true"] {\r\n  opacity: 1;\r\n  background: rgba(15, 23, 32, 0.08);\r\n  font-weight: 600;\r\n}\r\n\r\nhtml.dark .ee-lg-outline__item:hover,\r\nhtml.dark .ee-lg-outline__item[data-active="true"] {\r\n  background: rgba(255, 255, 255, 0.12);\r\n}\r\n\r\n/* 8. Reading Progress Shimmer Bar & Time Pill */\r\n.ee-lg-progress-bar {\r\n  position: fixed;\r\n  top: 0;\r\n  left: 0;\r\n  right: 0;\r\n  height: 2px;\r\n  transform-origin: left center;\r\n  transform: scaleX(0);\r\n  pointer-events: none;\r\n  z-index: 40;\r\n  background: linear-gradient(90deg, rgba(120, 140, 160, 0.45), rgba(15, 23, 32, 0.78));\r\n  transition: transform 80ms linear;\r\n}\r\n\r\nhtml.dark .ee-lg-progress-bar {\r\n  background: linear-gradient(90deg, rgba(200, 216, 232, 0.35), rgba(255, 255, 255, 0.90));\r\n}\r\n\r\n.ee-lg-progress-pill {\r\n  position: fixed;\r\n  right: 14px;\r\n  bottom: 14px;\r\n  z-index: 32;\r\n  padding: 5px 11px;\r\n  border-radius: 999px;\r\n  font-size: 11.5px;\r\n  font-weight: 600;\r\n  font-variant-numeric: tabular-nums;\r\n  pointer-events: none;\r\n  color: rgb(20, 26, 32);\r\n  background: rgba(255, 255, 255, 0.72);\r\n  border: 1px solid rgba(255, 255, 255, 0.65);\r\n  box-shadow: 0 6px 20px rgba(10, 16, 24, 0.12);\r\n  backdrop-filter: blur(14px);\r\n  -webkit-backdrop-filter: blur(14px);\r\n}\r\n\r\nhtml.dark .ee-lg-progress-pill {\r\n  color: rgba(244, 248, 252, 0.92);\r\n  background: rgba(16, 20, 26, 0.72);\r\n  border-color: rgba(255, 255, 255, 0.16);\r\n}\r\n' : "";
  if (!css) return null;
  let styleEl = document.getElementById(FALLBACK_STYLE_ID);
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = FALLBACK_STYLE_ID;
    styleEl.dataset.eeLgFallbackStyle = "true";
    (document.head ?? document.documentElement).appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
  return styleEl;
}
async function loadSettings(context) {
  const [
    surfaceMode,
    refractionStrength,
    rainEffect,
    glassClarity,
    glassOpacity,
    opticalScan,
    desktopWindowMaterial,
    desktopMaterialMode,
    appearanceMode,
    materialPalette,
    oledDark,
    readingWidth,
    fontPreset,
    autoHideScrollbar,
    memoListStyle,
    floatingOutline,
    readingProgress
  ] = await Promise.all([
    context.settings.get("surface_mode").catch(() => null),
    context.settings.get("refraction_strength").catch(() => null),
    context.settings.get("rain_effect").catch(() => null),
    context.settings.get("glass_clarity").catch(() => null),
    context.settings.get("glass_opacity").catch(() => null),
    context.settings.get("optical_scan").catch(() => null),
    context.settings.get("desktop_window_material").catch(() => null),
    context.settings.get("desktop_material_mode").catch(() => null),
    context.settings.get("appearance_mode").catch(() => null),
    context.settings.get("material_palette").catch(() => null),
    context.settings.get("oled_dark").catch(() => null),
    context.settings.get("reading_width").catch(() => null),
    context.settings.get("font_preset").catch(() => null),
    context.settings.get("auto_hide_scrollbar").catch(() => null),
    context.settings.get("memo_list_style").catch(() => null),
    context.settings.get("floating_outline").catch(() => null),
    context.settings.get("reading_progress").catch(() => null)
  ]);
  const resolvedClarity = glassClarity === "ultra-clear" || glassClarity === "crystal" || glassClarity === "balanced" ? glassClarity : DEFAULT_SETTINGS.glassClarity;
  const resolvedOpacity = parseGlassOpacity(
    glassOpacity,
    CLARITY_OPACITY_PRESETS[resolvedClarity]
  );
  const resolvedMaterialMode = desktopMaterialMode === "mica" || desktopMaterialMode === "glass" || desktopMaterialMode === "none" ? desktopMaterialMode : desktopWindowMaterial === false ? "none" : DEFAULT_SETTINGS.desktopMaterialMode;
  return {
    surfaceMode: surfaceMode === "clear" || surfaceMode === "frosted" ? surfaceMode : DEFAULT_SETTINGS.surfaceMode,
    refractionStrength: refractionStrength === "subtle" || refractionStrength === "balanced" || refractionStrength === "pronounced" ? refractionStrength : DEFAULT_SETTINGS.refractionStrength,
    rainEffect: typeof rainEffect === "boolean" ? rainEffect : DEFAULT_SETTINGS.rainEffect,
    glassClarity: resolvedClarity,
    glassOpacity: resolvedOpacity,
    opticalScan: typeof opticalScan === "boolean" ? opticalScan : DEFAULT_SETTINGS.opticalScan,
    desktopWindowMaterial: resolvedMaterialMode !== "none",
    desktopMaterialMode: resolvedMaterialMode,
    appearanceMode: appearanceMode === "auto" || appearanceMode === "light" || appearanceMode === "dark" ? appearanceMode : DEFAULT_SETTINGS.appearanceMode,
    materialPalette: materialPalette === "marble" || materialPalette === "champagne" || materialPalette === "slate" ? materialPalette : DEFAULT_SETTINGS.materialPalette,
    oledDark: typeof oledDark === "boolean" ? oledDark : DEFAULT_SETTINGS.oledDark,
    readingWidth: readingWidth === "focus" || readingWidth === "balanced" || readingWidth === "wide" || readingWidth === "full" ? readingWidth : DEFAULT_SETTINGS.readingWidth,
    fontPreset: fontPreset === "system" || fontPreset === "serif" || fontPreset === "relaxed" ? fontPreset : DEFAULT_SETTINGS.fontPreset,
    autoHideScrollbar: typeof autoHideScrollbar === "boolean" ? autoHideScrollbar : DEFAULT_SETTINGS.autoHideScrollbar,
    memoListStyle: memoListStyle === "cards" || memoListStyle === "lines" ? memoListStyle : DEFAULT_SETTINGS.memoListStyle,
    floatingOutline: typeof floatingOutline === "boolean" ? floatingOutline : DEFAULT_SETTINGS.floatingOutline,
    readingProgress: typeof readingProgress === "boolean" ? readingProgress : DEFAULT_SETTINGS.readingProgress
  };
}
var activeDispose = null;
var plugin = {
  async activate(context) {
    if (activeDispose) {
      activeDispose();
      activeDispose = null;
    }
    const fallbackStyleEl = ensureFallbackStyles(PLUGIN_ID);
    let [settings, customBg] = await Promise.all([
      loadSettings(context),
      loadCustomBackground(context)
    ]);
    let env = readEnvironmentState();
    const bgLayer = new CustomBackgroundLayer(document, customBg);
    bgLayer.start();
    const scanCtrl = new OpticalScanController(document, settings.opticalScan, env.reducedMotion);
    const rainEffectCtrl = new CodropsRainEffect(document, settings.rainEffect, env.reducedMotion);
    if (settings.rainEffect) {
      rainEffectCtrl.start();
    }
    rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
    const enhancer = new EdgeEverGlassEnhancer(document, settings, env, (overlayEl) => {
      if (settings.opticalScan) scanCtrl.triggerOnElement(overlayEl);
    });
    enhancer.start();
    const readingEnhancer = new ReadingEnhancer(
      document,
      settings.floatingOutline,
      settings.readingProgress
    );
    readingEnhancer.start();
    let desktopMaterialApplied = null;
    let cachedSupportsMaterial = null;
    let matReqSeq = 0;
    let lastReassertTs = 0;
    const syncDesktopWindowMaterial = async (force = false) => {
      if (!context.ui.window) return;
      if (cachedSupportsMaterial === false) return;
      const desired = env.reducedTransparency ? "none" : settings.desktopMaterialMode;
      if (!force && desktopMaterialApplied === desired) return;
      const reqSeq = ++matReqSeq;
      try {
        if (cachedSupportsMaterial === null) {
          const caps = await context.ui.window.getCapabilities();
          if (reqSeq !== matReqSeq) return;
          cachedSupportsMaterial = Boolean(caps.supportsMaterial);
          if (!cachedSupportsMaterial) return;
        }
        if (desired !== "none") {
          const res = await context.ui.window.setMaterial({
            material: desired,
            transparentBackground: true
          });
          if (reqSeq === matReqSeq) desktopMaterialApplied = res.applied ? desired : "none";
        } else {
          await context.ui.window.setMaterial({ material: "none", transparentBackground: false });
          if (reqSeq === matReqSeq) desktopMaterialApplied = "none";
        }
      } catch {
      }
    };
    void syncDesktopWindowMaterial(true);
    const uiSubscribers = /* @__PURE__ */ new Set();
    const notifyUi = () => {
      for (const fn of uiSubscribers) {
        try {
          fn();
        } catch {
        }
      }
    };
    const applyAll = () => {
      bgLayer.update(customBg);
      rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      rainEffectCtrl.update(settings.rainEffect, env.reducedMotion);
      enhancer.update(settings, env);
      readingEnhancer.update(settings.floatingOutline, settings.readingProgress);
      scanCtrl.update(settings.opticalScan, env.reducedMotion);
      notifyUi();
      void syncDesktopWindowMaterial();
    };
    const applyBackground = (next) => {
      customBg = next;
      bgLayer.update(customBg);
      rainEffectCtrl.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      notifyUi();
    };
    let settingsLoadSeq = 0;
    let internalSettingWrites = 0;
    const patchSettings = async (patch) => {
      const mapping = [
        ["surfaceMode", "surface_mode"],
        ["refractionStrength", "refraction_strength"],
        ["rainEffect", "rain_effect"],
        ["glassClarity", "glass_clarity"],
        ["glassOpacity", "glass_opacity"],
        ["opticalScan", "optical_scan"],
        ["desktopWindowMaterial", "desktop_window_material"],
        ["desktopMaterialMode", "desktop_material_mode"],
        ["appearanceMode", "appearance_mode"],
        ["materialPalette", "material_palette"],
        ["oledDark", "oled_dark"],
        ["readingWidth", "reading_width"],
        ["fontPreset", "font_preset"],
        ["autoHideScrollbar", "auto_hide_scrollbar"],
        ["memoListStyle", "memo_list_style"],
        ["floatingOutline", "floating_outline"],
        ["readingProgress", "reading_progress"]
      ];
      settingsLoadSeq++;
      settings = { ...settings, ...patch };
      applyAll();
      internalSettingWrites++;
      try {
        for (const [prop, key] of mapping) {
          if (patch[prop] !== void 0) {
            await context.settings.set(key, patch[prop]);
          }
        }
      } finally {
        internalSettingWrites = Math.max(0, internalSettingWrites - 1);
      }
    };
    const unwatchEnv = watchEnvironment((nextEnv) => {
      env = nextEnv;
      applyAll();
    });
    const unwatchSettings = context.events.on("settings.changed", ({ key }) => {
      if (internalSettingWrites > 0) return;
      const seq = ++settingsLoadSeq;
      const prevOpacity = settings.glassOpacity;
      const prevClarity = settings.glassClarity;
      void loadSettings(context).then(async (next) => {
        if (seq !== settingsLoadSeq) return;
        if (key === "glass_clarity" && next.glassClarity !== prevClarity) {
          const presetVal = CLARITY_OPACITY_PRESETS[next.glassClarity];
          next.glassOpacity = presetVal;
          internalSettingWrites++;
          try {
            await context.settings.set("glass_opacity", presetVal);
          } finally {
            internalSettingWrites = Math.max(0, internalSettingWrites - 1);
          }
        } else if (key !== "glass_opacity") {
          next.glassOpacity = prevOpacity;
        }
        if (seq !== settingsLoadSeq) return;
        settings = next;
        applyAll();
      });
    });
    let isReasserting = false;
    const reassertTransparency = (forceDesktopMaterial = false) => {
      if (isReasserting) return;
      const now = Date.now();
      if (forceDesktopMaterial && now - lastReassertTs < 250) return;
      if (forceDesktopMaterial) lastReassertTs = now;
      isReasserting = true;
      try {
        bgLayer.reassert();
        enhancer.reassert();
        rainEffectCtrl.resume();
        if (forceDesktopMaterial) {
          const html = document.documentElement;
          const shouldHaveNativeTransparent = settings.desktopMaterialMode !== "none" && !env.reducedTransparency;
          const alreadyTransparent = html.getAttribute("data-edgeever-window-transparent") === "true";
          if (shouldHaveNativeTransparent && !alreadyTransparent) {
            void syncDesktopWindowMaterial(true);
          }
        }
      } finally {
        isReasserting = false;
      }
    };
    const unwatchTheme = context.events.on("theme.changed", () => {
      applyAll();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => reassertTransparency(false));
      }
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reassertTransparency(true);
      }
    };
    const onWindowFocus = () => reassertTransparency(true);
    const onPageShow = () => reassertTransparency(true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onWindowFocus);
      window.addEventListener("pageshow", onPageShow);
    }
    let lastIsDark = document.documentElement.classList.contains("dark");
    const darkObserver = typeof MutationObserver !== "undefined" ? new MutationObserver((records) => {
      if (isReasserting) return;
      const html = document.documentElement;
      const classChanged = records.some((r) => r.attributeName === "class");
      if (classChanged) {
        const nextIsDark = html.classList.contains("dark");
        if (nextIsDark !== lastIsDark) {
          lastIsDark = nextIsDark;
          applyAll();
        }
        return;
      }
      const curCanvas = html.style.getPropertyValue("--workspace-canvas").trim();
      if (curCanvas !== "transparent") {
        reassertTransparency(false);
      }
    }) : null;
    darkObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"]
    });
    const disposeBgPanel = context.ui.panels.register({
      id: BACKGROUND_PANEL_ID,
      title: "\u5BFC\u5165\u80CC\u666F\u56FE\u7247",
      purpose: "workflow",
      presentation: "dialog",
      mount(container) {
        return mountBackgroundImportDialog(container, {
          context,
          getBackground: () => customBg,
          onPreviewBackground: (next) => applyBackground(next),
          onUpdateBackground: async (next) => {
            const prev = customBg;
            await saveCustomBackground(context, next);
            if (prev.src !== next.src || prev.fit !== next.fit || prev.dim !== next.dim || prev.fileName !== next.fileName) {
              applyBackground(next);
            }
          }
        });
      }
    });
    const disposePanel = context.ui.panels.register({
      id: INSPECTOR_PANEL_ID,
      title: "\u6DB2\u6001\u73BB\u7483 \xB7 \u5149\u5B66\u5DE5\u574A",
      purpose: "preview",
      presentation: "dialog",
      mount(container) {
        return mountOpticalInspector(container, {
          context,
          enhancer,
          getSettings: () => settings,
          getBackground: () => customBg,
          onPatchSettings: patchSettings,
          onPreviewOpacity: (opacity) => {
            settings = { ...settings, glassOpacity: clamp(Math.round(opacity), 0, 85) };
            enhancer.update(settings, env);
          },
          onOpenBackgroundWindow: () => {
            void context.ui.panels.open(BACKGROUND_PANEL_ID);
          },
          onPreviewBackground: (next) => applyBackground(next),
          onUpdateBackground: async (next) => {
            await saveCustomBackground(context, next);
            applyBackground(next);
          },
          onTriggerScan: (el) => {
            scanCtrl.update(true, env.reducedMotion);
            scanCtrl.triggerOnElement(el);
          },
          subscribe: (fn) => {
            uiSubscribers.add(fn);
            return () => uiSubscribers.delete(fn);
          }
        });
      }
    });
    const disposeBgCmd = context.commands.register({
      id: "open-background-import",
      title: "\u5BFC\u5165 / \u7BA1\u7406\u80CC\u666F\u56FE\u7247",
      run: () => context.ui.panels.open(BACKGROUND_PANEL_ID)
    });
    const disposeInspectorCmd = context.commands.register({
      id: "open-optical-inspector",
      title: "\u6253\u5F00\u6DB2\u6001\u73BB\u7483\u5149\u5B66\u5DE5\u574A",
      run: () => context.ui.panels.open(INSPECTOR_PANEL_ID)
    });
    const disposeToggleRainCmd = context.commands.register({
      id: "toggle-rain-effect",
      title: "\u5F00/\u5173\u73BB\u7483\u96E8\u6EF4\u7279\u6548",
      run: async () => {
        const next = !settings.rainEffect;
        await patchSettings({ rainEffect: next });
        context.ui.showNotice(next ? "\u5DF2\u5F00\u542F\u73BB\u7483\u96E8\u6EF4\u7279\u6548" : "\u5DF2\u5173\u95ED\u73BB\u7483\u96E8\u6EF4\u7279\u6548");
      }
    });
    let disposeSidebarItem = null;
    try {
      const reg = context.ui.sidebar?.registerItem?.({
        id: "liquid-glass-studio",
        label: "\u6DB2\u6001\u73BB\u7483",
        icon: "sparkles",
        onClick: () => context.ui.panels.open(INSPECTOR_PANEL_ID)
      });
      if (typeof reg === "function") {
        disposeSidebarItem = reg;
      } else if (reg && typeof reg.dispose === "function") {
        disposeSidebarItem = () => reg.dispose?.();
      }
    } catch {
    }
    const cleanup = () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onWindowFocus);
        window.removeEventListener("pageshow", onPageShow);
      }
      uiSubscribers.clear();
      disposeSidebarItem?.();
      darkObserver?.disconnect();
      unwatchEnv();
      unwatchSettings();
      unwatchTheme();
      disposeBgPanel();
      disposePanel();
      disposeBgCmd();
      disposeInspectorCmd();
      disposeToggleRainCmd();
      scanCtrl.dispose();
      readingEnhancer.dispose();
      enhancer.dispose();
      rainEffectCtrl.dispose();
      bgLayer.dispose();
      fallbackStyleEl?.remove();
      if (desktopMaterialApplied && desktopMaterialApplied !== "none" && context.ui.window) {
        void context.ui.window.setMaterial({ material: "none", transparentBackground: false }).catch(() => void 0);
        desktopMaterialApplied = "none";
      }
      if (activeDispose === cleanup) activeDispose = null;
    };
    activeDispose = cleanup;
    return cleanup;
  },
  deactivate() {
    if (activeDispose) {
      activeDispose();
      activeDispose = null;
    }
  }
};
var index_default = plugin;
export {
  index_default as default
};

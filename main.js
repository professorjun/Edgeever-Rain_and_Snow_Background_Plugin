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
            \u652F\u6301\u672C\u5730\u4E0A\u4F20/\u62D6\u62FD\u56FE\u7247\u6216\u7C98\u8D34\u56FE\u7247\u94FE\u63A5\u3002\u672A\u5BFC\u5165\u65F6\u4FDD\u6301\u5E72\u51C0\u7D20\u5E95\uFF0C\u5BFC\u5165\u540E\u81EA\u52A8\u4E0E\u900F\u660E\u73BB\u7483\u548C 3D \u96EA\u666F/\u96E8\u7A97\u8054\u52A8\u3002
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
            "#edgeever-liquid-glass-scan, #edgeever-liquid-glass-raindrop-merge, #edgeever-liquid-glass-rain-window, #edgeever-liquid-glass-custom-bg"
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
    setAttr("data-ee-lg-weather", this.settings.weatherMode);
    setAttr("data-ee-lg-clarity", this.settings.glassClarity);
    setAttr("data-ee-lg-opacity", String(clamp(Math.round(this.settings.glassOpacity), 0, 85)));
    setAttr("data-ee-lg-rain", this.settings.rainIntensity);
    setAttr("data-ee-lg-fog", this.settings.windowFog);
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
      "data-ee-lg-weather",
      "data-ee-lg-clarity",
      "data-ee-lg-opacity",
      "data-ee-lg-rain",
      "data-ee-lg-fog",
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
  weatherMode: "snow",
  rainIntensity: "medium",
  glassClarity: "crystal",
  glassOpacity: 24,
  windowFog: "medium",
  opticalScan: false,
  desktopWindowMaterial: true,
  desktopMaterialMode: "mica",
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
  { id: "window", label: "\u96E8\u7A97" }
];
var WEATHER_OPTIONS = [
  { value: "snow", label: "3D \u666F\u6DF1\u96EA\u666F" },
  { value: "rain", label: "\u771F\u5B9E\u96E8\u7A97" },
  { value: "merge", label: "\u6C34\u73E0\u878D\u5408" },
  { value: "dry", label: "\u5E72\u71E5\u73BB\u7483" }
];
var RAIN_OPTIONS = [
  { value: "off", label: "\u6682\u505C" },
  { value: "light", label: "\u8F7B\u67D4" },
  { value: "medium", label: "\u81EA\u7136" },
  { value: "heavy", label: "\u6D53\u90C1" }
];
var FOG_OPTIONS = [
  { value: "low", label: "\u5FAE\u96FE" },
  { value: "medium", label: "\u81EA\u7136\u51DD\u96FE" },
  { value: "high", label: "\u6D53\u90C1\u96E8\u96FE" }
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
          <h2 class="ee-lg-inspector__title">\u6DB2\u6001\u73BB\u7483 \xB7 \u96E8\u96EA\u7A97\u5149\u5B66\u5DE5\u574A</h2>
          <p class="ee-lg-inspector__subtitle">
            \u4E00\u952E\u5207\u6362\u300C3D \u666F\u6DF1\u96EA\u666F / \u771F\u5B9E\u96E8\u7A97 / \u6C34\u73E0\u878D\u5408 / \u5E72\u71E5\u73BB\u7483\u300D\uFF0C\u5E76\u7528 0% \u5168\u900F\u660E\u6ED1\u6761\u5B9E\u65F6\u5FAE\u8C03\u73BB\u7483\u8D28\u611F\u3002
          </p>
        </div>
        <div class="ee-lg-inspector__badges" data-role="badges"></div>
      </header>

      <div class="ee-lg-studio-tabs" role="tablist" aria-label="\u6DB2\u6001\u73BB\u7483\u8BBE\u7F6E\u5206\u9875">
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="appearance" aria-selected="true">\u5916\u89C2\u4E0E\u96E8\u96EA</button>
        <button type="button" role="tab" class="ee-lg-studio-tab" data-studio-tab="background" aria-selected="false">\u80CC\u666F\u56FE\u7247</button>
      </div>

      <div data-studio-pane="appearance">
      <div class="ee-lg-inspector__toolbar">
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">\u5929\u6C14\u6A21\u5F0F</span>
          <div class="ee-lg-seg" role="group" aria-label="\u73BB\u7483\u5929\u6C14\u6A21\u5F0F">
            ${WEATHER_OPTIONS.map(
    (o) => `<button type="button" class="ee-lg-seg__btn" data-weather-pick="${o.value}">${o.label}</button>`
  ).join("")}
          </div>
          <span class="ee-lg-control-label">\u96E8\u96EA\u5BC6\u5EA6</span>
          <div class="ee-lg-seg" role="group" aria-label="\u96E8\u96EA\u5BC6\u5EA6">
            ${RAIN_OPTIONS.map(
    (o) => `<button type="button" class="ee-lg-seg__btn" data-rain-pick="${o.value}">${o.label}</button>`
  ).join("")}
          </div>
        </div>

        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">\u81EA\u5B9A\u4E49\u80CC\u666F</span>
          <button type="button" class="ee-lg-btn-solid" data-action="open-bg-window">
            \u5207\u6362\u81F3\u80CC\u666F\u56FE\u7247\u2026
          </button>
          <span class="ee-lg-slider-hint" data-role="bg-status"></span>
          <span class="ee-lg-control-label">\u73BB\u7483\u51DD\u96FE</span>
          <div class="ee-lg-seg" role="group" aria-label="\u73BB\u7483\u51DD\u96FE\u6D53\u5EA6">
            ${FOG_OPTIONS.map(
    (o) => `<button type="button" class="ee-lg-seg__btn" data-fog-pick="${o.value}">${o.label}</button>`
  ).join("")}
          </div>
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
    const weatherTag = current.weatherMode === "snow" ? "3D \u96EA\u666F" : current.weatherMode === "rain" ? "\u771F\u5B9E\u96E8\u7A97" : current.weatherMode === "merge" ? "\u6C34\u73E0\u878D\u5408" : "\u5E72\u71E5\u73BB\u7483";
    badgesEl.innerHTML = `
      <span class="ee-lg-badge">${weatherTag}</span>
      <span class="ee-lg-badge">\u900F\u660E\u5EA6\uFF1A${current.glassOpacity}%</span>
    `;
    stageEl.setAttribute("data-scene", stageTone);
    for (const el of surfaceEls) {
      el.setAttribute("data-ee-lg-override-mode", previewMode);
    }
    container.querySelectorAll("[data-weather-pick]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.weatherPick === current.weatherMode));
    });
    const bg = deps.getBackground();
    const isDry = current.weatherMode === "dry";
    const fogApplies = current.weatherMode === "rain" || current.weatherMode === "merge";
    bgStatusEl.textContent = bg.src ? `\u5DF2\u5BFC\u5165\uFF1A${bg.fileName || "\u81EA\u5B9A\u4E49\u56FE\u7247"}` : fogApplies ? "\u5F53\u524D\u65E0\u80CC\u666F\uFF08\u5BFC\u5165\u56FE\u7247\u540E\u53EF\u4F53\u9A8C\u6298\u5C04\u6548\u679C\uFF09" : "\u5F53\u524D\u65E0\u80CC\u666F\uFF08\u7EAF\u51C0\u7D20\u5E95\uFF09";
    container.querySelectorAll("[data-rain-pick]").forEach((btn) => {
      btn.disabled = isDry;
      btn.setAttribute("aria-disabled", String(isDry));
      btn.setAttribute("aria-pressed", String(btn.dataset.rainPick === current.rainIntensity));
    });
    container.querySelectorAll("[data-fog-pick]").forEach((btn) => {
      btn.disabled = !fogApplies;
      btn.setAttribute("aria-disabled", String(!fogApplies));
      btn.setAttribute("aria-pressed", String(btn.dataset.fogPick === current.windowFog));
    });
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
    if (btn.dataset.weatherPick) {
      void deps.onPatchSettings({ weatherMode: btn.dataset.weatherPick }).then(() => renderState());
      return;
    }
    if (btn.dataset.rainPick) {
      void deps.onPatchSettings({ rainIntensity: btn.dataset.rainPick }).then(() => renderState());
      return;
    }
    if (btn.dataset.fogPick) {
      void deps.onPatchSettings({ windowFog: btn.dataset.fogPick }).then(() => renderState());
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

// src/backdrop-adapt.ts
var GRID = 16;
var MAX_SAMPLE_SIDE = 192;
var smoothstep = (from, to, x) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
function computeLevelsFromRgba(data, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const at = (x, y) => {
    const cx = Math.min(w - 1, Math.max(0, x));
    const cy = Math.min(h - 1, Math.max(0, y));
    const i = (cy * w + cx) * 4;
    return (0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0)) / 255;
  };
  let sum = 0;
  let squares = 0;
  let bright = 0;
  let detail = 0;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const a = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const b = Math.abs(Math.sin(x * 39.3468 + y * 11.135) * 43758.5453) % 1;
      const px = Math.floor((x + a) / GRID * w);
      const py = Math.floor((y + b) / GRID * h);
      const l = at(px, py);
      detail += Math.abs((at(px + 1, py) + at(px + 2, py)) * 0.5 - l) + Math.abs((at(px, py + 1) + at(px, py + 2)) * 0.5 - l);
      sum += l;
      squares += l * l;
      if (l >= 0.6) bright += 1;
    }
  }
  const n = GRID * GRID;
  const luma = sum / n;
  const variance = Math.max(0, squares / n - luma * luma);
  return {
    luma,
    contrast: Math.min(1, 2 * Math.sqrt(variance)),
    bright: bright / n,
    detail: Math.min(1, 2 * detail / n)
  };
}
function sampleImageBackdropLevels(doc, img) {
  try {
    const iw = img.naturalWidth || img.width || 0;
    const ih = img.naturalHeight || img.height || 0;
    if (iw <= 0 || ih <= 0) return null;
    const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(iw, ih));
    const tw = Math.max(2, Math.round(iw * scale));
    const th = Math.max(2, Math.round(ih * scale));
    const canvas = doc.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, tw, th);
    const imgData = ctx.getImageData(0, 0, tw, th);
    return computeLevelsFromRgba(imgData.data, tw, th);
  } catch {
    return null;
  }
}
function computeAdaptiveGlassTuning(levels, isDarkTheme) {
  if (!levels) {
    return {
      useBrightParticles: isDarkTheme ? 1 : 0,
      extraDim: 0
    };
  }
  const useBrightParticles = 1 - smoothstep(0.56, 0.78, levels.luma);
  const busy = smoothstep(0.12, 0.42, levels.detail);
  const extraDim = isDarkTheme ? Math.min(0.32, 0.22 * smoothstep(0.35, 0.8, levels.luma) + 0.14 * busy) : Math.min(0.12, 0.08 * busy);
  return {
    useBrightParticles,
    extraDim
  };
}

// src/rain-glass-gl.ts
var VERTEX_SHADER_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var FRAGMENT_SHADER_SRC = `
precision highp float;

varying vec2 vUv;

uniform sampler2D uTexSharp;
uniform sampler2D uTexFoggy;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRainAmount;
uniform float uFogAmount;
uniform float uDark;
uniform float uHasImage;
uniform float uUseBright;
uniform float uDim;
uniform vec2 uPointer;

vec3 N13(float p) {
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
  return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
  return smoothstep(0.0, b, t) * smoothstep(1.0, b, t);
}

// True hemispherical water-droplet dome height (sharp contact line, crisp spherical curvature)
float domeHeight(float d, float radius) {
  float x = clamp(d / radius, 0.0, 1.0);
  return sqrt(max(0.0, 1.0 - x * x));
}

vec2 DropLayer(vec2 uv, float t) {
  vec2 UV = uv;
  uv.y += t * 0.68;

  vec2 a = vec2(6.0, 1.0);
  vec2 grid = a * 2.0;
  vec2 id = floor(uv * grid);

  float colShift = N(id.x);
  uv.y += colShift;

  id = floor(uv * grid);
  vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
  vec2 st = fract(uv * grid) - vec2(0.5, 0.0);

  // Per-drop radius & safe horizontal clamp so NO drop ever gets sliced by cell edges
  float dropR = 0.30 + 0.09 * fract(n.x * 13.7);
  float maxOffX = max(0.0, 0.46 - dropR);

  // Subtle horizontal meander strictly clamped inside cell boundary
  float baseX = (n.x - 0.5) * 2.0 * maxOffX;
  float yWave = UV.y * 19.0 + n.y * 6.2831;
  float wiggle = sin(yWave + sin(yWave * 1.15) * 0.85);
  float x = clamp(baseX + wiggle * maxOffX * 0.45 * (n.z - 0.5), -maxOffX, maxOffX);

  // Non-uniform fall cadence kept strictly away from top/bottom cell edges (0.14..0.86)
  float ti = fract(t * (0.85 + n.y * 0.35) + n.z);
  float y = 0.14 + Saw(0.84, ti) * 0.72;
  vec2 p = vec2(x, y);

  // Natural teardrop gravity profile: noticeably tapered crown, fuller lower belly, slight organic wobble
  vec2 dp = (st - p) * a.yx;
  float ang = atan(dp.y, dp.x);
  float organic = 1.0 + sin(ang * 3.0 + n.z * 6.2831) * 0.035;
  float crownTaper = 1.0 + smoothstep(-0.34, 0.38, dp.y) * 0.58;
  float d = length(vec2(dp.x * crownTaper, dp.y * 0.74)) * organic;
  float mainDrop = domeHeight(d, dropR);

  // Clean wet wipe trail directly behind the falling drop
  float r = sqrt(smoothstep(1.0, y, st.y));
  float cd = abs(st.x - x);
  float trail = smoothstep(0.18 * r, 0.08 * r * r, cd);
  float trailFront = smoothstep(-0.015, 0.025, st.y - y);
  trail *= trailFront * r * r;

  // Small slightly-elongated residual beads strictly contained inside cell
  float by = UV.y;
  float trail2 = smoothstep(0.16 * r, 0.0, cd);
  float wakeGate = smoothstep(0.0, 0.42, max(0.0, (sin(by * (1.0 - by) * 110.0 + n.x * 12.0) - st.y)) * trail2 * trailFront * n.z);
  float localY = fract(by * 10.0) + (st.y - 0.5);
  float dd = length((st - vec2(x, localY)) * vec2(1.0, 1.42));
  float droplets = domeHeight(dd, 0.22) * (0.20 + 0.80 * wakeGate);

  float m = max(mainDrop, droplets * r * trailFront * 0.80);
  return vec2(m, trail);
}

float StaticDrops(vec2 uv, float t) {
  uv *= 24.0;
  vec2 id = floor(uv);
  uv = fract(uv) - 0.5;
  vec3 n = N13(id.x * 107.45 + id.y * 3543.654);

  // Keep ~35% of cells empty so glass breathes naturally
  float exist = smoothstep(0.30, 0.40, n.z);
  if (exist <= 0.001) return 0.0;

  // Size-dependent gravity sag (larger beads droop taller; smaller ones stay rounder)
  float sizeT = fract(n.x * 17.3);
  float radius = 0.14 + 0.18 * sizeT;
  float stretchY = mix(1.04, 0.78, sizeT);
  float maxOff = max(0.0, 0.46 - radius / min(1.0, stretchY));
  vec2 p = (n.xy - 0.5) * 2.0 * maxOff;

  vec2 q = uv - p;
  float crown = 1.0 + smoothstep(-radius, radius, q.y) * (0.12 + 0.26 * sizeT);
  float ang = atan(q.y, q.x);
  float wobble = 1.0 + sin(ang * 2.0 + n.y * 6.2831) * 0.045 + cos(ang * 3.0 + n.z * 6.2831) * 0.03;
  float d = length(vec2(q.x * crown, q.y * stretchY)) * wobble;

  float fade = Saw(0.04, fract(t + n.z));
  return domeHeight(d, radius) * exist * (0.55 + 0.45 * fract(n.z * 10.0)) * fade;
}

float MicroDrops(vec2 uv, float t) {
  uv *= 52.0;
  vec2 id = floor(uv);
  uv = fract(uv) - 0.5;
  vec3 n = N13(id.x * 213.7 + id.y * 1987.3);
  float exist = smoothstep(0.62, 0.94, n.z);
  if (exist <= 0.001) return 0.0;
  float radius = 0.16 + 0.08 * fract(n.x * 9.7);
  float maxOff = max(0.0, 0.46 - radius);
  vec2 p = (n.xy - 0.5) * 2.0 * maxOff;
  float d = length((uv - p) * vec2(1.0, 1.08));
  float twinkle = 0.78 + 0.22 * sin(t * 0.45 + n.z * 6.2831);
  return domeHeight(d, radius) * exist * twinkle * 0.58;
}

vec2 RainField(vec2 uv, float t, float rainAmount) {
  float micro = MicroDrops(uv, t * 0.14) * (uHasImage > 0.5 ? 0.55 : 0.0) * smoothstep(0.08, 0.85, rainAmount);
  float s = StaticDrops(uv, t * 0.18) * 0.92 * smoothstep(-0.15, 0.88, rainAmount);
  vec2 layer1 = DropLayer(uv * 1.12, t * 0.24) * smoothstep(0.10, 0.82, rainAmount);
  vec2 layer2 = DropLayer(uv * 1.72 + vec2(3.7, 1.9), t * 0.20) * smoothstep(0.30, 0.98, rainAmount);

  float c = max(max(layer1.x, layer2.x), max(s, micro));
  float trail = max(layer1.y, layer2.y);
  return vec2(c, trail);
}

void main() {
  if (uRainAmount <= 0.01) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 aspectUv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  vec2 texUv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 parallax = (uPointer - 0.5) * 0.012;
  vec2 baseUv = clamp(texUv + parallax, 0.004, 0.996);

  // Tight central-difference kernel preserves razor-sharp water droplet reflections
  vec2 c = RainField(aspectUv, uTime, uRainAmount);
  float e = 0.0012;
  float cxp = RainField(aspectUv + vec2(e, 0.0), uTime, uRainAmount).x;
  float cxm = RainField(aspectUv - vec2(e, 0.0), uTime, uRainAmount).x;
  float cyp = RainField(aspectUv + vec2(0.0, e), uTime, uRainAmount).x;
  float cym = RainField(aspectUv - vec2(0.0, e), uTime, uRainAmount).x;
  vec2 normal = vec2(cxp - cxm, cyp - cym) * 0.52;
  float edgeMag = length(normal);

  vec3 N3 = normalize(vec3(normal * 7.8, 1.0));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec2 lightShift = (uPointer - 0.5) * 0.24;
  vec3 keyLight = normalize(vec3(-0.44 + lightShift.x, 0.72 - lightShift.y, 0.54));
  vec3 fillLight = normalize(vec3(0.38, 0.34, 0.86));
  vec3 bottomCaustic = normalize(vec3(0.20, -0.80, 0.56));

  // Crisp optical contact line instead of a wide mushy fade
  float dropMask = smoothstep(0.02, 0.14, c.x);
  float contactRim = smoothstep(0.02, 0.12, c.x) * (1.0 - smoothstep(0.18, 0.42, c.x));
  float specKey = pow(max(dot(N3, keyLight), 0.0), 76.0) * dropMask;
  float specBroad = pow(max(dot(N3, fillLight), 0.0), 18.0) * dropMask * 0.34;
  float causticGlow = pow(max(dot(N3, bottomCaustic), 0.0), 14.0) * dropMask;
  float fresnel = pow(1.0 - max(dot(N3, viewDir), 0.0), 3.0) * dropMask;
  float rimEdge = smoothstep(0.04, 0.26, edgeMag) * dropMask;
  float undersideShade = smoothstep(0.015, 0.16, -normal.y) * dropMask;
  float trailGloss = smoothstep(0.20, 0.88, c.y) * (1.0 - dropMask);

  // Mode A: User imported an image -> crisp high-res lens refraction, prism dispersion & sharp speculars
  if (uHasImage > 0.5) {
    vec2 refractedUv = clamp(baseUv + normal * 0.42, 0.003, 0.997);
    vec2 disp = normal * 0.014 * smoothstep(0.02, 0.18, edgeMag);
    vec4 sharpCenter = texture2D(uTexSharp, refractedUv);
    vec3 refractedSharp = vec3(
      texture2D(uTexSharp, clamp(refractedUv + disp, 0.003, 0.997)).r,
      sharpCenter.g,
      texture2D(uTexSharp, clamp(refractedUv - disp, 0.003, 0.997)).b
    );
    vec4 fogSample = texture2D(uTexFoggy, baseUv);
    float imgAlpha = max(sharpCenter.a, fogSample.a);
    float clearMask = clamp(max(c.y * 0.96, smoothstep(0.02, 0.18, c.x)), 0.0, 1.0);
    // Keep cleared droplets razor sharp; dial back overall mist veil for clarity
    vec3 col = mix(refractedSharp, fogSample.rgb, (uFogAmount * 0.72) * (1.0 - clearMask));
    col *= (1.0 - uDim);
    // Crisp dark contact meniscus + bright lower caustic + pinpoint window specular
    col *= 1.0 - (undersideShade * 0.30 + contactRim * 0.16) * mix(0.75, 1.0, uDark);
    col += vec3(0.95, 0.98, 1.0) * causticGlow * mix(0.32, 0.52, uDark);
    col += vec3(0.90, 0.95, 1.0) * (fresnel * 0.24 + rimEdge * 0.14);
    col += vec3(1.0, 1.0, 1.0) * (specKey * mix(0.95, 1.20, uDark) + specBroad * 0.36);

    float beadAlpha = clamp(
      contactRim * 0.22 + specKey * 0.95 + causticGlow * 0.45 + fresnel * 0.26 + undersideShade * 0.28,
      0.0,
      0.92
    );
    float outAlpha = max(imgAlpha, beadAlpha);
    vec3 outCol = clamp(col, 0.0, 1.0);
    gl_FragColor = vec4(outCol * outAlpha, outAlpha);
    return;
  }

  // Mode B: Bright-field & dark-field volumetric droplet optics (zero harsh sketch outlines)
  // Upper-to-lower hemisphere refraction gradient creates real 3D lens volume even with no backdrop photo.
  float domeTilt = clamp(normal.y * 1.45, -1.0, 1.0);
  float upperShade = smoothstep(0.05, 0.65, domeTilt) * dropMask;
  float lowerGlow = smoothstep(-0.02, -0.60, domeTilt) * dropMask;
  float softContact = smoothstep(0.02, 0.18, c.x) * (1.0 - smoothstep(0.18, 0.52, c.x));
  float softEdgeAa = smoothstep(0.015, 0.12, c.x);

  if (uDark > 0.5) {
    // Dark glass: deep translucent obsidian interior + lower caustic bounce + crisp pinpoint window glint
    float envGrad = smoothstep(-0.55, 0.75, normal.y) * dropMask * 0.16;
    float highlight =
      specKey * 1.15 +
      specBroad * 0.34 +
      causticGlow * 0.48 +
      fresnel * 0.24 +
      lowerGlow * 0.22;
    float shade = undersideShade * 0.36 + softContact * 0.16 + envGrad;
    float trailSheen = trailGloss * 0.05;
    float alpha = clamp((highlight + shade + trailSheen) * softEdgeAa + trailSheen, 0.0, 0.90);
    float hMix = clamp((highlight + trailSheen * 2.0) / max(highlight + shade + trailSheen * 2.0 + 0.001, 0.001), 0.0, 1.0);
    vec3 tint = mix(vec3(0.02, 0.05, 0.10), vec3(0.95, 0.98, 1.0), hMix);
    gl_FragColor = vec4(tint * alpha, alpha);
    return;
  }

  // Light glass: soft cool-blue upper-inner lens tone + bottom-right soft contact shadow + bright white lower caustic
  // Zero harsh black wireframe rings!
  float lightShadow = undersideShade * 0.22 + softContact * 0.10 + upperShade * 0.16;
  float lightBright = specKey * 0.95 + lowerGlow * 0.28 + causticGlow * 0.30;
  float alpha = clamp((lightShadow + lightBright * 0.75) * softEdgeAa, 0.0, 0.58);
  vec3 shadowTone = vec3(0.32, 0.48, 0.66);
  vec3 brightTone = vec3(1.0, 1.0, 1.0);
  float brightMix = clamp(lightBright / max(lightShadow + lightBright + 0.001, 0.001), 0.0, 1.0);
  vec3 tint = mix(shadowTone, brightTone, brightMix);
  gl_FragColor = vec4(tint * alpha, alpha);
}
`;
var SNOW_VERTEX_SHADER_SRC = `
precision highp float;

attribute vec4 aSeed0; // x0, y0, depth (0.06=near .. 1.0=far), sizeBias
attribute vec4 aSeed1; // fallSpeed, driftFreq, phase, spinSpeed

uniform float uTime;
uniform float uDpr;
uniform float uWind;
uniform vec2 uResolution;
uniform vec2 uPointer;

varying float vBlur;
varying float vAlpha;
varying float vAngle;
varying float vDepth;
varying float vShapeSeed;
varying float vTumble;
varying float vGlint;
varying float vKind; // 0.0=soft fluffy, 0.5=dendritic crystal, 1.0=diamond dust / bokeh

void main() {
  float depth = aSeed0.z;
  float invZ = 1.0 / (0.30 + depth * 1.62);
  float seed = fract(aSeed0.x * 13.71 + aSeed1.z * 7.31);
  float kindPick = fract(aSeed0.y * 19.37 + aSeed1.x * 11.13);

  // Dual-harmonic gusting wind + organic air turbulence (no robotic pendulum sway)
  float gustWave = sin(uTime * 0.22 + depth * 2.6) * 0.55 + sin(uTime * 0.61 + seed * 6.2831) * 0.22;
  float gust = gustWave * 0.14 * (0.45 + uWind);
  float swirlX = (
    sin(uTime * aSeed1.y + aSeed1.z) * 0.052 +
    sin(uTime * (aSeed1.y * 2.13) + aSeed1.z * 1.7 + depth * 5.0) * 0.022
  ) * (0.65 + 0.55 * aSeed0.w) * invZ;
  float swirlY = sin(uTime * (aSeed1.y * 1.45) + aSeed1.z * 2.3) * 0.018 * invZ;

  float windX = (uWind * 0.15 + gust) * uTime * invZ;
  // Slightly undulating terminal velocity so crystals float and dart naturally
  float fallRate = aSeed1.x * (0.86 + 0.24 * sin(uTime * 0.55 + aSeed1.z));
  float fallY = fallRate * uTime * 0.155 * invZ;

  // Responsive multi-plane parallax breathing with pointer movement
  float px = (uPointer.x - 0.5) * -0.22 * invZ;
  float py = (uPointer.y - 0.5) * 0.14 * invZ;

  float x = mod(aSeed0.x + windX + swirlX + px + 1.32, 2.64) - 1.32;
  float y = mod(aSeed0.y - fallY + swirlY + py + 1.32, 2.64) - 1.32;

  // Optical focal plane covers mid-foreground to mid-ground so dendritic crystals lead
  float nearBlur = smoothstep(0.28, 0.06, depth);
  float farBlur = smoothstep(0.50, 1.0, depth);
  vBlur = clamp(nearBlur * 1.0 + farBlur * 0.45, 0.0, 1.0);
  vDepth = depth;
  vShapeSeed = seed;

  // Slow planar spin + 3D tumbling foreshortening
  vAngle = aSeed1.z + uTime * aSeed1.w * 0.85;
  vTumble = aSeed1.z * 2.7 + uTime * (0.75 + abs(aSeed1.w) * 0.9);

  // Crisp specular flash when an ice crystal facet catches the light
  float flashRaw = sin(uTime * (2.4 + seed * 4.5) + aSeed1.z * 9.0) * sin(vTumble);
  vGlint = pow(max(0.0, flashRaw), 7.5) * (1.0 - nearBlur * 0.65);

  // Assign crystal archetype: fluffy flakes (~50%), sharp dendritic 6-branch stars (~44%), soft sparkle (~6%)
  vKind = kindPick < 0.44 ? 0.5 : (kindPick > 0.94 ? 1.0 : 0.0);

  float frameScale = clamp(min(uResolution.x, uResolution.y) / 900.0, 0.78, 1.55);
  float basePx = (1.5 + aSeed0.w * 5.0) * invZ * frameScale;
  float crystalBoost = vKind == 0.5 ? 1.48 : 1.0;
  float bokehPx = nearBlur * (9.0 + aSeed0.w * 19.0) * frameScale;
  float glintPx = vGlint * 8.5 * frameScale;
  gl_PointSize = clamp((basePx * crystalBoost + bokehPx + glintPx) * uDpr, 1.6, 56.0);

  // Airy, luminous hierarchy: sharp mid-ground stars lead, extreme foreground melts into soft mist
  float baseAlpha = mix(0.95, 0.36, farBlur);
  float nearFade = mix(1.0, 0.24, nearBlur);
  float sparkBoost = vGlint * 0.48;
  vAlpha = clamp(baseAlpha * nearFade * (0.64 + 0.36 * aSeed0.w) + sparkBoost, 0.0, 1.0);

  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;
var SNOW_FRAGMENT_SHADER_SRC = `
precision highp float;

uniform float uDark;
uniform float uHasImage;
uniform float uUseBright;

varying float vBlur;
varying float vAlpha;
varying float vAngle;
varying float vDepth;
varying float vShapeSeed;
varying float vTumble;
varying float vGlint;
varying float vKind;

// Signed distance to a line segment
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// 6-fold polar symmetry dendritic snowflake SDF (crisp thin arms + delicate side needles)
float dendriticCrystal(vec2 p, float seed) {
  float ang = atan(p.y, p.x);
  float rad = length(p);
  float sector = 1.04719755; // pi / 3
  float a = abs(mod(ang + sector * 0.5, sector) - sector * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * rad;

  // Slender tapered primary crystal arm
  float d = sdSegment(q, vec2(0.0, 0.0), vec2(0.90, 0.0)) - (0.030 - 0.015 * q.x);

  // Inner angled feather branches
  float b1x = 0.27 + seed * 0.07;
  float b1Len = 0.24 + seed * 0.06;
  float b1 = sdSegment(q, vec2(b1x, 0.0), vec2(b1x + b1Len * 0.58, b1Len * 0.82)) - 0.020;
  d = min(d, b1);

  // Outer angled feather branches
  float b2x = 0.53 + (1.0 - seed) * 0.07;
  float b2Len = 0.27 + (1.0 - seed) * 0.05;
  float b2 = sdSegment(q, vec2(b2x, 0.0), vec2(b2x + b2Len * 0.56, b2Len * 0.83)) - 0.017;
  d = min(d, b2);

  // Delicate outer tip fork
  float b3 = sdSegment(q, vec2(0.71, 0.0), vec2(0.87, 0.14)) - 0.014;
  d = min(d, b3);

  // Fine hexagonal ice core
  float corePlate = max(q.x * 0.866025 + q.y * 0.5, q.y) - 0.095;
  return min(d, corePlate);
}

// Organic puffy snow cluster (never a flat uniform circle)
float fluffyFlake(vec2 p, float seed) {
  float r = length(p);
  float a = atan(p.y, p.x);
  float wobble =
    sin(a * 3.0 + seed * 6.2831) * 0.075 +
    cos(a * 5.0 - seed * 12.566) * 0.045;
  return r + wobble;
}

// 4-point delicate optical star glint for diamond-dust sparkle
float starGlint(vec2 p) {
  vec2 q = abs(p);
  float cross = exp(-q.x * 16.0) * exp(-q.y * 2.8) + exp(-q.y * 16.0) * exp(-q.x * 2.8);
  return clamp(cross, 0.0, 1.0);
}

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  // Rotate in screen plane
  float c = cos(vAngle);
  float s = sin(vAngle);
  vec2 pr = mat2(c, -s, s, c) * p;

  float mask = 0.0;
  float core = 0.0;

  if (vKind > 0.4 && vKind < 0.6 && vBlur < 0.68) {
    // 3D tumbling foreshortening on dendritic snowflakes
    float tilt = mix(0.40, 1.0, abs(cos(vTumble)));
    vec2 pt = vec2(pr.x / tilt, pr.y);
    float d = dendriticCrystal(pt, vShapeSeed);
    float soft = mix(0.055, 0.24, vBlur);
    float crystalMask = smoothstep(soft, -0.025, d);
    float softHalo = exp(-r * r * 5.0) * 0.30;
    mask = clamp(crystalMask * 0.98 + softHalo, 0.0, 1.0);
    core = smoothstep(0.30, 0.0, r) * 0.96;
  } else if (vBlur > 0.62) {
    // Ultra-soft Gaussian out-of-focus snow puff (no harsh soap-bubble rings)
    float softCloud = exp(-r * r * 3.6);
    float feather = smoothstep(1.0, 0.18, r);
    float whisperEdge = exp(-pow(r - 0.58, 2.0) * 28.0) * 0.06;
    mask = clamp(softCloud * feather * 0.72 + whisperEdge, 0.0, 1.0);
    core = smoothstep(0.65, 0.0, r) * 0.55;
  } else if (vKind > 0.92) {
    // Tiny diamond-dust sparkle crystal (pinpoint star, never a bubble)
    float pin = exp(-r * r * 14.0);
    float glintCross = starGlint(pr) * 0.85;
    mask = clamp(pin + glintCross, 0.0, 1.0);
    core = smoothstep(0.28, 0.0, r);
  } else {
    // Organic soft cottony snow cluster
    float d = fluffyFlake(pr, vShapeSeed);
    float edgeSoft = mix(0.38, 0.72, vBlur);
    float softBody = smoothstep(0.90, 0.90 - edgeSoft, d);
    float glow = exp(-d * d * 5.4) * 0.62;
    mask = clamp(softBody * 0.62 + glow, 0.0, 1.0);
    core = smoothstep(0.50, 0.0, d) * 0.88;
  }

  // Crisp diamond-dust cross-star glint when crystal catches light
  float spark = starGlint(pr) * vGlint * 1.05;
  float finalAlpha = clamp((mask * 0.90 + spark) * vAlpha, 0.0, 0.96);

  // Dark / custom image: luminous crystalline frost-white -> pure starlight blue-white
  vec3 iceTint = vec3(0.80, 0.90, 1.0);
  vec3 brightCore = vec3(1.0, 1.0, 1.0);
  vec3 darkCol = mix(iceTint, brightCore, clamp(core + (1.0 - vDepth) * 0.28 + spark * 0.65, 0.0, 1.0));

  // Light plain glass: richer translucent ice-blue crystals so snowfall reads clearly on bright UI
  vec3 lightEdge = vec3(0.28, 0.50, 0.78);
  vec3 lightCore = vec3(0.95, 0.98, 1.0);
  vec3 lightCol = mix(lightEdge, lightCore, clamp(smoothstep(0.88, 0.20, r) * 0.42 + spark * 0.32, 0.0, 1.0));

  float useBright = clamp(uUseBright, 0.0, 1.0);
  vec3 col = mix(lightCol, darkCol, useBright);
  float modeAlphaBoost = mix(1.22, 1.0, useBright);
  float outAlpha = clamp(finalAlpha * modeAlphaBoost, 0.0, 0.96);

  // Boost pure white sparkle on peak glint
  col = mix(col, vec3(1.0, 1.0, 1.0), clamp(spark * mix(0.35, 0.88, useBright), 0.0, 1.0));

  gl_FragColor = vec4(col * outAlpha, outAlpha);
}
`;
var MAX_SNOW_PARTICLES = 3600;
var RAIN_AMOUNT_MAP = {
  off: 0,
  light: 0.38,
  medium: 0.74,
  heavy: 1
};
var SNOW_COUNT_MAP = {
  off: 0,
  light: 1100,
  medium: 2300,
  heavy: MAX_SNOW_PARTICLES
};
var FOG_AMOUNT_MAP = {
  low: 0.34,
  medium: 0.62,
  high: 0.86
};
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function buildSnowParticleBuffer(count = MAX_SNOW_PARTICLES) {
  const rand = mulberry32(20261222);
  const data = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const o = i * 8;
    const x0 = (rand() - 0.5) * 2.5;
    const y0 = (rand() - 0.5) * 2.5;
    const depth = 0.06 + Math.pow(rand(), 0.72) * 0.94;
    const sizeBias = Math.pow(rand(), 1.85);
    const fallSpeed = 0.55 + rand() * 0.85;
    const driftFreq = 0.45 + rand() * 1.15;
    const phase = rand() * Math.PI * 2;
    const spinSpeed = (rand() - 0.5) * 1.9;
    data[o] = x0;
    data[o + 1] = y0;
    data[o + 2] = depth;
    data[o + 3] = sizeBias;
    data[o + 4] = fallSpeed;
    data[o + 5] = driftFreq;
    data[o + 6] = phase;
    data[o + 7] = spinSpeed;
  }
  return data;
}
function rasterizeUserImage(doc, img, fit, viewW, viewH) {
  const tw = Math.min(1920, Math.max(960, Math.round(viewW * Math.min(window.devicePixelRatio || 1, 1.5))));
  const th = Math.max(360, Math.round(tw * viewH / Math.max(1, viewW)));
  const sharp = doc.createElement("canvas");
  sharp.width = tw;
  sharp.height = th;
  const sCtx = sharp.getContext("2d");
  const iw = img.naturalWidth || img.width || tw;
  const ih = img.naturalHeight || img.height || th;
  const scale = fit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (tw - dw) * 0.5;
  const dy = (th - dh) * 0.5;
  sCtx.clearRect(0, 0, tw, th);
  sCtx.drawImage(img, dx, dy, dw, dh);
  const foggy = doc.createElement("canvas");
  foggy.width = tw;
  foggy.height = th;
  const fCtx = foggy.getContext("2d");
  fCtx.clearRect(0, 0, tw, th);
  fCtx.filter = "blur(6px)";
  fCtx.drawImage(sharp, -10, -10, tw + 20, th + 20);
  fCtx.filter = "none";
  fCtx.globalCompositeOperation = "source-atop";
  fCtx.fillStyle = "rgba(255, 255, 255, 0.06)";
  fCtx.fillRect(0, 0, tw, th);
  fCtx.globalCompositeOperation = "source-over";
  return { sharp, foggy };
}
var RainWindowGL = class {
  doc;
  canvas = null;
  gl = null;
  bgProgram = null;
  quadBuf = null;
  bgPosLoc = -1;
  bgUniforms = {};
  texSharp = null;
  texFoggy = null;
  hasGlImageTexture = false;
  snowProgram = null;
  snowBuf = null;
  snowSeed0Loc = -1;
  snowSeed1Loc = -1;
  snowUniforms = {};
  rafId = 0;
  startTs = 0;
  lastDrawTs = 0;
  dpr = 1;
  pointerX = 0.5;
  pointerY = 0.5;
  targetPointerX = 0.5;
  targetPointerY = 0.5;
  weather;
  intensity;
  fog;
  reducedMotion;
  bgSrc = null;
  bgFit = "cover";
  bgDim = 0;
  loadedImg = null;
  backdropLevels = null;
  imageLoadToken = 0;
  onResizeBound;
  onPointerMoveBound;
  onContextLostBound;
  onContextRestoredBound;
  constructor(doc, weather, intensity, fog, reducedMotion) {
    this.doc = doc;
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    this.onResizeBound = () => this.resize();
    this.onPointerMoveBound = (e) => {
      if (window.innerWidth > 0 && window.innerHeight > 0) {
        this.targetPointerX = e.clientX / window.innerWidth;
        this.targetPointerY = e.clientY / window.innerHeight;
      }
    };
    this.onContextLostBound = (e) => {
      e.preventDefault();
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    };
    this.onContextRestoredBound = () => {
      this.restoreContext();
    };
  }
  start() {
    if (typeof window === "undefined") return false;
    if (this.canvas?.isConnected && this.gl && !this.gl.isContextLost()) {
      return true;
    }
    if (this.canvas) {
      this.canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      this.canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      this.canvas.remove();
      this.canvas = null;
    }
    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-rain-window";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;";
    const customBg = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (customBg && customBg.parentElement) {
      customBg.insertAdjacentElement("afterend", canvas);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.onContextLostBound, false);
    canvas.addEventListener("webglcontextrestored", this.onContextRestoredBound, false);
    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance"
    });
    if (!gl) {
      canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      canvas.remove();
      this.canvas = null;
      return false;
    }
    this.gl = gl;
    if (!this.initPipelines(gl)) {
      this.gl = null;
      canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      canvas.remove();
      this.canvas = null;
      return false;
    }
    this.ensureDummyTextures(gl);
    this.resize();
    window.addEventListener("resize", this.onResizeBound, { passive: true });
    window.addEventListener("pointermove", this.onPointerMoveBound, { passive: true });
    this.startTs = performance.now();
    this.renderFrame(12.4);
    this.syncLoop();
    return true;
  }
  setBackgroundImage(src, fit, dim) {
    const srcChanged = src !== this.bgSrc;
    const fitChanged = fit !== this.bgFit;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = dim / 100;
    if (!src) {
      this.imageLoadToken++;
      this.loadedImg = null;
      this.backdropLevels = null;
      this.hasGlImageTexture = false;
      if (this.gl) this.ensureDummyTextures(this.gl);
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
      return;
    }
    if (!srcChanged && fitChanged && this.loadedImg) {
      this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
      return;
    }
    if (!srcChanged) {
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
      return;
    }
    const token = ++this.imageLoadToken;
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = img;
      this.backdropLevels = sampleImageBackdropLevels(this.doc, img);
      this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
    };
    img.onerror = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = null;
      this.backdropLevels = null;
      this.hasGlImageTexture = false;
      if (this.gl) this.ensureDummyTextures(this.gl);
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
    };
    img.src = src;
  }
  update(weather, intensity, fog, reducedMotion) {
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    if (!this.gl || this.gl.isContextLost()) return;
    this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
    this.syncLoop();
  }
  /** Re-mounts or resumes WebGL overlay cleanly when returning from screen switch without clearing valid frames. */
  resume() {
    if (typeof window === "undefined") return;
    if (!this.canvas || !this.canvas.isConnected) {
      const savedSrc = this.bgSrc;
      const savedFit = this.bgFit;
      const savedDim = Math.round(this.bgDim * 100);
      this.dispose();
      this.start();
      if (savedSrc) this.setBackgroundImage(savedSrc, savedFit, savedDim);
      return;
    }
    if (!this.gl || this.gl.isContextLost()) {
      return;
    }
    this.resize(false);
    this.syncLoop();
  }
  restoreContext() {
    if (!this.canvas) return;
    const gl = this.canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance"
    });
    if (!gl) return;
    this.gl = gl;
    this.texSharp = null;
    this.texFoggy = null;
    this.hasGlImageTexture = false;
    if (!this.initPipelines(gl)) {
      this.gl = null;
      return;
    }
    this.ensureDummyTextures(gl);
    if (this.loadedImg) {
      this.uploadLoadedImageTexture();
    }
    this.resize();
    this.syncLoop();
  }
  isAnimated() {
    if (this.reducedMotion) return false;
    if (this.weather === "dry" || this.intensity === "off") return false;
    if (this.doc.visibilityState === "hidden") return false;
    return true;
  }
  syncLoop() {
    if (!this.isAnimated()) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      return;
    }
    if (!this.rafId && this.canvas && this.gl) {
      this.loop();
    }
  }
  compileProgram(gl, vsSrc, fsSrc) {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }
  initPipelines(gl) {
    const bgProg = this.compileProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    const snowProg = this.compileProgram(gl, SNOW_VERTEX_SHADER_SRC, SNOW_FRAGMENT_SHADER_SRC);
    if (!bgProg || !snowProg) {
      if (bgProg) gl.deleteProgram(bgProg);
      if (snowProg) gl.deleteProgram(snowProg);
      return false;
    }
    this.bgProgram = bgProg;
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    this.bgPosLoc = gl.getAttribLocation(bgProg, "aPos");
    for (const name of [
      "uTexSharp",
      "uTexFoggy",
      "uResolution",
      "uTime",
      "uRainAmount",
      "uFogAmount",
      "uDark",
      "uHasImage",
      "uDim",
      "uPointer"
    ]) {
      this.bgUniforms[name] = gl.getUniformLocation(bgProg, name);
    }
    this.snowProgram = snowProg;
    this.snowBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, buildSnowParticleBuffer(MAX_SNOW_PARTICLES), gl.STATIC_DRAW);
    this.snowSeed0Loc = gl.getAttribLocation(snowProg, "aSeed0");
    this.snowSeed1Loc = gl.getAttribLocation(snowProg, "aSeed1");
    for (const name of ["uTime", "uDpr", "uWind", "uResolution", "uPointer", "uDark", "uHasImage", "uUseBright"]) {
      this.snowUniforms[name] = gl.getUniformLocation(snowProg, name);
    }
    return true;
  }
  ensureDummyTextures(gl) {
    const pixel = new Uint8Array([128, 128, 128, 255]);
    const make1x1 = () => {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return tex;
    };
    if (this.texSharp) gl.deleteTexture(this.texSharp);
    if (this.texFoggy) gl.deleteTexture(this.texFoggy);
    this.texSharp = make1x1();
    this.texFoggy = make1x1();
  }
  uploadLoadedImageTexture() {
    const gl = this.gl;
    if (!gl || !this.loadedImg) return;
    try {
      const { sharp, foggy } = rasterizeUserImage(
        this.doc,
        this.loadedImg,
        this.bgFit,
        window.innerWidth || 1280,
        window.innerHeight || 800
      );
      const upload = (source) => {
        const tex = gl.createTexture();
        if (!tex) return null;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        return tex;
      };
      const nextSharp = upload(sharp);
      const nextFoggy = upload(foggy);
      if (nextSharp && nextFoggy) {
        if (this.texSharp) gl.deleteTexture(this.texSharp);
        if (this.texFoggy) gl.deleteTexture(this.texFoggy);
        this.texSharp = nextSharp;
        this.texFoggy = nextFoggy;
        this.hasGlImageTexture = true;
      }
    } catch {
      this.hasGlImageTexture = false;
      this.ensureDummyTextures(gl);
    }
  }
  resize(forceRedraw = true) {
    if (!this.canvas) return;
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(320, Math.round(window.innerWidth * this.dpr));
    const h = Math.max(240, Math.round(window.innerHeight * this.dpr));
    const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
    if (!sizeChanged) {
      if (forceRedraw && this.gl && !this.gl.isContextLost()) {
        this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
      }
      return;
    }
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl && !this.gl.isContextLost()) {
      this.gl.viewport(0, 0, w, h);
      if (this.loadedImg) this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1e3 + 12.4);
    }
  }
  renderFrame(elapsedSec) {
    const gl = this.gl;
    if (!gl || !this.canvas) return;
    this.pointerX += (this.targetPointerX - this.pointerX) * 0.08;
    this.pointerY += (this.targetPointerY - this.pointerY) * 0.08;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.weather === "dry" || this.intensity === "off") return;
    const dark = this.doc.documentElement.classList.contains("dark") ? 1 : 0;
    if (this.weather === "rain" && this.bgProgram && this.texSharp && this.texFoggy) {
      const rainAmt = RAIN_AMOUNT_MAP[this.intensity];
      if (rainAmt > 0.01) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.bgProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
        if (this.snowSeed0Loc >= 0) gl.disableVertexAttribArray(this.snowSeed0Loc);
        if (this.snowSeed1Loc >= 0) gl.disableVertexAttribArray(this.snowSeed1Loc);
        gl.enableVertexAttribArray(this.bgPosLoc);
        gl.vertexAttribPointer(this.bgPosLoc, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texSharp);
        gl.uniform1i(this.bgUniforms.uTexSharp, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texFoggy);
        gl.uniform1i(this.bgUniforms.uTexFoggy, 1);
        gl.uniform2f(this.bgUniforms.uResolution, this.canvas.width, this.canvas.height);
        gl.uniform1f(this.bgUniforms.uTime, elapsedSec);
        gl.uniform1f(this.bgUniforms.uRainAmount, rainAmt);
        gl.uniform1f(this.bgUniforms.uFogAmount, FOG_AMOUNT_MAP[this.fog]);
        gl.uniform1f(this.bgUniforms.uDark, dark);
        gl.uniform1f(this.bgUniforms.uHasImage, this.hasGlImageTexture ? 1 : 0);
        gl.uniform1f(this.bgUniforms.uDim, this.bgDim);
        gl.uniform2f(this.bgUniforms.uPointer, this.pointerX, this.pointerY);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      }
      return;
    }
    const snowCount = this.weather === "snow" ? SNOW_COUNT_MAP[this.intensity] : 0;
    if (snowCount > 0 && this.snowProgram && this.snowBuf) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.snowProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuf);
      const stride = 8 * 4;
      if (this.bgPosLoc >= 0 && this.bgPosLoc !== this.snowSeed0Loc && this.bgPosLoc !== this.snowSeed1Loc) {
        gl.disableVertexAttribArray(this.bgPosLoc);
      }
      gl.enableVertexAttribArray(this.snowSeed0Loc);
      gl.vertexAttribPointer(this.snowSeed0Loc, 4, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.snowSeed1Loc);
      gl.vertexAttribPointer(this.snowSeed1Loc, 4, gl.FLOAT, false, stride, 4 * 4);
      const wind = this.intensity === "heavy" ? 0.85 : this.intensity === "light" ? 0.32 : 0.55;
      gl.uniform1f(this.snowUniforms.uTime, elapsedSec);
      gl.uniform1f(this.snowUniforms.uDpr, this.dpr);
      gl.uniform1f(this.snowUniforms.uWind, wind);
      gl.uniform2f(this.snowUniforms.uResolution, this.canvas.width, this.canvas.height);
      gl.uniform2f(this.snowUniforms.uPointer, this.pointerX, this.pointerY);
      const tuning = computeAdaptiveGlassTuning(this.backdropLevels, dark > 0.5);
      gl.uniform1f(this.snowUniforms.uDark, dark);
      gl.uniform1f(this.snowUniforms.uHasImage, this.bgSrc ? 1 : 0);
      gl.uniform1f(this.snowUniforms.uUseBright, tuning.useBrightParticles);
      gl.drawArrays(gl.POINTS, 0, snowCount);
      gl.disable(gl.BLEND);
    }
  }
  loop() {
    const tick = (now) => {
      if (!this.canvas || !this.gl || !this.isAnimated()) {
        this.rafId = 0;
        return;
      }
      if (now - this.lastDrawTs >= 33) {
        this.lastDrawTs = now;
        this.renderFrame((now - this.startTs) / 1e3 + 12.4);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
  dispose() {
    this.imageLoadToken++;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResizeBound);
      window.removeEventListener("pointermove", this.onPointerMoveBound);
    }
    if (this.gl) {
      if (this.texSharp) this.gl.deleteTexture(this.texSharp);
      if (this.texFoggy) this.gl.deleteTexture(this.texFoggy);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.snowBuf) this.gl.deleteBuffer(this.snowBuf);
      if (this.bgProgram) this.gl.deleteProgram(this.bgProgram);
      if (this.snowProgram) this.gl.deleteProgram(this.snowProgram);
      this.gl = null;
    }
    this.texSharp = null;
    this.texFoggy = null;
    this.quadBuf = null;
    this.snowBuf = null;
    this.bgProgram = null;
    this.snowProgram = null;
    this.hasGlImageTexture = false;
    this.loadedImg = null;
    if (this.canvas) {
      this.canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      this.canvas.removeEventListener("webglcontextrestored", this.onContextRestoredBound);
      this.canvas.remove();
    }
    this.canvas = null;
  }
};

// src/raindrop-merge-engine.ts
var INTENSITY_CONFIG = {
  off: { spawnPerSec: 0, maxDrops: 0, gravityScale: 0 },
  light: { spawnPerSec: 4, maxDrops: 65, gravityScale: 0.85 },
  medium: { spawnPerSec: 10, maxDrops: 120, gravityScale: 1 },
  heavy: { spawnPerSec: 22, maxDrops: 190, gravityScale: 1.25 }
};
var FOG_ALPHA_MAP = {
  low: 0.16,
  medium: 0.3,
  high: 0.46
};
var MIN_DROP_RADIUS = 1.6;
var MAX_DROP_RADIUS = 15.5;
function createMergeDrop(x, y, r, rand = Math.random) {
  return {
    x,
    y,
    r: Math.max(MIN_DROP_RADIUS, Math.min(MAX_DROP_RADIUS, r)),
    vx: 0,
    vy: 0,
    trailDist: 0,
    stickyThreshold: 3.4 + rand() * 2.2,
    wobblePhase: rand() * Math.PI * 2
  };
}
function coalesceDrops(a, b) {
  const areaA = a.r * a.r;
  const areaB = b.r * b.r;
  const totalArea = areaA + areaB;
  const mergedRadius = Math.min(MAX_DROP_RADIUS, Math.sqrt(totalArea));
  return {
    x: (a.x * areaA + b.x * areaB) / totalArea,
    y: (a.y * areaA + b.y * areaB) / totalArea,
    r: mergedRadius,
    vx: (a.vx * areaA + b.vx * areaB) / totalArea,
    vy: Math.max(a.vy, b.vy) * 1.04,
    trailDist: Math.max(a.trailDist, b.trailDist),
    stickyThreshold: Math.min(a.stickyThreshold, b.stickyThreshold),
    wobblePhase: a.wobblePhase
  };
}
function stepMergeDrops(drops, cfg, rand = Math.random) {
  const profile = INTENSITY_CONFIG[cfg.intensity];
  if (cfg.intensity === "off" || cfg.width <= 0 || cfg.height <= 0) {
    return [];
  }
  const dt = Math.max(0, Math.min(0.05, cfg.dt));
  const maxDrops = cfg.maxDrops ?? profile.maxDrops;
  const next = drops.map((d) => ({ ...d }));
  const expectedSpawns = profile.spawnPerSec * dt;
  const wholeSpawns = Math.floor(expectedSpawns);
  const extraSpawn = rand() < expectedSpawns - wholeSpawns ? 1 : 0;
  const toSpawn = wholeSpawns + extraSpawn;
  for (let i = 0; i < toSpawn && next.length < maxDrops; i++) {
    const isHeavySeed = rand() < 0.14;
    const r = isHeavySeed ? 4.4 + rand() * 3.2 : 1.8 + rand() * 2.2;
    const x = rand() * cfg.width;
    const y = isHeavySeed ? rand() * (cfg.height * 0.45) : rand() * cfg.height;
    next.push(createMergeDrop(x, y, r, rand));
  }
  const spawnedTrails = [];
  for (const d of next) {
    d.wobblePhase += dt * (2.5 + d.r * 0.25);
    if (d.r >= d.stickyThreshold) {
      const gravity = (18 + d.r * d.r * 2.1) * profile.gravityScale;
      d.vy = Math.min(260, d.vy + gravity * dt);
      d.vx += Math.sin(d.wobblePhase) * (14 + d.r * 1.4) * dt;
      d.vx *= 0.88;
      if (rand() < 0.025) {
        d.vy *= 0.62;
      }
      const dy = d.vy * dt;
      d.x += d.vx * dt;
      d.y += dy;
      d.trailDist += Math.abs(dy);
      const trailSpacing = Math.max(12, d.r * 2.4);
      if (d.r >= 5 && d.trailDist >= trailSpacing && next.length + spawnedTrails.length < maxDrops) {
        d.trailDist = 0;
        const beadR = Math.max(MIN_DROP_RADIUS, Math.min(3.1, d.r * 0.26));
        spawnedTrails.push(
          createMergeDrop(
            d.x + (rand() - 0.5) * d.r * 0.6,
            d.y - d.r * 1.15,
            beadR,
            rand
          )
        );
        d.r = Math.max(MIN_DROP_RADIUS, Math.sqrt(Math.max(1, d.r * d.r - beadR * beadR * 0.45)));
      }
    } else {
      d.vx = 0;
      d.vy = 0;
    }
  }
  for (const trail of spawnedTrails) next.push(trail);
  next.sort((u, v) => u.x - v.x);
  const removed = new Uint8Array(next.length);
  for (let i = 0; i < next.length; i++) {
    if (removed[i]) continue;
    let a = next[i];
    const maxReach = a.r + MAX_DROP_RADIUS;
    for (let j = i + 1; j < next.length; j++) {
      if (removed[j]) continue;
      const b = next[j];
      const dx = b.x - a.x;
      if (dx > maxReach) break;
      const dy = a.y - b.y;
      const minDist = (a.r + b.r) * 0.88;
      if (dx * dx + dy * dy <= minDist * minDist) {
        a = coalesceDrops(a, b);
        next[i] = a;
        removed[j] = 1;
      }
    }
  }
  const alive = [];
  for (let i = 0; i < next.length; i++) {
    if (removed[i]) continue;
    const d = next[i];
    if (d.y - d.r <= cfg.height + 24 && d.x + d.r >= -24 && d.x - d.r <= cfg.width + 24) {
      alive.push(d);
    }
  }
  return alive;
}
var RaindropMergeEngine = class {
  doc;
  canvas = null;
  ctx = null;
  sharpCanvas = null;
  foggyCanvas = null;
  drops = [];
  active = false;
  intensity;
  fog;
  reducedMotion;
  bgSrc = null;
  bgFit = "cover";
  bgDim = 0;
  loadedImg = null;
  imageLoadToken = 0;
  rafId = 0;
  lastTs = 0;
  lastDrawTs = 0;
  width = 1280;
  height = 720;
  dpr = 1;
  onResizeBound;
  constructor(doc, active, intensity, fog, reducedMotion) {
    this.doc = doc;
    this.active = active;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    this.onResizeBound = () => this.resize();
  }
  start() {
    if (typeof window === "undefined") return false;
    if (this.canvas?.isConnected && this.ctx) {
      this.syncLoop();
      return true;
    }
    this.canvas?.remove();
    const canvas = this.doc.createElement("canvas");
    canvas.id = "edgeever-liquid-glass-raindrop-merge";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;";
    const glCanvas = this.doc.getElementById("edgeever-liquid-glass-rain-window");
    const customBg = this.doc.getElementById("edgeever-liquid-glass-custom-bg");
    if (glCanvas?.parentElement) {
      glCanvas.insertAdjacentElement("afterend", canvas);
    } else if (customBg?.parentElement) {
      customBg.insertAdjacentElement("afterend", canvas);
    } else {
      (this.doc.body ?? this.doc.documentElement).prepend(canvas);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.remove();
      return false;
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.resize();
    this.seedInitialDrops();
    window.addEventListener("resize", this.onResizeBound, { passive: true });
    this.lastTs = performance.now();
    this.renderFrame();
    this.syncLoop();
    return true;
  }
  update(active, intensity, fog, reducedMotion) {
    const activated = active && !this.active;
    this.active = active;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    if (!this.ctx || !this.canvas) return;
    if (!active || intensity === "off") {
      this.clearCanvas();
      this.syncLoop();
      return;
    }
    if (activated && this.drops.length === 0) {
      this.seedInitialDrops();
    }
    this.renderFrame();
    this.syncLoop();
  }
  setBackgroundImage(src, fit, dim) {
    const srcChanged = src !== this.bgSrc;
    const fitChanged = fit !== this.bgFit;
    this.bgSrc = src;
    this.bgFit = fit;
    this.bgDim = Math.max(0, Math.min(0.65, dim / 100));
    if (!src) {
      this.imageLoadToken++;
      this.loadedImg = null;
      this.sharpCanvas = null;
      this.foggyCanvas = null;
      if (this.active) this.renderFrame();
      return;
    }
    if (!srcChanged && fitChanged && this.loadedImg) {
      this.rebuildBackdropCaches();
      if (this.active) this.renderFrame();
      return;
    }
    if (!srcChanged) {
      if (this.active) this.renderFrame();
      return;
    }
    const token = ++this.imageLoadToken;
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = img;
      this.rebuildBackdropCaches();
      if (this.active) this.renderFrame();
    };
    img.onerror = () => {
      if (token !== this.imageLoadToken) return;
      this.loadedImg = null;
      this.sharpCanvas = null;
      this.foggyCanvas = null;
      if (this.active) this.renderFrame();
    };
    img.src = src;
  }
  resume() {
    if (typeof window === "undefined") return;
    if (!this.canvas || !this.canvas.isConnected) {
      this.start();
      return;
    }
    this.resize(false);
    this.syncLoop();
  }
  seedInitialDrops() {
    if (this.intensity === "off") {
      this.drops = [];
      return;
    }
    const target = Math.min(55, INTENSITY_CONFIG[this.intensity].maxDrops);
    const list = [];
    for (let i = 0; i < target; i++) {
      const r = i % 6 === 0 ? 4.8 + Math.random() * 3 : 1.9 + Math.random() * 2.4;
      list.push(createMergeDrop(Math.random() * this.width, Math.random() * this.height, r));
    }
    this.drops = list;
  }
  rebuildBackdropCaches() {
    if (!this.loadedImg || !this.canvas) return;
    try {
      const tw = Math.max(320, Math.min(960, Math.round(this.width)));
      const th = Math.max(200, Math.round(tw * this.height / Math.max(1, this.width)));
      const sharp = this.doc.createElement("canvas");
      sharp.width = tw;
      sharp.height = th;
      const sCtx = sharp.getContext("2d");
      if (!sCtx) return;
      const iw = this.loadedImg.naturalWidth || this.loadedImg.width || tw;
      const ih = this.loadedImg.naturalHeight || this.loadedImg.height || th;
      const scale = this.bgFit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (tw - dw) * 0.5;
      const dy = (th - dh) * 0.5;
      sCtx.clearRect(0, 0, tw, th);
      sCtx.drawImage(this.loadedImg, dx, dy, dw, dh);
      const foggy = this.doc.createElement("canvas");
      foggy.width = tw;
      foggy.height = th;
      const fCtx = foggy.getContext("2d");
      if (fCtx) {
        fCtx.filter = "blur(8px)";
        fCtx.drawImage(sharp, -12, -12, tw + 24, th + 24);
        fCtx.filter = "none";
      }
      this.sharpCanvas = sharp;
      this.foggyCanvas = foggy;
    } catch {
      this.sharpCanvas = null;
      this.foggyCanvas = null;
    }
  }
  resize(forceRedraw = true) {
    if (!this.canvas || !this.ctx) return;
    const nextW = Math.max(320, window.innerWidth || 1280);
    const nextH = Math.max(240, window.innerHeight || 720);
    const nextDpr = Math.min(1.5, window.devicePixelRatio || 1);
    const changed = this.width !== nextW || this.height !== nextH || this.dpr !== nextDpr;
    if (!changed) {
      if (forceRedraw && this.active) this.renderFrame();
      return;
    }
    this.width = nextW;
    this.height = nextH;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextW * nextDpr);
    this.canvas.height = Math.round(nextH * nextDpr);
    this.ctx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);
    if (this.loadedImg) this.rebuildBackdropCaches();
    if (this.active) this.renderFrame();
  }
  isAnimated() {
    return this.active && this.intensity !== "off" && !this.reducedMotion && this.doc.visibilityState !== "hidden";
  }
  syncLoop() {
    if (!this.isAnimated()) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      return;
    }
    if (!this.rafId && this.canvas && this.ctx) {
      this.lastTs = performance.now();
      this.loop();
    }
  }
  loop() {
    const tick = (now) => {
      if (!this.canvas || !this.ctx || !this.isAnimated()) {
        this.rafId = 0;
        return;
      }
      if (now - this.lastDrawTs >= 33) {
        const dt = Math.min(0.05, Math.max(4e-3, (now - this.lastTs) / 1e3));
        this.lastTs = now;
        this.lastDrawTs = now;
        this.drops = stepMergeDrops(this.drops, {
          dt,
          width: this.width,
          height: this.height,
          intensity: this.intensity
        });
        this.renderFrame();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
  clearCanvas() {
    if (!this.ctx || !this.canvas) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }
  traceDropPath(ctx, d) {
    const stretch = d.r >= d.stickyThreshold ? 1 + Math.min(0.32, d.vy / 520) : 1.02;
    const rx = d.r * (1 / Math.sqrt(stretch));
    const ry = d.r * stretch;
    ctx.beginPath();
    ctx.ellipse(d.x, d.y, rx, ry, 0, 0, Math.PI * 2);
  }
  renderFrame() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.clearCanvas();
    if (!this.active || this.intensity === "off") return;
    const isDark = this.doc.documentElement.classList.contains("dark");
    const hasBackdrop = Boolean(this.sharpCanvas);
    if (hasBackdrop && this.foggyCanvas) {
      ctx.save();
      ctx.globalAlpha = FOG_ALPHA_MAP[this.fog];
      ctx.drawImage(this.foggyCanvas, 0, 0, this.width, this.height);
      ctx.restore();
    }
    for (const d of this.drops) {
      ctx.save();
      ctx.fillStyle = isDark ? "rgba(0, 0, 0, 0.34)" : "rgba(28, 38, 48, 0.16)";
      ctx.beginPath();
      ctx.ellipse(d.x + d.r * 0.1, d.y + d.r * 0.24, d.r * 0.96, d.r * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      this.traceDropPath(ctx, d);
      ctx.clip();
      if (hasBackdrop && this.sharpCanvas) {
        const sx = d.x / this.width * this.sharpCanvas.width;
        const sy = d.y / this.height * this.sharpCanvas.height;
        const sampleR = Math.max(4, d.r * 1.45);
        ctx.translate(d.x, d.y);
        ctx.scale(-1, -1);
        ctx.drawImage(
          this.sharpCanvas,
          sx - sampleR,
          sy - sampleR,
          sampleR * 2,
          sampleR * 2,
          -d.r * 1.25,
          -d.r * 1.25,
          d.r * 2.5,
          d.r * 2.5
        );
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        if (this.bgDim > 0) {
          ctx.fillStyle = `rgba(0, 0, 0, ${(this.bgDim * 0.72).toFixed(2)})`;
          ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
        }
      } else {
        const bodyGrad = ctx.createRadialGradient(
          d.x - d.r * 0.3,
          d.y - d.r * 0.34,
          d.r * 0.1,
          d.x,
          d.y,
          d.r * 1.15
        );
        if (isDark) {
          bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.24)");
          bodyGrad.addColorStop(0.55, "rgba(210, 224, 238, 0.08)");
          bodyGrad.addColorStop(1, "rgba(8, 12, 18, 0.36)");
        } else {
          bodyGrad.addColorStop(0, "rgba(255, 255, 255, 0.72)");
          bodyGrad.addColorStop(0.58, "rgba(215, 226, 236, 0.14)");
          bodyGrad.addColorStop(1, "rgba(42, 56, 70, 0.26)");
        }
        ctx.fillStyle = bodyGrad;
        ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
      }
      const caustic = ctx.createRadialGradient(
        d.x + d.r * 0.14,
        d.y + d.r * 0.45,
        0,
        d.x + d.r * 0.14,
        d.y + d.r * 0.45,
        d.r * 0.75
      );
      caustic.addColorStop(0, isDark ? "rgba(240, 248, 255, 0.36)" : "rgba(255, 255, 255, 0.62)");
      caustic.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = caustic;
      ctx.fillRect(d.x - d.r * 2, d.y - d.r * 2, d.r * 4, d.r * 4);
      ctx.restore();
      ctx.save();
      this.traceDropPath(ctx, d);
      ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.68)";
      ctx.lineWidth = Math.max(0.6, Math.min(1.2, d.r * 0.12));
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 255, 255, 0.90)";
      ctx.beginPath();
      ctx.ellipse(d.x - d.r * 0.3, d.y - d.r * 0.32, d.r * 0.24, d.r * 0.14, -0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  dispose() {
    this.imageLoadToken++;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this.onResizeBound);
    }
    this.drops = [];
    this.loadedImg = null;
    this.sharpCanvas = null;
    this.foggyCanvas = null;
    this.ctx = null;
    this.canvas?.remove();
    this.canvas = null;
  }
};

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
var smoothstep2 = (v, a, b) => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
function computeScanPose(elapsedSec, reducedMotion = false) {
  if (reducedMotion || elapsedSec >= 1.05) {
    return { beam: 0, reveal: 1, alpha: 0, detail: 1, finished: true };
  }
  const t = Math.max(0, elapsedSec);
  const reveal = smoothstep2(t, 0.1, 0.96);
  const beam = smoothstep2(t, 0, 0.16) * (1 - smoothstep2(t, 0.8, 0.96));
  const detail = smoothstep2(t, 0.22, 0.98);
  const alpha = smoothstep2(t, 0, 0.12) * (1 - smoothstep2(t, 0.86, 1.02));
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
  const css = true ? '/* ==========================================================================\n * EdgeEver Liquid Glass v3.0 \u2014 Pure Colorless Optical Glass & Real Rain Window\n * Strictly achromatic, authentic transparent glass material (zero rainbow / zero neon).\n * ========================================================================== */\n\nhtml[data-ee-lg-active="true"] {\n  /* StyleKit Neutral Glass Anchors */\n  --color-paper: #ECEFF2;\n  --color-ink: #161A1E;\n  --color-glass-scene: #25414A;\n  --color-glass-mist: #E6EAEE;\n  --color-glass-glint: #FFFFFF;\n  --color-focus: #557B79;\n\n  --ee-lg-font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", ui-sans-serif, system-ui, sans-serif;\n  --ee-lg-radius-pill: 999px;\n  --ee-lg-radius-pane: 24px;\n  --ee-lg-radius-card: 18px;\n  --ee-lg-radius-menu: 24px;\n\n  /* True Clear Glass Panels (Light: crisp transparent glass, lower opacity & lighter blur) */\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.19);\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.24);\n  --ee-lg-pane-editor-bg: rgba(252, 253, 254, 0.50);\n  --ee-lg-pane-blur: 7px;\n  --ee-lg-pane-sat: 1.06;\n\n  --surface-clear-glass: rgba(255, 255, 255, 0.20);\n  --surface-clear-glass-on-light: rgba(255, 255, 255, 0.32);\n  --surface-tinted-glass: rgba(248, 250, 252, 0.78);\n  --surface-solid-content: rgba(250, 251, 252, 0.94);\n\n  /* Crisp Optical Glass Cut-Edge Specular Highlights (pure white / neutral shadow only) */\n  --ee-lg-pane-border: rgba(255, 255, 255, 0.62);\n  --ee-lg-pane-shadow:\n    0 18px 42px rgba(12, 18, 24, 0.14),\n    0 2px 6px rgba(12, 18, 24, 0.06),\n    inset 0 1px 0 rgba(255, 255, 255, 0.92),\n    inset 1px 0 0 rgba(255, 255, 255, 0.48),\n    inset 0 -1px 0 rgba(22, 28, 34, 0.08);\n\n  --ee-lg-shadow-floating:\n    0 10px 26px rgba(12, 18, 24, 0.14),\n    inset 0 1px 0 rgba(255, 255, 255, 0.92),\n    inset 0 0 0 1px rgba(255, 255, 255, 0.42),\n    inset 0 -1px 0 rgba(20, 26, 32, 0.10);\n\n  --ee-lg-shadow-transient:\n    0 22px 52px rgba(10, 14, 18, 0.22),\n    inset 0 1px 0 rgba(255, 255, 255, 0.90),\n    inset 0 0 0 1px rgba(255, 255, 255, 0.36);\n\n  --ee-lg-shadow-card-active:\n    0 8px 20px rgba(12, 18, 24, 0.10),\n    inset 0 1px 0 rgba(255, 255, 255, 0.94),\n    inset 0 0 0 1px rgba(22, 28, 34, 0.10);\n\n  /* StyleKit Tactile Spring Curves */\n  --ee-lg-press-duration: 110ms;\n  --ee-lg-spring-duration: 420ms;\n  --ee-lg-spring-ease: cubic-bezier(0.22, 1.32, 0.36, 1);\n\n  /* EdgeEver Host Workspace Variables (Strictly Achromatic Light Glass) */\n  --workspace-canvas: transparent;\n  --workspace-sidebar: var(--ee-lg-pane-sidebar-bg);\n  --workspace-memo-list: var(--ee-lg-pane-list-bg);\n  --workspace-editor: var(--ee-lg-pane-editor-bg);\n  --workspace-divider: rgba(255, 255, 255, 0.44);\n  --workspace-memo-divider: rgba(20, 26, 32, 0.08);\n  --workspace-selection: rgba(255, 255, 255, 0.62);\n  --workspace-sidebar-selection: rgba(255, 255, 255, 0.54);\n  --workspace-hover: rgba(255, 255, 255, 0.38);\n\n  --foreground: 210 14% 11%;\n  --card: 210 20% 98%;\n  --card-foreground: 210 14% 11%;\n  --popover: 210 20% 97%;\n  --popover-foreground: 210 14% 11%;\n  --ring: 177 18% 41%;\n\n  /* Neutral Graphite Accent (no flashy rainbow or neon buttons) */\n  --brand-green: #2B333A;\n  --brand-green-hover: #181E24;\n  --brand-green-muted: rgba(32, 40, 48, 0.10);\n  --brand-green-soft: rgba(255, 255, 255, 0.45);\n  --brand-green-border: rgba(32, 40, 48, 0.20);\n  --brand-green-text: #1F262C;\n  --brand-green-rgb: 43 51 58;\n  --brand-green-hover-rgb: 24 30 36;\n\n  --edgeever-theme-create-memo-button-start: #2A3138;\n  --edgeever-theme-create-memo-button-end: #171C21;\n  --edgeever-theme-create-memo-button-foreground: #FFFFFF;\n\n  --tooltip-bg: rgba(248, 250, 252, 0.90);\n  --tooltip-fg: #161A1E;\n  --tooltip-border: rgba(255, 255, 255, 0.72);\n  --tooltip-shadow: var(--ee-lg-shadow-floating);\n\n  font-family: var(--ee-lg-font-sans);\n}\n\n/* Clarity Presets (Light) */\nhtml[data-ee-lg-active="true"][data-ee-lg-clarity="ultra-clear"] {\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.11);\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.15);\n  --ee-lg-pane-editor-bg: rgba(255, 255, 255, 0.36);\n  --ee-lg-pane-blur: 3.5px;\n  --ee-lg-pane-sat: 1.03;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-clarity="balanced"] {\n  --ee-lg-pane-sidebar-bg: rgba(255, 255, 255, 0.36);\n  --ee-lg-pane-list-bg: rgba(255, 255, 255, 0.44);\n  --ee-lg-pane-editor-bg: rgba(252, 253, 254, 0.72);\n  --ee-lg-pane-blur: 14px;\n  --ee-lg-pane-sat: 1.08;\n}\n\n/* Dark Mode: Smoked Obsidian Rain Window (purely neutral charcoal & crisp silver speculars) */\nhtml.dark[data-ee-lg-active="true"] {\n  --color-paper: #0D1115;\n  --color-ink: #F4F7FA;\n  --color-glass-scene: #182026;\n  --color-glass-mist: #1C2228;\n  --color-focus: #AEBEC4;\n\n  --ee-lg-pane-sidebar-bg: rgba(12, 16, 20, 0.26);\n  --ee-lg-pane-list-bg: rgba(14, 18, 22, 0.30);\n  --ee-lg-pane-editor-bg: rgba(12, 16, 20, 0.46);\n  --ee-lg-pane-blur: 7px;\n  --ee-lg-pane-sat: 1.05;\n\n  --surface-clear-glass: rgba(255, 255, 255, 0.09);\n  --surface-clear-glass-on-light: rgba(22, 27, 32, 0.42);\n  --surface-tinted-glass: rgba(18, 22, 27, 0.78);\n  --surface-solid-content: rgba(18, 22, 27, 0.94);\n\n  --ee-lg-pane-border: rgba(255, 255, 255, 0.16);\n  --ee-lg-pane-shadow:\n    0 24px 56px rgba(0, 0, 0, 0.58),\n    inset 0 1px 0 rgba(255, 255, 255, 0.28),\n    inset 1px 0 0 rgba(255, 255, 255, 0.12),\n    inset 0 -1px 0 rgba(0, 0, 0, 0.36);\n\n  --ee-lg-shadow-floating:\n    0 12px 32px rgba(0, 0, 0, 0.50),\n    inset 0 1px 0 rgba(255, 255, 255, 0.36),\n    inset 0 0 0 1px rgba(255, 255, 255, 0.14),\n    inset 0 -1px 0 rgba(0, 0, 0, 0.32);\n\n  --ee-lg-shadow-transient:\n    0 26px 60px rgba(0, 0, 0, 0.66),\n    inset 0 1px 0 rgba(255, 255, 255, 0.32),\n    inset 0 0 0 1px rgba(255, 255, 255, 0.14);\n\n  --ee-lg-shadow-card-active:\n    0 10px 26px rgba(0, 0, 0, 0.42),\n    inset 0 1px 0 rgba(255, 255, 255, 0.28),\n    inset 0 0 0 1px rgba(255, 255, 255, 0.18);\n\n  --workspace-canvas: transparent;\n  --workspace-sidebar: var(--ee-lg-pane-sidebar-bg);\n  --workspace-memo-list: var(--ee-lg-pane-list-bg);\n  --workspace-editor: var(--ee-lg-pane-editor-bg);\n  --workspace-divider: rgba(255, 255, 255, 0.11);\n  --workspace-memo-divider: rgba(255, 255, 255, 0.07);\n  --workspace-selection: rgba(255, 255, 255, 0.13);\n  --workspace-sidebar-selection: rgba(255, 255, 255, 0.14);\n  --workspace-hover: rgba(255, 255, 255, 0.08);\n\n  --foreground: 210 20% 95%;\n  --card: 212 16% 11%;\n  --card-foreground: 210 20% 95%;\n  --popover: 212 16% 12%;\n  --popover-foreground: 210 20% 95%;\n  --ring: 205 16% 74%;\n\n  --brand-green: #DCE3E8;\n  --brand-green-hover: #FFFFFF;\n  --brand-green-muted: rgba(255, 255, 255, 0.12);\n  --brand-green-soft: rgba(255, 255, 255, 0.08);\n  --brand-green-border: rgba(255, 255, 255, 0.22);\n  --brand-green-text: #EDF1F4;\n  --brand-green-rgb: 220 227 232;\n  --brand-green-hover-rgb: 255 255 255;\n\n  --edgeever-theme-create-memo-button-start: #F2F5F8;\n  --edgeever-theme-create-memo-button-end: #CFD6DC;\n  --edgeever-theme-create-memo-button-foreground: #12161A;\n\n  --tooltip-bg: rgba(18, 22, 27, 0.90);\n  --tooltip-fg: #F2F5F8;\n  --tooltip-border: rgba(255, 255, 255, 0.18);\n}\n\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-clarity="ultra-clear"] {\n  --ee-lg-pane-sidebar-bg: rgba(10, 14, 18, 0.15);\n  --ee-lg-pane-list-bg: rgba(12, 16, 20, 0.19);\n  --ee-lg-pane-editor-bg: rgba(10, 14, 18, 0.34);\n  --ee-lg-pane-blur: 3.5px;\n  --ee-lg-pane-sat: 1.03;\n}\n\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-clarity="balanced"] {\n  --ee-lg-pane-sidebar-bg: rgba(12, 16, 20, 0.44);\n  --ee-lg-pane-list-bg: rgba(14, 18, 22, 0.50);\n  --ee-lg-pane-editor-bg: rgba(12, 16, 20, 0.68);\n  --ee-lg-pane-blur: 14px;\n  --ee-lg-pane-sat: 1.06;\n}\n\n/* ==========================================================================\n * Clean Neutral Base Canvas (No Fake Procedural Backdrop)\n * Reveals custom imported background image when present (z-index: 0)\n * ========================================================================== */\n\nhtml[data-ee-lg-active="true"],\nhtml[data-ee-lg-active="true"] body {\n  background: #F2F4F7;\n}\n\nhtml.dark[data-ee-lg-active="true"],\nhtml.dark[data-ee-lg-active="true"] body {\n  background: #121519;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-has-bg="true"],\nhtml[data-ee-lg-active="true"][data-ee-lg-has-bg="true"] body,\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-has-bg="true"],\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-has-bg="true"] body,\nhtml[data-ee-lg-active="true"][data-edgeever-window-transparent="true"],\nhtml[data-ee-lg-active="true"][data-edgeever-window-transparent="true"] body,\nhtml.dark[data-ee-lg-active="true"][data-edgeever-window-transparent="true"],\nhtml.dark[data-ee-lg-active="true"][data-edgeever-window-transparent="true"] body {\n  background: transparent !important;\n  background-color: transparent !important;\n}\n\nhtml[data-ee-lg-active="true"] #root {\n  position: relative;\n  z-index: 1;\n  background: transparent !important;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-shell {\n  background: transparent !important;\n  color: var(--color-ink);\n}\n\n/* Keep non-workspace routes (/plugins, /settings) transparent so opening Plugin Settings\n * never flashes back to an opaque white/slate backdrop covering the glass & weather layer. */\nhtml[data-ee-lg-active="true"] #root > div[class*="bg-"],\nhtml[data-ee-lg-active="true"] #root > div[class*="min-h-"],\nhtml[data-ee-lg-active="true"] #root > main,\nhtml[data-ee-lg-active="true"] #root > div > main[class*="bg-"] {\n  background-color: transparent !important;\n  background-image: none !important;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-white"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-slate-50"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-slate-100"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [class*="bg-background"] {\n  background-color: transparent !important;\n}\n\n/* Keep interactive inputs, buttons, tooltips, and dialogs readable even at 0% panel opacity */\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="dialog"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="menu"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="tooltip"],\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] #root [role="listbox"] {\n  background-color: var(--surface-tinted-glass) !important;\n}\n\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-opacity="0"]) #root main > div[class*="rounded"][class*="border"],\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-opacity="0"]) #root > div > div[class*="max-w-"] > div[class*="rounded"][class*="border"] {\n  background-color: var(--ee-lg-pane-editor-bg) !important;\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n}\n\n/* ==========================================================================\n * Floating Three-Pane Pure Optical Glass Architecture\n * ========================================================================== */\n\n@media (min-width: 1024px) {\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--editor,\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--single-right,\n  html[data-ee-lg-active="true"] .edgeever-workspace-grid--memo-and-editor {\n    padding: 14px;\n    gap: 14px;\n    box-sizing: border-box;\n  }\n\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\n    border-radius: var(--ee-lg-radius-pane);\n    border: 1px solid var(--ee-lg-pane-border) !important;\n    box-shadow: var(--ee-lg-pane-shadow);\n    overflow: hidden;\n  }\n}\n\n/* Subtle diagonal glass sheen reflection across panes (achromatic pure white only) */\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar {\n  background:\n    linear-gradient(155deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0) 42%),\n    var(--ee-lg-pane-sidebar-bg) !important;\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar {\n  background:\n    linear-gradient(155deg, rgba(255, 255, 255, 0.06) 0%, rgba(255, 255, 255, 0) 40%),\n    var(--ee-lg-pane-sidebar-bg) !important;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar-footer {\n  background: transparent !important;\n  border-top: 1px solid var(--workspace-divider);\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\n  background:\n    linear-gradient(155deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0) 38%),\n    var(--ee-lg-pane-list-bg) !important;\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\n  background:\n    linear-gradient(155deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0) 38%),\n    var(--ee-lg-pane-list-bg) !important;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor {\n  background: var(--ee-lg-pane-editor-bg) !important;\n  backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n  -webkit-backdrop-filter: blur(var(--ee-lg-pane-blur)) saturate(var(--ee-lg-pane-sat));\n}\n\n/* At 0% opacity, panels become strictly crystal-clear transparent glass with zero frosted haze */\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-memo-list,\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor {\n  background: transparent !important;\n  backdrop-filter: none !important;\n  -webkit-backdrop-filter: none !important;\n}\n\n/* Keep editor & mind-map canvas translucent so the real rain glass subtly shines through */\nhtml[data-ee-lg-active="true"] {\n  --edgeever-diagram-canvas: transparent;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor > div,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-diagram-scroller,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-diagram-canvas,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .x6-graph-scroller-content,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .edgeever-editor {\n  background-color: transparent !important;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor .ProseMirror {\n  color: var(--color-ink);\n}\n\n/* Deepened high-contrast typography tokens inside transparent sidebar, memo list & editor\n * so note titles, body text, excerpts, timestamps, and tags stay crisp and never wash out to gray. */\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-editor {\n  --slate-950-rgb: 10 14 18;\n  --slate-900-rgb: 14 19 24;\n  --slate-800-rgb: 22 28 34;\n  --slate-700-rgb: 30 37 44;\n  --slate-600-rgb: 40 48 56;\n  --slate-500-rgb: 52 61 70;\n  --slate-400-rgb: 72 82 92;\n  --muted-foreground: 208 16% 24%;\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-editor {\n  --slate-950-rgb: 252 254 255;\n  --slate-900-rgb: 246 249 252;\n  --slate-800-rgb: 236 241 246;\n  --slate-700-rgb: 224 231 238;\n  --slate-600-rgb: 210 219 228;\n  --slate-500-rgb: 194 205 216;\n  --slate-400-rgb: 176 188 200;\n  --muted-foreground: 210 18% 80%;\n}\n\n/* Subtle readability veil on text when panels are set to 0% full transparency */\nhtml[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor .ProseMirror {\n  text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);\n}\n\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-opacity="0"] .edgeever-workspace-editor .ProseMirror {\n  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);\n}\n\n/* Clean Transparent Glass Note Cards */\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article {\n  border-radius: var(--ee-lg-radius-card);\n  margin: 4px 8px;\n  border: 1px solid transparent;\n  transition: background-color 180ms ease, box-shadow 200ms ease, border-color 180ms ease;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article h2,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article h3,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article [class*="font-semibold"],\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article [class*="font-medium"] {\n  color: rgb(var(--slate-950-rgb));\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article p {\n  color: rgb(var(--slate-700-rgb));\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list article:hover {\n  background: rgba(255, 255, 255, 0.24);\n  border-color: rgba(255, 255, 255, 0.48);\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list article:hover {\n  background: rgba(255, 255, 255, 0.06);\n  border-color: rgba(255, 255, 255, 0.14);\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection-desktop {\n  background: var(--ee-lg-card-active-bg, rgba(255, 255, 255, 0.42)) !important;\n  border-color: rgba(255, 255, 255, 0.78) !important;\n  box-shadow: var(--ee-lg-shadow-card-active);\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection,\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-memo-list .edgeever-workspace-selection-desktop {\n  background: var(--ee-lg-card-active-bg, rgba(255, 255, 255, 0.10)) !important;\n  border-color: rgba(255, 255, 255, 0.24) !important;\n  box-shadow: var(--ee-lg-shadow-card-active);\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar .edgeever-workspace-selection {\n  border-radius: 12px;\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.68), 0 4px 12px rgba(10, 14, 18, 0.08);\n}\n\nhtml.dark[data-ee-lg-active="true"] .edgeever-workspace-sidebar .edgeever-workspace-selection {\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 4px 12px rgba(0, 0, 0, 0.34);\n}\n\n/* ==========================================================================\n * Level 1: Clear Liquid Glass Controls (Real SVG Displacement + 1px Specular Edge)\n * ========================================================================== */\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-pos-rel="true"] {\n  position: relative;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"],\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"] {\n  border-radius: var(--ee-lg-radius-pill) !important;\n  background-color: var(--surface-clear-glass-on-light);\n  border: 1px solid rgba(255, 255, 255, 0.56);\n  box-shadow: var(--ee-lg-shadow-floating);\n  backdrop-filter: var(--ee-lg-filter, blur(10px) saturate(1.12));\n  -webkit-backdrop-filter: blur(10px) saturate(1.12);\n  transition:\n    transform var(--ee-lg-spring-duration) var(--ee-lg-spring-ease),\n    box-shadow 220ms ease,\n    background-color 220ms ease,\n    border-color 220ms ease;\n}\n\n/* Pure white directional 1px glass bevel glint tracking pointer */\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"]::before,\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"]::before {\n  content: "";\n  position: absolute;\n  inset: 0;\n  border-radius: inherit;\n  padding: 1px;\n  pointer-events: none;\n  background: linear-gradient(\n    var(--ee-lg-glint-angle, 155deg),\n    rgba(255, 255, 255, 0.92) 0%,\n    rgba(255, 255, 255, 0.22) 34%,\n    rgba(255, 255, 255, 0.03) 68%,\n    rgba(255, 255, 255, 0.42) 100%\n  );\n  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);\n  -webkit-mask-composite: xor;\n  mask-composite: exclude;\n  opacity: 0.94;\n}\n\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"],\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"] {\n  background-color: var(--surface-clear-glass);\n  border-color: rgba(255, 255, 255, 0.22);\n  color: #FFFFFF;\n}\n\nhtml[data-ee-lg-active="true"] .edgeever-create-memo-split {\n  min-height: 44px;\n  padding-inline: 4px;\n}\n\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label][data-ee-lg-role="clear-bar"] {\n  padding: 4px 6px;\n  margin-inline: 8px;\n  margin-top: 6px;\n}\n\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"] {\n  background-color: transparent;\n  border-color: transparent;\n  box-shadow: none;\n  backdrop-filter: none;\n  -webkit-backdrop-filter: none;\n  min-width: 34px;\n  min-height: 34px;\n}\n\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]::before {\n  display: none;\n}\n\nhtml[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]:hover {\n  background-color: rgba(255, 255, 255, 0.56);\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.88);\n}\n\nhtml.dark[data-ee-lg-active="true"] #edgeever-notebook-sidebar nav[aria-label] > [data-ee-lg-role="clear-button"]:hover {\n  background-color: rgba(255, 255, 255, 0.14);\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-tactile="true"][data-ee-lg-pressed="true"] {\n  transition-duration: var(--ee-lg-press-duration);\n  transition-timing-function: cubic-bezier(0.2, 0, 0, 1);\n  transform: translate3d(var(--ee-lg-drag-tx, 0px), 0, 0)\n    scaleX(var(--ee-lg-drag-sx, 0.96))\n    scaleY(var(--ee-lg-drag-sy, 0.96));\n}\n\n/* ==========================================================================\n * Level 2: Neutral Tinted Glass (Search Capsule, Transient Menus & Dialogs)\n * ========================================================================== */\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] {\n  min-height: 44px;\n  border-radius: var(--ee-lg-radius-pill) !important;\n  background-color: rgba(255, 255, 255, 0.50) !important;\n  border: 1px solid rgba(255, 255, 255, 0.70);\n  box-shadow:\n    0 6px 18px rgba(12, 18, 24, 0.08),\n    inset 0 1px 0 rgba(255, 255, 255, 0.92);\n  backdrop-filter: var(--ee-lg-filter, blur(12px) saturate(1.10));\n  -webkit-backdrop-filter: blur(12px) saturate(1.10);\n  padding-inline: 14px;\n  transition: box-shadow 180ms ease, border-color 180ms ease, background-color 180ms ease;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] input {\n  color: var(--color-ink);\n  background: transparent !important;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"] input::placeholder {\n  color: rgba(22, 26, 30, 0.54);\n}\n\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="search"] {\n  background-color: rgba(255, 255, 255, 0.07) !important;\n  border-color: rgba(255, 255, 255, 0.18);\n  box-shadow:\n    0 8px 22px rgba(0, 0, 0, 0.36),\n    inset 0 1px 0 rgba(255, 255, 255, 0.24);\n}\n\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="search"] input::placeholder {\n  color: rgba(242, 245, 248, 0.56);\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="search"]:focus-within {\n  outline: 2px solid var(--color-focus);\n  outline-offset: 2px;\n  border-color: var(--color-focus);\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] {\n  border-radius: 22px !important;\n  background-color: var(--surface-tinted-glass) !important;\n  border: 1px solid rgba(255, 255, 255, 0.68) !important;\n  box-shadow: var(--ee-lg-shadow-transient) !important;\n  backdrop-filter: var(--ee-lg-filter, blur(18px) saturate(1.12));\n  -webkit-backdrop-filter: blur(18px) saturate(1.12);\n  color: var(--color-ink);\n  padding: 6px;\n}\n\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] {\n  border-color: rgba(255, 255, 255, 0.18) !important;\n  color: #F2F5F8;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] [role="menuitem"],\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-menu"] [role="option"] {\n  min-height: 36px;\n  border-radius: 12px;\n  padding-inline: 10px;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="tinted-dialog"] {\n  border-radius: var(--ee-lg-radius-menu) !important;\n  background-color: rgba(248, 250, 252, 0.84) !important;\n  border: 1px solid rgba(255, 255, 255, 0.74) !important;\n  box-shadow: var(--ee-lg-shadow-transient) !important;\n  backdrop-filter: var(--ee-lg-filter, blur(20px) saturate(1.10));\n  -webkit-backdrop-filter: blur(20px) saturate(1.10);\n}\n\nhtml.dark[data-ee-lg-active="true"] [data-ee-lg-role="tinted-dialog"] {\n  background-color: rgba(16, 20, 25, 0.84) !important;\n  border-color: rgba(255, 255, 255, 0.18) !important;\n}\n\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-bar"]:focus-visible,\nhtml[data-ee-lg-active="true"] [data-ee-lg-role="clear-button"]:focus-visible,\nhtml[data-ee-lg-active="true"] .ee-lg-inspector button:focus-visible,\nhtml[data-ee-lg-active="true"] .ee-lg-inspector input:focus-visible {\n  outline: 2px solid var(--color-focus) !important;\n  outline-offset: 2px !important;\n}\n\n/* ==========================================================================\n * Explicit Frosted Mode & Accessibility Fallbacks\n * ========================================================================== */\n\nhtml[data-ee-lg-active="true"][data-ee-lg-engine="frost"] [data-ee-lg-role="clear-bar"],\nhtml[data-ee-lg-active="true"][data-ee-lg-engine="frost"] [data-ee-lg-role="clear-button"],\nhtml[data-ee-lg-active="true"] [data-ee-lg-override-mode="frosted"] {\n  backdrop-filter: blur(18px) saturate(1.06) !important;\n  -webkit-backdrop-filter: blur(18px) saturate(1.06) !important;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] [data-ee-lg-role],\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-memo-list,\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-transparency="true"] .edgeever-workspace-editor {\n  backdrop-filter: none !important;\n  -webkit-backdrop-filter: none !important;\n  background: var(--surface-solid-content) !important;\n  border-color: rgba(22, 26, 30, 0.2) !important;\n}\n\n@media (prefers-reduced-transparency: reduce) {\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\n    backdrop-filter: none !important;\n    -webkit-backdrop-filter: none !important;\n    background: var(--surface-solid-content) !important;\n    border-color: rgba(22, 26, 30, 0.2) !important;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\n  html[data-ee-lg-active="true"] [data-ee-lg-tactile="true"],\n  html[data-ee-lg-active="true"] .ee-lg-demo-bar__thumb {\n    transition: none !important;\n    transform: none !important;\n  }\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-reduced-motion="true"] [data-ee-lg-tactile="true"] {\n  transition: none !important;\n  transform: none !important;\n}\n\n@media (forced-colors: active) {\n  html[data-ee-lg-active="true"] [data-ee-lg-role],\n  html[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\n  html[data-ee-lg-active="true"] .edgeever-workspace-memo-list,\n  html[data-ee-lg-active="true"] .edgeever-workspace-editor {\n    backdrop-filter: none !important;\n    background: Canvas !important;\n    color: CanvasText !important;\n    border: 1px solid ButtonText !important;\n    box-shadow: none !important;\n  }\n}\n\n/* ==========================================================================\n * Pure Glass & Rain Window Optical Inspector\n * ========================================================================== */\n\n.ee-lg-inspector {\n  display: flex;\n  flex-direction: column;\n  gap: 14px;\n  color: var(--color-ink, #161A1E);\n  font-family: var(--ee-lg-font-sans);\n}\n\n.ee-lg-inspector__header {\n  display: flex;\n  flex-wrap: wrap;\n  justify-content: space-between;\n  align-items: flex-start;\n  gap: 10px;\n}\n\n.ee-lg-inspector__title {\n  margin: 0;\n  font-size: 18px;\n  font-weight: 600;\n  letter-spacing: -0.02em;\n}\n\n.ee-lg-inspector__subtitle {\n  margin: 4px 0 0;\n  font-size: 12.5px;\n  line-height: 1.5;\n  opacity: 0.76;\n}\n\n.ee-lg-inspector__badges {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n.ee-lg-badge {\n  display: inline-flex;\n  align-items: center;\n  padding: 4px 10px;\n  border-radius: 999px;\n  font-size: 11.5px;\n  font-weight: 500;\n  background: rgba(22, 26, 30, 0.08);\n  color: var(--color-ink, #161A1E);\n}\n\nhtml.dark .ee-lg-badge {\n  background: rgba(255, 255, 255, 0.12);\n  color: #F2F5F8;\n}\n\n.ee-lg-inspector__toolbar {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.ee-lg-control-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n}\n\n.ee-lg-control-label {\n  font-size: 12px;\n  font-weight: 600;\n  opacity: 0.72;\n  min-width: 54px;\n}\n\n.ee-lg-seg {\n  display: inline-flex;\n  padding: 3px;\n  border-radius: 999px;\n  background: rgba(22, 26, 30, 0.07);\n  gap: 2px;\n}\n\nhtml.dark .ee-lg-seg {\n  background: rgba(255, 255, 255, 0.09);\n}\n\n.ee-lg-seg__btn {\n  min-height: 32px;\n  padding: 0 12px;\n  border: 0;\n  border-radius: 999px;\n  background: transparent;\n  color: inherit;\n  font-size: 12px;\n  font-weight: 500;\n  cursor: pointer;\n  transition: background-color 180ms ease, color 180ms ease, box-shadow 180ms ease;\n}\n\n.ee-lg-seg__btn[aria-pressed="true"] {\n  background: rgba(255, 255, 255, 0.94);\n  color: #12161A;\n  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);\n}\n\n.ee-lg-seg__btn:disabled,\n.ee-lg-seg__btn[aria-disabled="true"] {\n  opacity: 0.42;\n  cursor: not-allowed;\n}\n\n.ee-lg-studio-tabs {\n  display: inline-flex;\n  gap: 4px;\n  padding: 3px;\n  border-radius: 999px;\n  background: rgba(15, 23, 32, 0.08);\n  margin-bottom: 10px;\n}\n\nhtml.dark .ee-lg-studio-tabs {\n  background: rgba(255, 255, 255, 0.10);\n}\n\n.ee-lg-studio-tab {\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font-size: 12.5px;\n  font-weight: 600;\n  padding: 6px 14px;\n  border-radius: 999px;\n  cursor: pointer;\n}\n\n.ee-lg-studio-tab[aria-selected="true"] {\n  background: rgba(15, 23, 32, 0.88);\n  color: #ffffff;\n}\n\nhtml.dark .ee-lg-studio-tab[aria-selected="true"] {\n  background: rgba(255, 255, 255, 0.92);\n  color: #101418;\n}\n\n.ee-lg-advanced {\n  margin-top: 8px;\n  border-top: 1px dashed rgba(15, 23, 32, 0.14);\n  padding-top: 8px;\n}\n\nhtml.dark .ee-lg-advanced {\n  border-top-color: rgba(255, 255, 255, 0.16);\n}\n\n.ee-lg-advanced > summary {\n  cursor: pointer;\n  font-size: 12px;\n  font-weight: 600;\n  opacity: 0.72;\n  user-select: none;\n  margin-bottom: 8px;\n}\n\n.ee-lg-advanced > summary:hover {\n  opacity: 1;\n}\n\n.ee-lg-slider-wrap {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  flex: 1 1 240px;\n  min-height: 36px;\n  padding: 0 12px;\n  border-radius: 999px;\n  background: rgba(22, 26, 30, 0.07);\n}\n\nhtml.dark .ee-lg-slider-wrap {\n  background: rgba(255, 255, 255, 0.09);\n}\n\n.ee-lg-slider-hint {\n  font-size: 11.5px;\n  opacity: 0.68;\n  white-space: nowrap;\n}\n\n.ee-lg-slider {\n  flex: 1 1 auto;\n  height: 4px;\n  accent-color: var(--color-focus, #557B79);\n  cursor: pointer;\n}\n\n.ee-lg-slider-value {\n  min-width: 38px;\n  text-align: right;\n  font-size: 12px;\n  font-weight: 600;\n  font-variant-numeric: tabular-nums;\n}\n\n.ee-lg-bg-status {\n  font-size: 12px;\n  opacity: 0.72;\n  margin-right: 6px;\n}\n\n/* ==========================================================================\n * Custom Background Import Window ("\u5BFC\u5165\u80CC\u666F\u56FE\u7247")\n * ========================================================================== */\n\n.ee-lg-bg-dialog {\n  display: flex;\n  flex-direction: column;\n  gap: 14px;\n  color: var(--color-ink, #161A1E);\n  font-family: var(--ee-lg-font-sans);\n}\n\n.ee-lg-dropzone {\n  position: relative;\n  min-height: 176px;\n  border-radius: 20px;\n  border: 1.5px dashed rgba(22, 26, 30, 0.24);\n  background: rgba(22, 26, 30, 0.04);\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 20px;\n  text-align: center;\n  cursor: pointer;\n  overflow: hidden;\n  transition: border-color 160ms ease, background-color 160ms ease;\n}\n\nhtml.dark .ee-lg-dropzone {\n  border-color: rgba(255, 255, 255, 0.24);\n  background: rgba(255, 255, 255, 0.05);\n}\n\n.ee-lg-dropzone:hover,\n.ee-lg-dropzone.is-dragover {\n  border-color: var(--color-focus, #557B79);\n  background: rgba(85, 123, 121, 0.09);\n}\n\n.ee-lg-file-input {\n  position: absolute;\n  width: 1px;\n  height: 1px;\n  opacity: 0;\n  pointer-events: none;\n}\n\n.ee-lg-dropzone__preview {\n  position: absolute;\n  inset: 0;\n  opacity: 0;\n  transition: opacity 200ms ease;\n  pointer-events: none;\n}\n\n.ee-lg-dropzone__img {\n  width: 100%;\n  height: 100%;\n  display: block;\n  object-fit: cover;\n}\n\n.ee-lg-dropzone__preview.is-visible {\n  opacity: 0.42;\n}\n\n.ee-lg-dropzone__prompt {\n  position: relative;\n  z-index: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding: 10px 16px;\n  border-radius: 14px;\n  background: rgba(255, 255, 255, 0.78);\n  backdrop-filter: blur(8px);\n}\n\nhtml.dark .ee-lg-dropzone__prompt {\n  background: rgba(18, 22, 27, 0.78);\n}\n\n.ee-lg-dropzone__title {\n  font-size: 13.5px;\n  font-weight: 600;\n}\n\n.ee-lg-dropzone__hint {\n  font-size: 12px;\n  opacity: 0.72;\n}\n\n.ee-lg-url-form {\n  display: flex;\n  gap: 8px;\n}\n\n.ee-lg-url-input {\n  flex: 1 1 auto;\n  min-height: 40px;\n  padding: 0 14px;\n  border-radius: 999px;\n  border: 1px solid rgba(22, 26, 30, 0.16);\n  background: rgba(255, 255, 255, 0.78);\n  color: inherit;\n  font-size: 13px;\n}\n\nhtml.dark .ee-lg-url-input {\n  border-color: rgba(255, 255, 255, 0.18);\n  background: rgba(255, 255, 255, 0.08);\n}\n\n.ee-lg-btn-solid {\n  min-height: 36px;\n  padding: 0 16px;\n  border: 0;\n  border-radius: 999px;\n  background: #1B2026;\n  color: #FFFFFF;\n  font-size: 12.5px;\n  font-weight: 600;\n  cursor: pointer;\n}\n\nhtml.dark .ee-lg-btn-solid {\n  background: #EDF1F5;\n  color: #12161A;\n}\n\n.ee-lg-btn-ghost {\n  min-height: 34px;\n  padding: 0 14px;\n  border-radius: 999px;\n  border: 1px solid rgba(22, 26, 30, 0.18);\n  background: transparent;\n  color: inherit;\n  font-size: 12.5px;\n  font-weight: 500;\n  cursor: pointer;\n}\n\nhtml.dark .ee-lg-btn-ghost {\n  border-color: rgba(255, 255, 255, 0.20);\n}\n\n.ee-lg-btn-ghost:disabled {\n  opacity: 0.42;\n  cursor: not-allowed;\n}\n\n.ee-lg-bg-error {\n  margin: 0;\n  font-size: 12.5px;\n  color: #C93545;\n}\n\nhtml.dark .ee-lg-bg-error {\n  color: #FF8A96;\n}\n\n.ee-lg-stage {\n  position: relative;\n  min-height: 268px;\n  border-radius: 22px;\n  overflow: hidden;\n  padding: 20px;\n  display: flex;\n  flex-direction: column;\n  justify-content: space-between;\n  gap: 16px;\n  border: 1px solid rgba(255, 255, 255, 0.34);\n}\n\n.ee-lg-stage__backdrop {\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n}\n\n/* Monochrome architectural optical grid to prove pure geometric glass refraction */\n.ee-lg-stage[data-scene="dark"] {\n  background: linear-gradient(180deg, #12171C 0%, #1F262E 52%, #0E1216 100%);\n  color: #FFFFFF;\n}\n\n.ee-lg-stage[data-scene="dark"] .ee-lg-stage__backdrop {\n  background-image:\n    radial-gradient(circle at 26% 32%, rgba(255, 255, 255, 0.22), transparent 36%),\n    radial-gradient(circle at 74% 64%, rgba(235, 230, 218, 0.16), transparent 40%),\n    linear-gradient(to right, rgba(255, 255, 255, 0.22) 1px, transparent 1px),\n    linear-gradient(to bottom, rgba(255, 255, 255, 0.22) 1px, transparent 1px);\n  background-size: auto, auto, 22px 22px, 22px 22px;\n}\n\n.ee-lg-stage[data-scene="light"] {\n  background: linear-gradient(180deg, #CBD3DA 0%, #E1E6EA 52%, #B8C2CA 100%);\n  color: #161A1E;\n}\n\n.ee-lg-stage[data-scene="light"] .ee-lg-stage__backdrop {\n  background-image:\n    radial-gradient(circle at 24% 28%, rgba(255, 255, 255, 0.56), transparent 42%),\n    linear-gradient(to right, rgba(22, 28, 34, 0.20) 1px, transparent 1px),\n    linear-gradient(to bottom, rgba(22, 28, 34, 0.20) 1px, transparent 1px);\n  background-size: auto, 22px 22px, 22px 22px;\n}\n\n.ee-lg-stage__top,\n.ee-lg-stage__dock {\n  position: relative;\n  z-index: 1;\n}\n\n.ee-lg-stage__top {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n\n.ee-lg-demo-search {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex: 1 1 220px;\n  max-width: 340px;\n  min-height: 44px;\n  padding: 0 14px;\n  border-radius: 999px;\n}\n\n.ee-lg-demo-search__input {\n  width: 100%;\n  border: 0;\n  outline: none;\n  background: transparent;\n  color: #161A1E;\n  font-size: 13.5px;\n}\n\n.ee-lg-demo-btn {\n  min-height: 44px;\n  padding: 0 18px;\n  font-size: 13.5px;\n  font-weight: 500;\n  cursor: pointer;\n}\n\n.ee-lg-stage[data-scene="dark"] .ee-lg-demo-btn,\n.ee-lg-stage[data-scene="dark"] .ee-lg-demo-bar {\n  background-color: rgba(255, 255, 255, 0.11);\n  color: #FFFFFF;\n}\n\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-btn,\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-bar {\n  background-color: rgba(255, 255, 255, 0.36);\n  color: #161A1E;\n}\n\n.ee-lg-stage__dock {\n  display: flex;\n  justify-content: center;\n}\n\n.ee-lg-demo-bar {\n  position: relative;\n  display: grid;\n  grid-template-columns: repeat(4, minmax(68px, 1fr));\n  align-items: center;\n  height: 58px;\n  padding: 4px;\n  border-radius: 999px;\n  user-select: none;\n  touch-action: pan-y;\n}\n\n.ee-lg-demo-bar__thumb {\n  position: absolute;\n  top: 4px;\n  bottom: 4px;\n  border-radius: 999px;\n  background: rgba(255, 255, 255, 0.24);\n  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.78);\n  pointer-events: none;\n  transition: left 420ms var(--ee-lg-spring-ease), transform 420ms var(--ee-lg-spring-ease);\n}\n\n.ee-lg-stage[data-scene="light"] .ee-lg-demo-bar__thumb {\n  background: rgba(255, 255, 255, 0.64);\n}\n\n.ee-lg-demo-bar__tab {\n  position: relative;\n  z-index: 1;\n  min-height: 44px;\n  border: 0;\n  border-radius: 999px;\n  background: transparent;\n  color: inherit;\n  font-size: 14px;\n  font-weight: 500;\n  cursor: pointer;\n}\n\n/* =========================================================================\n * bilalgursen/liquid-glass Inspired Architectural Materials & Reading Polish\n * ========================================================================= */\n\n/* 1. Architectural Material Palettes (restrained, zero neon/rainbow gradients) */\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="champagne"] {\n  --ee-lg-edge-hairline: rgba(120, 96, 62, 0.16);\n  --ee-lg-edge-shine: rgba(255, 246, 224, 0.85);\n}\n\nhtml.dark[data-ee-lg-active="true"][data-ee-lg-palette="champagne"],\nhtml[data-ee-lg-active="true"][data-ee-lg-appearance="dark"][data-ee-lg-palette="champagne"] {\n  --ee-lg-edge-hairline: rgba(226, 198, 146, 0.24);\n  --ee-lg-edge-shine: rgba(255, 236, 198, 0.42);\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="slate"] {\n  --ee-lg-edge-hairline: rgba(58, 72, 88, 0.18);\n  --ee-lg-edge-shine: rgba(238, 244, 250, 0.84);\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-palette="marble"],\nhtml[data-ee-lg-active="true"]:not([data-ee-lg-palette]) {\n  --ee-lg-edge-hairline: rgba(15, 23, 32, 0.12);\n  --ee-lg-edge-shine: rgba(255, 255, 255, 0.90);\n}\n\n/* Three-layer architectural glass edge (hairline + top shine + subtle inner sheen) */\nhtml[data-ee-lg-active="true"] .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"] .edgeever-workspace-memo-list {\n  box-shadow:\n    inset -1px 0 0 var(--ee-lg-edge-hairline),\n    inset 0 1px 0 var(--ee-lg-edge-shine);\n}\n\n/* 2. OLED Pure Black Dark Mode */\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark,\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] {\n  background-color: #000000 !important;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-shell,\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-shell {\n  background-color: #000000;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"].dark .edgeever-workspace-memo-list,\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-sidebar,\nhtml[data-ee-lg-active="true"][data-ee-lg-oled="true"][data-ee-lg-appearance="dark"] .edgeever-workspace-memo-list {\n  box-shadow:\n    inset -1px 0 0 rgba(255, 255, 255, 0.14),\n    inset 0 1px 0 rgba(255, 255, 255, 0.22);\n}\n\n/* 3. Reading Width Presets */\nhtml[data-ee-lg-active="true"][data-ee-lg-width="focus"] .edgeever-workspace-editor .ProseMirror {\n  max-width: 640px;\n  margin-inline: auto;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-width="balanced"] .edgeever-workspace-editor .ProseMirror {\n  max-width: 780px;\n  margin-inline: auto;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-width="wide"] .edgeever-workspace-editor .ProseMirror {\n  max-width: 920px;\n  margin-inline: auto;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-width="full"] .edgeever-workspace-editor .ProseMirror {\n  max-width: none;\n}\n\n/* 4. Local Zero-CDN Typography Presets */\nhtml[data-ee-lg-active="true"][data-ee-lg-font="serif"] .edgeever-workspace-editor .ProseMirror {\n  font-family: Georgia, "Songti SC", "STSong", "Noto Serif SC", "SimSun", serif;\n  letter-spacing: 0.01em;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-font="relaxed"] .edgeever-workspace-editor .ProseMirror {\n  line-height: 1.85;\n  letter-spacing: 0.02em;\n}\n\n/* 5. Auto-Hide Scrollbars */\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *::-webkit-scrollbar {\n  width: 6px;\n  height: 6px;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *::-webkit-scrollbar-thumb {\n  background: transparent;\n  border-radius: 999px;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *:hover::-webkit-scrollbar-thumb {\n  background: rgba(120, 134, 148, 0.36);\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] * {\n  scrollbar-width: thin;\n  scrollbar-color: transparent transparent;\n}\n\nhtml[data-ee-lg-active="true"][data-ee-lg-hide-scrollbar="true"] *:hover {\n  scrollbar-color: rgba(120, 134, 148, 0.36) transparent;\n}\n\n/* 6. Minimal Hairline Note List Style */\nhtml[data-ee-lg-active="true"][data-ee-lg-list-style="lines"] .edgeever-workspace-memo-list article {\n  margin: 0 !important;\n  border-radius: 0 !important;\n  border: 0 !important;\n  border-bottom: 1px solid var(--workspace-divider, rgba(15, 23, 32, 0.08)) !important;\n  box-shadow: none !important;\n}\n\n/* 7. Floating Liquid Glass Outline */\n.ee-lg-outline {\n  position: fixed;\n  right: 12px;\n  top: 50%;\n  transform: translateY(-50%);\n  z-index: 32;\n  display: flex;\n  flex-direction: column;\n  align-items: flex-end;\n  pointer-events: auto;\n}\n\n.ee-lg-outline__ticks {\n  display: flex;\n  flex-direction: column;\n  gap: 7px;\n  padding: 8px 6px;\n  border-radius: 999px;\n  background: rgba(255, 255, 255, 0.24);\n  border: 1px solid rgba(255, 255, 255, 0.45);\n  backdrop-filter: blur(10px);\n  -webkit-backdrop-filter: blur(10px);\n}\n\nhtml.dark .ee-lg-outline__ticks {\n  background: rgba(14, 18, 22, 0.34);\n  border-color: rgba(255, 255, 255, 0.16);\n}\n\n.ee-lg-outline__tick {\n  display: block;\n  height: 2px;\n  width: 14px;\n  border-radius: 999px;\n  background: rgba(18, 24, 32, 0.36);\n  transition: width 160ms ease, background-color 160ms ease;\n}\n\n.ee-lg-outline__tick[data-level="2"] { width: 11px; }\n.ee-lg-outline__tick[data-level="3"] { width: 8px; }\n.ee-lg-outline__tick[data-level="4"] { width: 6px; }\n.ee-lg-outline__tick[data-active="true"] {\n  width: 18px;\n  background: rgba(15, 23, 32, 0.90);\n}\n\nhtml.dark .ee-lg-outline__tick {\n  background: rgba(255, 255, 255, 0.32);\n}\n\nhtml.dark .ee-lg-outline__tick[data-active="true"] {\n  background: rgba(255, 255, 255, 0.92);\n}\n\n.ee-lg-outline__menu {\n  position: absolute;\n  right: 0;\n  top: 50%;\n  transform: translateY(-50%) translateX(8px);\n  opacity: 0;\n  pointer-events: none;\n  min-width: 190px;\n  max-width: 260px;\n  max-height: 62vh;\n  overflow-y: auto;\n  padding: 8px;\n  border-radius: 16px;\n  background: rgba(255, 255, 255, 0.78);\n  border: 1px solid rgba(255, 255, 255, 0.68);\n  box-shadow: 0 12px 32px rgba(10, 16, 24, 0.16);\n  backdrop-filter: blur(18px) saturate(140%);\n  -webkit-backdrop-filter: blur(18px) saturate(140%);\n  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);\n}\n\nhtml.dark .ee-lg-outline__menu {\n  background: rgba(16, 20, 26, 0.80);\n  border-color: rgba(255, 255, 255, 0.16);\n  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);\n}\n\n.ee-lg-outline:hover .ee-lg-outline__menu,\n.ee-lg-outline:focus-within .ee-lg-outline__menu {\n  opacity: 1;\n  pointer-events: auto;\n  transform: translateY(-50%) translateX(0);\n}\n\n.ee-lg-outline__item {\n  display: block;\n  width: 100%;\n  text-align: left;\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font-size: 12px;\n  line-height: 1.4;\n  padding: 5px 8px;\n  border-radius: 8px;\n  cursor: pointer;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  opacity: 0.78;\n}\n\n.ee-lg-outline__item[data-level="2"] { padding-left: 16px; }\n.ee-lg-outline__item[data-level="3"] { padding-left: 24px; }\n.ee-lg-outline__item[data-level="4"] { padding-left: 32px; }\n.ee-lg-outline__item:hover,\n.ee-lg-outline__item[data-active="true"] {\n  opacity: 1;\n  background: rgba(15, 23, 32, 0.08);\n  font-weight: 600;\n}\n\nhtml.dark .ee-lg-outline__item:hover,\nhtml.dark .ee-lg-outline__item[data-active="true"] {\n  background: rgba(255, 255, 255, 0.12);\n}\n\n/* 8. Reading Progress Shimmer Bar & Time Pill */\n.ee-lg-progress-bar {\n  position: fixed;\n  top: 0;\n  left: 0;\n  right: 0;\n  height: 2px;\n  transform-origin: left center;\n  transform: scaleX(0);\n  pointer-events: none;\n  z-index: 40;\n  background: linear-gradient(90deg, rgba(120, 140, 160, 0.45), rgba(15, 23, 32, 0.78));\n  transition: transform 80ms linear;\n}\n\nhtml.dark .ee-lg-progress-bar {\n  background: linear-gradient(90deg, rgba(200, 216, 232, 0.35), rgba(255, 255, 255, 0.90));\n}\n\n.ee-lg-progress-pill {\n  position: fixed;\n  right: 14px;\n  bottom: 14px;\n  z-index: 32;\n  padding: 5px 11px;\n  border-radius: 999px;\n  font-size: 11.5px;\n  font-weight: 600;\n  font-variant-numeric: tabular-nums;\n  pointer-events: none;\n  color: rgb(20, 26, 32);\n  background: rgba(255, 255, 255, 0.72);\n  border: 1px solid rgba(255, 255, 255, 0.65);\n  box-shadow: 0 6px 20px rgba(10, 16, 24, 0.12);\n  backdrop-filter: blur(14px);\n  -webkit-backdrop-filter: blur(14px);\n}\n\nhtml.dark .ee-lg-progress-pill {\n  color: rgba(244, 248, 252, 0.92);\n  background: rgba(16, 20, 26, 0.72);\n  border-color: rgba(255, 255, 255, 0.16);\n}\n' : "";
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
    weatherMode,
    rainIntensity,
    glassClarity,
    glassOpacity,
    windowFog,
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
    context.settings.get("weather_mode").catch(() => null),
    context.settings.get("rain_intensity").catch(() => null),
    context.settings.get("glass_clarity").catch(() => null),
    context.settings.get("glass_opacity").catch(() => null),
    context.settings.get("window_fog").catch(() => null),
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
    weatherMode: weatherMode === "rain" || weatherMode === "snow" || weatherMode === "merge" || weatherMode === "dry" ? weatherMode : DEFAULT_SETTINGS.weatherMode,
    rainIntensity: rainIntensity === "off" || rainIntensity === "light" || rainIntensity === "medium" || rainIntensity === "heavy" ? rainIntensity : DEFAULT_SETTINGS.rainIntensity,
    glassClarity: resolvedClarity,
    glassOpacity: resolvedOpacity,
    windowFog: windowFog === "low" || windowFog === "medium" || windowFog === "high" ? windowFog : DEFAULT_SETTINGS.windowFog,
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
    const glWeatherMode = settings.weatherMode === "merge" ? "dry" : settings.weatherMode;
    const rainWindow = new RainWindowGL(
      document,
      glWeatherMode,
      settings.rainIntensity,
      settings.windowFog,
      env.reducedMotion
    );
    rainWindow.start();
    rainWindow.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
    const mergeEngine = new RaindropMergeEngine(
      document,
      settings.weatherMode === "merge",
      settings.rainIntensity,
      settings.windowFog,
      env.reducedMotion
    );
    if (settings.weatherMode === "merge") {
      mergeEngine.start();
      mergeEngine.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
    }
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
      const isMerge = settings.weatherMode === "merge";
      rainWindow.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      rainWindow.update(
        isMerge ? "dry" : settings.weatherMode,
        settings.rainIntensity,
        settings.windowFog,
        env.reducedMotion
      );
      if (isMerge) {
        mergeEngine.start();
        mergeEngine.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
        mergeEngine.update(true, settings.rainIntensity, settings.windowFog, env.reducedMotion);
      } else {
        mergeEngine.dispose();
      }
      enhancer.update(settings, env);
      readingEnhancer.update(settings.floatingOutline, settings.readingProgress);
      scanCtrl.update(settings.opticalScan, env.reducedMotion);
      notifyUi();
      void syncDesktopWindowMaterial();
    };
    const applyBackground = (next) => {
      customBg = next;
      bgLayer.update(customBg);
      rainWindow.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      if (settings.weatherMode === "merge") {
        mergeEngine.setBackgroundImage(customBg.src, customBg.fit, customBg.dim);
      }
      notifyUi();
    };
    let settingsLoadSeq = 0;
    let internalSettingWrites = 0;
    const patchSettings = async (patch) => {
      const mapping = [
        ["surfaceMode", "surface_mode"],
        ["refractionStrength", "refraction_strength"],
        ["weatherMode", "weather_mode"],
        ["rainIntensity", "rain_intensity"],
        ["glassClarity", "glass_clarity"],
        ["glassOpacity", "glass_opacity"],
        ["windowFog", "window_fog"],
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
        rainWindow.resume();
        if (settings.weatherMode === "merge") {
          mergeEngine.resume();
        }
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
      title: "\u6DB2\u6001\u73BB\u7483 \xB7 \u96E8\u96EA\u7A97\u5149\u5B66\u5DE5\u574A",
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
      title: "\u6253\u5F00\u96E8\u96EA\u7A97\u5149\u5B66\u5DE5\u574A",
      run: () => context.ui.panels.open(INSPECTOR_PANEL_ID)
    });
    const disposeToggleWeatherCmd = context.commands.register({
      id: "cycle-weather-mode",
      title: "\u5207\u6362\u73BB\u7483\u5929\u6C14\u6A21\u5F0F",
      run: async () => {
        const order = ["snow", "rain", "merge", "dry"];
        const next = order[(order.indexOf(settings.weatherMode) + 1) % order.length];
        await patchSettings({ weatherMode: next });
        const labels = {
          snow: "\u5DF2\u5207\u6362\u4E3A 3D \u666F\u6DF1\u96EA\u666F\u6A21\u5F0F",
          rain: "\u5DF2\u5207\u6362\u4E3A\u771F\u5B9E\u96E8\u7A97\u6A21\u5F0F\uFF08WebGL\uFF09",
          merge: "\u5DF2\u5207\u6362\u4E3A\u6C34\u73E0\u878D\u5408\u6A21\u5F0F\uFF08rainyday \u98CE\u683C\uFF09",
          dry: "\u5DF2\u5207\u6362\u4E3A\u5E72\u71E5\u6E05\u900F\u73BB\u7483\u6A21\u5F0F"
        };
        context.ui.showNotice(labels[next]);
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
      disposeToggleWeatherCmd();
      scanCtrl.dispose();
      readingEnhancer.dispose();
      enhancer.dispose();
      rainWindow.dispose();
      mergeEngine.dispose();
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

/**
 * Transparent Native WebGL Weather Overlay Engine (Zero Fake Procedural Backdrop):
 * - "snow": Single-draw-call 3D depth-of-field snowfall over transparent canvas,
 *           compositing cleanly over plain workspace surface OR user-imported image.
 * - "rain": When the user imports an image (local upload or CORS-enabled URL),
 *           refracts that real image inverted through convex raindrops with condensation
 *           wiping. When no image is loaded, draws pure transparent refractive water beads
 *           with specular highlights & soft shadows—never fake buildings or neon gradients.
 * - "dry":  Clears canvas transparently and pauses animation loop (0 GPU work).
 */

import {
  computeAdaptiveGlassTuning,
  sampleImageBackdropLevels,
  type BackdropLevels,
} from "./backdrop-adapt";
import type { BackgroundFit, RainIntensity, WeatherMode, WindowFog } from "./types";

export const VERTEX_SHADER_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SRC = `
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

/* ---------------- Native WebGL 3D Depth-of-Field Snow Shaders ---------------- */

export const SNOW_VERTEX_SHADER_SRC = `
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

export const SNOW_FRAGMENT_SHADER_SRC = `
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

export const MAX_SNOW_PARTICLES = 3600;

const RAIN_AMOUNT_MAP: Record<RainIntensity, number> = {
  off: 0.0,
  light: 0.38,
  medium: 0.74,
  heavy: 1.0,
};

const SNOW_COUNT_MAP: Record<RainIntensity, number> = {
  off: 0,
  light: 1100,
  medium: 2300,
  heavy: MAX_SNOW_PARTICLES,
};

const FOG_AMOUNT_MAP: Record<WindowFog, number> = {
  low: 0.34,
  medium: 0.62,
  high: 0.86,
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSnowParticleBuffer(count = MAX_SNOW_PARTICLES): Float32Array {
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

/** Rasterizes a loaded user image into viewport-matched sharp & misted textures for rain refraction. */
function rasterizeUserImage(
  doc: Document,
  img: HTMLImageElement,
  fit: BackgroundFit,
  viewW: number,
  viewH: number,
): { sharp: HTMLCanvasElement; foggy: HTMLCanvasElement } {
  const tw = Math.min(1920, Math.max(960, Math.round(viewW * Math.min(window.devicePixelRatio || 1, 1.5))));
  const th = Math.max(360, Math.round((tw * viewH) / Math.max(1, viewW)));
  const sharp = doc.createElement("canvas");
  sharp.width = tw;
  sharp.height = th;
  const sCtx = sharp.getContext("2d")!;

  const iw = img.naturalWidth || img.width || tw;
  const ih = img.naturalHeight || img.height || th;
  const scale = fit === "contain" ? Math.min(tw / iw, th / ih) : Math.max(tw / iw, th / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (tw - dw) * 0.5;
  const dy = (th - dh) * 0.5;

  // Leave contain-mode letterbox margins transparent instead of filling opaque solid bars
  sCtx.clearRect(0, 0, tw, th);
  sCtx.drawImage(img, dx, dy, dw, dh);

  const foggy = doc.createElement("canvas");
  foggy.width = tw;
  foggy.height = th;
  const fCtx = foggy.getContext("2d")!;
  fCtx.clearRect(0, 0, tw, th);
  // Lighter 6px mist avoids muddy triple-blur under translucent glass panels
  fCtx.filter = "blur(6px)";
  fCtx.drawImage(sharp, -10, -10, tw + 20, th + 20);
  fCtx.filter = "none";
  fCtx.globalCompositeOperation = "source-atop";
  fCtx.fillStyle = "rgba(255, 255, 255, 0.06)";
  fCtx.fillRect(0, 0, tw, th);
  fCtx.globalCompositeOperation = "source-over";

  return { sharp, foggy };
}

export class RainWindowGL {
  private readonly doc: Document;
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;

  private bgProgram: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private bgPosLoc = -1;
  private bgUniforms: Record<string, WebGLUniformLocation | null> = {};
  private texSharp: WebGLTexture | null = null;
  private texFoggy: WebGLTexture | null = null;
  private hasGlImageTexture = false;

  private snowProgram: WebGLProgram | null = null;
  private snowBuf: WebGLBuffer | null = null;
  private snowSeed0Loc = -1;
  private snowSeed1Loc = -1;
  private snowUniforms: Record<string, WebGLUniformLocation | null> = {};

  private rafId = 0;
  private startTs = 0;
  private lastDrawTs = 0;
  private dpr = 1;
  private pointerX = 0.5;
  private pointerY = 0.5;
  private targetPointerX = 0.5;
  private targetPointerY = 0.5;

  private weather: WeatherMode;
  private intensity: RainIntensity;
  private fog: WindowFog;
  private reducedMotion: boolean;
  private bgSrc: string | null = null;
  private bgFit: BackgroundFit = "cover";
  private bgDim = 0;
  private loadedImg: HTMLImageElement | null = null;
  private backdropLevels: BackdropLevels | null = null;
  private imageLoadToken = 0;
  private onResizeBound: () => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(
    doc: Document,
    weather: WeatherMode,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ) {
    this.doc = doc;
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;
    this.onResizeBound = () => this.resize();
    this.onPointerMoveBound = (e: PointerEvent) => {
      if (window.innerWidth > 0 && window.innerHeight > 0) {
        this.targetPointerX = e.clientX / window.innerWidth;
        this.targetPointerY = e.clientY / window.innerHeight;
      }
    };
    this.onContextLostBound = (e: Event) => {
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

  start(): boolean {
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
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;";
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
      powerPreference: "high-performance",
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

  setBackgroundImage(src: string | null, fit: BackgroundFit, dim: number): void {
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
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      return;
    }

    if (!srcChanged && fitChanged && this.loadedImg) {
      this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      return;
    }

    if (!srcChanged) {
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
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
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    };
    img.onerror = () => {
      // Remote host without CORS headers: CSS <img> still renders it cleanly; WebGL uses transparent rain/snow overlay
      if (token !== this.imageLoadToken) return;
      this.loadedImg = null;
      this.backdropLevels = null;
      this.hasGlImageTexture = false;
      if (this.gl) this.ensureDummyTextures(this.gl);
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    };
    img.src = src;
  }

  update(
    weather: WeatherMode,
    intensity: RainIntensity,
    fog: WindowFog,
    reducedMotion: boolean,
  ): void {
    this.weather = weather;
    this.intensity = intensity;
    this.fog = fog;
    this.reducedMotion = reducedMotion;

    if (!this.gl || this.gl.isContextLost()) return;
    this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    this.syncLoop();
  }

  /** Re-mounts or resumes WebGL overlay cleanly when returning from screen switch without clearing valid frames. */
  resume(): void {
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

  private restoreContext(): void {
    if (!this.canvas) return;
    const gl = this.canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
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

  private isAnimated(): boolean {
    if (this.reducedMotion) return false;
    if (this.weather === "dry" || this.intensity === "off") return false;
    if (this.doc.visibilityState === "hidden") return false;
    return true;
  }

  private syncLoop(): void {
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

  private compileProgram(
    gl: WebGLRenderingContext,
    vsSrc: string,
    fsSrc: string,
  ): WebGLProgram | null {
    const compile = (type: number, src: string): WebGLShader | null => {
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

  private initPipelines(gl: WebGLRenderingContext): boolean {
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
      gl.STATIC_DRAW,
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
      "uPointer",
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

  private ensureDummyTextures(gl: WebGLRenderingContext): void {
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

  private uploadLoadedImageTexture(): void {
    const gl = this.gl;
    if (!gl || !this.loadedImg) return;
    try {
      const { sharp, foggy } = rasterizeUserImage(
        this.doc,
        this.loadedImg,
        this.bgFit,
        window.innerWidth || 1280,
        window.innerHeight || 800,
      );
      const upload = (source: HTMLCanvasElement) => {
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
      // Tainted canvas security error -> fall back cleanly to transparent droplet pass
      this.hasGlImageTexture = false;
      this.ensureDummyTextures(gl);
    }
  }

  private resize(forceRedraw = true): void {
    if (!this.canvas) return;
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(320, Math.round(window.innerWidth * this.dpr));
    const h = Math.max(240, Math.round(window.innerHeight * this.dpr));
    const sizeChanged = this.canvas.width !== w || this.canvas.height !== h;
    if (!sizeChanged) {
      if (forceRedraw && this.gl && !this.gl.isContextLost()) {
        this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
      }
      return;
    }
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl && !this.gl.isContextLost()) {
      this.gl.viewport(0, 0, w, h);
      if (this.loadedImg) this.uploadLoadedImageTexture();
      this.renderFrame((performance.now() - this.startTs) / 1000 + 12.4);
    }
  }

  private renderFrame(elapsedSec: number): void {
    const gl = this.gl;
    if (!gl || !this.canvas) return;

    this.pointerX += (this.targetPointerX - this.pointerX) * 0.08;
    this.pointerY += (this.targetPointerY - this.pointerY) * 0.08;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.weather === "dry" || this.intensity === "off") return;

    const dark = this.doc.documentElement.classList.contains("dark") ? 1.0 : 0.0;

    // Pass A: Real Rain Refraction (transparent beads when no image, full convex refraction when image imported)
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
        gl.uniform1i(this.bgUniforms.uTexSharp!, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texFoggy);
        gl.uniform1i(this.bgUniforms.uTexFoggy!, 1);

        gl.uniform2f(this.bgUniforms.uResolution!, this.canvas.width, this.canvas.height);
        gl.uniform1f(this.bgUniforms.uTime!, elapsedSec);
        gl.uniform1f(this.bgUniforms.uRainAmount!, rainAmt);
        gl.uniform1f(this.bgUniforms.uFogAmount!, FOG_AMOUNT_MAP[this.fog]);
        gl.uniform1f(this.bgUniforms.uDark!, dark);
        gl.uniform1f(this.bgUniforms.uHasImage!, this.hasGlImageTexture ? 1.0 : 0.0);
        gl.uniform1f(this.bgUniforms.uDim!, this.bgDim);
        gl.uniform2f(this.bgUniforms.uPointer!, this.pointerX, this.pointerY);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      }
      return;
    }

    // Pass B: Transparent 3D Depth-of-Field Snowfall (single draw call)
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
      gl.uniform1f(this.snowUniforms.uTime!, elapsedSec);
      gl.uniform1f(this.snowUniforms.uDpr!, this.dpr);
      gl.uniform1f(this.snowUniforms.uWind!, wind);
      gl.uniform2f(this.snowUniforms.uResolution!, this.canvas.width, this.canvas.height);
      gl.uniform2f(this.snowUniforms.uPointer!, this.pointerX, this.pointerY);
      const tuning = computeAdaptiveGlassTuning(this.backdropLevels, dark > 0.5);
      gl.uniform1f(this.snowUniforms.uDark!, dark);
      gl.uniform1f(this.snowUniforms.uHasImage!, this.bgSrc ? 1.0 : 0.0);
      gl.uniform1f(this.snowUniforms.uUseBright!, tuning.useBrightParticles);

      gl.drawArrays(gl.POINTS, 0, snowCount);
      gl.disable(gl.BLEND);
    }
  }

  private loop(): void {
    const tick = (now: number) => {
      if (!this.canvas || !this.gl || !this.isAnimated()) {
        this.rafId = 0;
        return;
      }
      // Cap animation updates to ~30fps so high-refresh displays don't waste GPU power
      if (now - this.lastDrawTs >= 33) {
        this.lastDrawTs = now;
        this.renderFrame((now - this.startTs) / 1000 + 12.4);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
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
}

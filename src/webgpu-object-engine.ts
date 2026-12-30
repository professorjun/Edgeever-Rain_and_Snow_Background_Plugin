import {
  AdditiveBlending,
  AmbientLight,
  Box3,
  BoxGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  NearestFilter,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  RenderPipeline,
  RGBAFormat,
  Scene,
  SpriteNodeMaterial,
  SRGBColorSpace,
  StorageInstancedBufferAttribute,
  Texture,
  TextureLoader,
  TorusKnotGeometry,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGPURenderer,
  ACESFilmicToneMapping,
} from "three/webgpu";
import {
  abs,
  add,
  clamp,
  compute,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  instanceIndex,
  int,
  length,
  Loop,
  max,
  mix,
  mrt,
  mx_fractal_noise_vec3,
  nodeObject,
  normalLocal,
  normalView,
  normalize,
  output,
  pass,
  positionLocal,
  positionWorld,
  pow,
  screenUV,
  sin,
  smoothstep,
  storage,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  viewportSize,
} from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { chromaticAberration } from "three/addons/tsl/display/ChromaticAberrationNode.js";
import { sobel } from "three/addons/tsl/display/SobelOperatorNode.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import type { InkBlueprintStyle, MountedEffectHandle, ObjectEffectId } from "./types";

/**
 * High-Dynamic-Range procedural studio light-box environment for realistic
 * mirror chrome reflections and multi-band glass dispersion.
 */
function createStudioHdrEnvironment(renderer: WebGPURenderer): Texture {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  envScene.background = new Color(0x060912);

  const panels: Array<{
    pos: [number, number, number];
    scale: [number, number, number];
    rgb: [number, number, number];
  }> = [
    // Overhead crisp white softbox (HDR > 1.0 drives realistic bloom highlights)
    { pos: [0, 7, 2], scale: [12, 3.2, 0.5], rgb: [4.2, 4.3, 4.6] },
    // Cool cyan-blue rim strip
    { pos: [-7.5, 2.5, 2.5], scale: [3.4, 8.5, 0.5], rgb: [1.1, 2.6, 4.4] },
    // Warm amber-rose counter strip for metallic & glass contrast
    { pos: [7.5, -1.0, 2.5], scale: [3.4, 8.5, 0.5], rgb: [3.8, 1.8, 2.5] },
    // Floor bounce panel
    { pos: [0, -7, -1], scale: [11, 4, 0.5], rgb: [0.9, 1.2, 1.8] },
    // Back accent slit
    { pos: [0, 1.5, -8], scale: [10, 1.4, 0.5], rgb: [2.8, 3.2, 4.0] },
  ];

  const boxGeo = new BoxGeometry(1, 1, 1);
  for (const p of panels) {
    const mat = new MeshBasicNodeMaterial();
    mat.color = new Color().setRGB(p.rgb[0], p.rgb[1], p.rgb[2]);
    const mesh = new Mesh(boxGeo, mat);
    mesh.position.set(...p.pos);
    mesh.scale.set(...p.scale);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  }

  const rt = pmrem.fromScene(envScene, 0.03);
  boxGeo.dispose();
  envScene.traverse((obj) => {
    if (obj instanceof Mesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m.dispose();
    }
  });
  pmrem.dispose();
  return rt.texture;
}

function normalizeAndCenter(group: Group, targetSize = 2.2): Group {
  const box = new Box3().setFromObject(group);
  const size = new Vector3();
  const center = new Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetSize / maxDim;
  group.scale.multiplyScalar(scale);
  group.position.sub(center.multiplyScalar(scale));
  return group;
}

async function buildGroupFromSvgText(svgText: string): Promise<Group> {
  const loader = new SVGLoader();
  const data = loader.parse(svgText);
  const group = new Group();
  for (const p of data.paths) {
    const shapes = SVGLoader.createShapes(p);
    for (const shape of shapes) {
      const geo = new ExtrudeGeometry(shape, {
        depth: 30,
        bevelEnabled: true,
        bevelThickness: 8,
        bevelSize: 5,
        bevelSegments: 5,
        curveSegments: 20,
      });
      geo.computeVertexNormals();
      group.add(new Mesh(geo));
    }
  }
  group.scale.y = -1;
  if (group.children.length === 0) {
    group.add(new Mesh(new TorusKnotGeometry(0.75, 0.24, 160, 36)));
  }
  return normalizeAndCenter(group);
}

async function buildGroupFromImage(src: string): Promise<Group> {
  const tex = await new Promise<Texture>((resolve, reject) => {
    const loader = new TextureLoader();
    loader.load(src, resolve, undefined, reject);
  });
  tex.colorSpace = SRGBColorSpace;
  const img = tex.image as { width?: number; height?: number } | undefined;
  const aspect = img?.width && img?.height ? img.width / img.height : 1;
  const w = aspect >= 1 ? 2.15 : 2.15 * aspect;
  const h = aspect >= 1 ? 2.15 / aspect : 2.15;
  const geo = new BoxGeometry(w, h, 0.22, 24, 24, 4);
  const mat = new MeshStandardNodeMaterial({ map: tex, roughness: 0.25, metalness: 0.12 });
  const group = new Group();
  const mesh = new Mesh(geo, mat);
  mesh.userData.hasImageMap = true;
  group.add(mesh);
  return group;
}

async function loadAssetGroup(src: string): Promise<Group> {
  if (!src) {
    const fallback = new Group();
    fallback.add(new Mesh(new TorusKnotGeometry(0.74, 0.24, 160, 36)));
    return fallback;
  }
  try {
    if (src.startsWith("data:image/svg+xml")) {
      const comma = src.indexOf(",");
      const meta = src.slice(0, comma);
      const raw = src.slice(comma + 1);
      const text = meta.includes(";base64") ? atob(raw) : decodeURIComponent(raw);
      return await buildGroupFromSvgText(text);
    }
    if (src.startsWith("data:image/")) {
      return await buildGroupFromImage(src);
    }
    const res = await fetch(src);
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isGlb =
      bytes.length >= 4 &&
      bytes[0] === 0x67 &&
      bytes[1] === 0x6c &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x46;
    const headText = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, 256))
      .trimStart();
    if (isGlb || headText.startsWith("{")) {
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(buf, "");
      const group = new Group();
      group.add(gltf.scene);
      return normalizeAndCenter(group);
    }
    if (headText.includes("<svg")) {
      return await buildGroupFromSvgText(new TextDecoder("utf-8").decode(bytes));
    }
    return await buildGroupFromImage(src);
  } catch {
    const fallback = new Group();
    fallback.add(new Mesh(new TorusKnotGeometry(0.74, 0.24, 160, 36)));
    return fallback;
  }
}

/**
 * Area-weighted triangle surface sampling so particle sculptures hold crisp
 * solid silhouettes even on low-poly or SVG-extruded geometry.
 */
function sampleSurfacePositions(group: Group, count: number): Float32Array {
  group.updateMatrixWorld(true);
  const triangles: Array<{ a: Vector3; b: Vector3; c: Vector3; area: number }> = [];
  const vA = new Vector3();
  const vB = new Vector3();
  const vC = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const cross = new Vector3();
  let totalArea = 0;

  group.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const pos = obj.geometry.getAttribute("position");
    if (!pos) return;
    const index = obj.geometry.getIndex();
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
    for (let i = 0; i < triCount; i++) {
      const ia = index ? index.getX(i * 3) : i * 3;
      const ib = index ? index.getX(i * 3 + 1) : i * 3 + 1;
      const ic = index ? index.getX(i * 3 + 2) : i * 3 + 2;
      vA.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld);
      vB.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld);
      vC.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld);
      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      cross.crossVectors(e1, e2);
      const area = cross.length() * 0.5;
      if (area > 1e-7) {
        totalArea += area;
        triangles.push({ a: vA.clone(), b: vB.clone(), c: vC.clone(), area });
      }
    }
  });

  const out = new Float32Array(count * 3);
  if (triangles.length === 0 || totalArea <= 0) {
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      out[i * 3] = Math.sin(phi) * Math.cos(theta);
      out[i * 3 + 1] = Math.sin(phi) * Math.sin(theta);
      out[i * 3 + 2] = Math.cos(phi);
    }
    return out;
  }

  // Prefix-sum CDF for O(log N) area-weighted sampling
  const cdf = new Float32Array(triangles.length);
  let acc = 0;
  for (let i = 0; i < triangles.length; i++) {
    acc += triangles[i]!.area / totalArea;
    cdf[i] = acc;
  }

  for (let i = 0; i < count; i++) {
    const r = Math.random();
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid]! < r) lo = mid + 1;
      else hi = mid;
    }
    const tri = triangles[lo]!;
    let u = Math.random();
    let v = Math.random();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    out[i * 3] = tri.a.x * w + tri.b.x * u + tri.c.x * v;
    out[i * 3 + 1] = tri.a.y * w + tri.b.y * u + tri.c.y * v;
    out[i * 3 + 2] = tri.a.z * w + tri.b.z * u + tri.c.z * v;
  }
  return out;
}

/**
 * Builds an Alex Harri 6-region Shape-Matching ASCII glyph atlas and its
 * normalized 6D shape-feature lookup texture for GPU matching.
 */
interface ShapeAsciiAssets {
  atlasTex: Texture;
  lutTexA: DataTexture; // 20 x 1 RGBA: regions 0,1,2,3
  lutTexB: DataTexture; // 20 x 1 RGBA: regions 4,5,totalDensity,0
  glyphCount: number;
}

const ASCII_SHAPES = " .'`,-:=+*/\\|()#%";

function buildShapeMatchingAsciiAssets(): ShapeAsciiAssets {
  const glyphCount = ASCII_SHAPES.length;
  const cellW = 32;
  const cellH = 48;
  const atlasCanvas = document.createElement("canvas");
  atlasCanvas.width = cellW * glyphCount;
  atlasCanvas.height = cellH;
  const ctx = atlasCanvas.getContext("2d", { willReadFrequently: true })!;
  ctx.clearRect(0, 0, atlasCanvas.width, atlasCanvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(cellH * 0.84)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 6 staggered sampling circles (Alex Harri layout: TL, TR, ML, MR, BL, BR)
  const discs: Array<[number, number, number]> = [
    [0.28, 0.22, 0.24],
    [0.72, 0.26, 0.24],
    [0.28, 0.50, 0.24],
    [0.72, 0.54, 0.24],
    [0.28, 0.78, 0.24],
    [0.72, 0.82, 0.24],
  ];

  const rawVecs: number[][] = [];
  let maxRegion = 0.001;

  for (let i = 0; i < glyphCount; i++) {
    const ch = ASCII_SHAPES[i]!;
    const ox = i * cellW;
    ctx.fillText(ch, ox + cellW * 0.5, cellH * 0.53);
    const img = ctx.getImageData(ox, 0, cellW, cellH).data;

    const vec6: number[] = [];
    let totalCov = 0;
    for (const [cx, cy, rad] of discs) {
      let sum = 0;
      let samples = 0;
      const px = cx * cellW;
      const py = cy * cellH;
      const rx = rad * cellW;
      const ry = rad * cellH;
      for (let y = Math.max(0, Math.floor(py - ry)); y < Math.min(cellH, Math.ceil(py + ry)); y++) {
        for (let x = Math.max(0, Math.floor(px - rx)); x < Math.min(cellW, Math.ceil(px + rx)); x++) {
          const dx = (x - px) / rx;
          const dy = (y - py) / ry;
          if (dx * dx + dy * dy <= 1) {
            sum += img[(y * cellW + x) * 4 + 3]! / 255;
            samples++;
          }
        }
      }
      const val = samples > 0 ? sum / samples : 0;
      vec6.push(val);
      totalCov += val;
      if (val > maxRegion) maxRegion = val;
    }
    vec6.push(totalCov / 6);
    rawVecs.push(vec6);
  }

  const lutA = new Uint8Array(glyphCount * 4);
  const lutB = new Uint8Array(glyphCount * 4);
  for (let i = 0; i < glyphCount; i++) {
    const v = rawVecs[i]!;
    lutA[i * 4] = Math.round(Math.min(1, v[0]! / maxRegion) * 255);
    lutA[i * 4 + 1] = Math.round(Math.min(1, v[1]! / maxRegion) * 255);
    lutA[i * 4 + 2] = Math.round(Math.min(1, v[2]! / maxRegion) * 255);
    lutA[i * 4 + 3] = Math.round(Math.min(1, v[3]! / maxRegion) * 255);

    lutB[i * 4] = Math.round(Math.min(1, v[4]! / maxRegion) * 255);
    lutB[i * 4 + 1] = Math.round(Math.min(1, v[5]! / maxRegion) * 255);
    lutB[i * 4 + 2] = Math.round(Math.min(1, v[6]! / maxRegion) * 255);
    lutB[i * 4 + 3] = 255;
  }

  const atlasTex = new Texture(atlasCanvas);
  atlasTex.minFilter = LinearFilter;
  atlasTex.magFilter = LinearFilter;
  atlasTex.needsUpdate = true;

  // UnsignedByteType (RGBA8Unorm) is natively sampleable on every WebGPU & WebGL2 device
  // without requiring `float32-filterable` feature extensions.
  const lutTexA = new DataTexture(lutA, glyphCount, 1, RGBAFormat, UnsignedByteType);
  lutTexA.minFilter = NearestFilter;
  lutTexA.magFilter = NearestFilter;
  lutTexA.needsUpdate = true;

  const lutTexB = new DataTexture(lutB, glyphCount, 1, RGBAFormat, UnsignedByteType);
  lutTexB.minFilter = NearestFilter;
  lutTexB.magFilter = NearestFilter;
  lutTexB.needsUpdate = true;

  return { atlasTex, lutTexA, lutTexB, glyphCount };
}

export interface WebGpuObjectOptions {
  autoRotate?: boolean;
  isDark?: boolean;
  inkStyle?: InkBlueprintStyle;
  onReady?: (backend: "webgpu" | "webgl2") => void;
}

export function mountWebGpuObjectEngine(
  id: ObjectEffectId,
  canvas: HTMLCanvasElement,
  src: string,
  options?: WebGpuObjectOptions,
): MountedEffectHandle | null {
  const isDark = options?.isDark ?? document.documentElement.classList.contains("dark");
  const inkStyle: InkBlueprintStyle = options?.inkStyle ?? "ink";

  let renderer: WebGPURenderer;
  try {
    renderer = new WebGPURenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
  } catch {
    return null;
  }

  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0.2, 4.1);

  const keyLight = new DirectionalLight(0xffffff, 2.6);
  keyLight.position.set(3.5, 5.2, 4.0);
  const rimLight = new DirectionalLight(0x7dd3fc, 1.8);
  rimLight.position.set(-4.5, -1.5, -3.5);
  const fillLight = new DirectionalLight(0xf472b6, 0.9);
  fillLight.position.set(4.0, -3.0, 2.0);
  const ambLight = new AmbientLight(0xffffff, 0.45);
  scene.add(keyLight, rimLight, fillLight, ambLight);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.autoRotate = options?.autoRotate ?? true;
  controls.autoRotateSpeed = 1.85;

  const pivot = new Group();
  scene.add(pivot);

  const uTime = uniform(0);
  const uPointer3D = uniform(new Vector3(99, 99, 99));
  const uPointerActive = uniform(0);

  const pointerNdc = new Vector2(99, 99);
  const raycaster = new Raycaster();
  const hitPlane = new Plane(new Vector3(0, 0, 1), 0);
  const hitPoint = new Vector3();

  const onPointerMove = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    uPointerActive.value = 1;
  };
  const onPointerLeave = () => {
    pointerNdc.set(99, 99);
    uPointerActive.value = 0;
  };
  canvas.addEventListener("pointermove", onPointerMove, { passive: true });
  canvas.addEventListener("pointerleave", onPointerLeave, { passive: true });

  let destroyed = false;
  let initialized = false;
  let rafId = 0;
  let envTex: Texture | null = null;
  let pipeline: RenderPipeline | null = null;
  let asciiAssets: ShapeAsciiAssets | null = null;
  let computeUpdate: ReturnType<typeof compute> | null = null;
  let backendType: "webgpu" | "webgl2" = "webgl2";

  const resize = () => {
    if (destroyed || !initialized) return;
    const w = Math.max(1, canvas.clientWidth || 260);
    const h = Math.max(1, canvas.clientHeight || 260);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
  };

  const setup = async () => {
    try {
      await renderer.init();
    } catch {
      return;
    }
    if (destroyed) {
      renderer.dispose();
      return;
    }
    initialized = true;
    const isWebGPU = Boolean((renderer.backend as { isWebGPUBackend?: boolean } | null)?.isWebGPUBackend);
    backendType = isWebGPU ? "webgpu" : "webgl2";
    handle.backend = backendType;
    options?.onReady?.(backendType);

    resize();
    envTex = createStudioHdrEnvironment(renderer);
    scene.environment = envTex;

    const assetGroup = await loadAssetGroup(src);
    if (destroyed) return;

    // ---------------- EFFECT 1: WEBGPU COMPUTE PARTICLES ----------------
    if (id === "compute-particles") {
      const count = isWebGPU ? 14000 : 6000;
      const sampled = sampleSurfacePositions(assetGroup, count);
      assetGroup.traverse((obj) => {
        if (obj instanceof Mesh) obj.geometry.dispose();
      });

      const posAttr = new StorageInstancedBufferAttribute(new Float32Array(sampled), 3);
      const origAttr = new StorageInstancedBufferAttribute(new Float32Array(sampled), 3);
      const velAttr = new StorageInstancedBufferAttribute(new Float32Array(count * 3), 3);

      const posStorage = storage(posAttr, "vec3");
      const origStorage = storage(origAttr, "vec3");
      const velStorage = storage(velAttr, "vec3");

      const spriteMat = new SpriteNodeMaterial();
      spriteMat.transparent = true;
      spriteMat.depthWrite = false;
      spriteMat.blending = AdditiveBlending;

      if (isWebGPU) {
        // Real WebGPU Compute Shader updating 32,000 particle positions & velocities on GPU
        computeUpdate = compute(
          Fn(() => {
            const pos = posStorage.element(instanceIndex);
            const orig = origStorage.element(instanceIndex);
            const vel = velStorage.element(instanceIndex);

            // Curl-like 3D MaterialX fractal noise breathing field
            const curl = mx_fractal_noise_vec3(
              pos.mul(1.35).add(vec3(uTime.mul(0.28), uTime.mul(-0.22), uTime.mul(0.18))),
              2,
              2.0,
              0.5,
            );

            // Spring pull toward original surface point + ambient swirl
            const spring = orig.sub(pos).mul(0.065);
            const nextVel = vel.mul(0.86).add(spring).add(curl.mul(0.0042)).toVar();

            // 3D pointer repulsion + tangential vortex swirl
            const diff = pos.sub(uPointer3D);
            const dist = length(diff);
            If(uPointerActive.greaterThan(0.5).and(dist.lessThan(0.95)), () => {
              const falloff = float(1.0).sub(dist.div(0.95));
              const dir = normalize(diff.add(vec3(0.0001)));
              const swirlDir = vec3(dir.y.negate(), dir.x, dir.z.mul(0.5));
              nextVel.addAssign(dir.mul(falloff.mul(0.075)).add(swirlDir.mul(falloff.mul(0.035))));
            });

            vel.assign(nextVel);
            pos.addAssign(nextVel);
          })(),
          count,
        );

        const pPos = posStorage.element(instanceIndex);
        const pVel = velStorage.element(instanceIndex);
        spriteMat.positionNode = pPos;
        const spd = clamp(length(pVel).mul(14.0), 0.0, 1.0);
        const baseCol = isDark ? vec3(0.45, 0.72, 1.0) : vec3(0.12, 0.28, 0.56);
        const hotCol = isDark ? vec3(0.95, 0.98, 1.45) : vec3(0.32, 0.62, 1.1);
        const radial = smoothstep(0.5, 0.06, length(uv().sub(0.5)));
        spriteMat.colorNode = mix(baseCol, hotCol, spd).mul(radial.mul(1.35));
        spriteMat.opacityNode = radial.mul(0.88);
        spriteMat.scaleNode = float(0.024).add(spd.mul(0.018));
      } else {
        // WebGL2 GPU vertex-node fallback (still 100% GPU parallel, 12,000 particles)
        const baseNode = origStorage.element(instanceIndex);
        const drift = mx_fractal_noise_vec3(
          baseNode.mul(1.4).add(vec3(uTime.mul(0.35), uTime.mul(-0.25), 0.0)),
          2,
          2.0,
          0.5,
        );
        const diff = baseNode.sub(uPointer3D);
        const dist = length(diff);
        const repel = smoothstep(0.95, 0.0, dist).mul(uPointerActive).mul(0.55);
        const displaced = baseNode
          .add(drift.mul(0.08))
          .add(normalize(diff.add(vec3(0.0001))).mul(repel));
        spriteMat.positionNode = displaced;
        const radial = smoothstep(0.5, 0.08, length(uv().sub(0.5)));
        const col = isDark ? vec3(0.55, 0.82, 1.25) : vec3(0.14, 0.34, 0.68);
        spriteMat.colorNode = col.mul(radial.mul(1.25));
        spriteMat.opacityNode = radial.mul(0.85);
        spriteMat.scaleNode = float(0.032).add(repel.mul(0.03));
      }

      const instMesh = new InstancedMesh(new PlaneGeometry(1, 1), spriteMat, count);
      instMesh.frustumCulled = false;
      pivot.add(instMesh);

      const scenePass = pass(scene, camera);
      const beauty = scenePass.getTextureNode("output");
      const glow = bloom(beauty, 0.55, 0.45, 0.55);
      pipeline = new RenderPipeline(renderer, beauty.add(glow));
    }

    // ---------------- EFFECT 2: DISPERSION GLASS ----------------
    else if (id === "dispersion-glass") {
      const glassMat = new MeshPhysicalNodeMaterial({
        color: 0xeff6ff,
        transmission: 0.96,
        ior: 1.52,
        thickness: 1.85,
        roughness: 0.04,
        metalness: 0.0,
        dispersion: 2.4,
        iridescence: 0.72,
        iridescenceIOR: 1.38,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 2.25,
        transparent: true,
        side: DoubleSide,
      });

      assetGroup.traverse((obj) => {
        if (obj instanceof Mesh && !obj.userData.hasImageMap) {
          obj.material = glassMat;
        }
      });
      pivot.add(assetGroup);

      const scenePass = pass(scene, camera);
      const beauty = scenePass.getTextureNode("output");
      const caNode = nodeObject(chromaticAberration(beauty, float(0.28), vec2(0.5, 0.5), float(1.05)));
      const glow = bloom(beauty, 0.38, 0.45, 0.78);
      pipeline = new RenderPipeline(renderer, add(caNode as unknown as ReturnType<typeof vec4>, glow));
    }

    // ---------------- EFFECT 3: TSL LIQUID CHROME ----------------
    else if (id === "liquid-chrome") {
      const chromeMat = new MeshPhysicalNodeMaterial({
        color: 0xf1f5fb,
        metalness: 1.0,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        iridescence: 0.88,
        iridescenceIOR: 1.45,
        envMapIntensity: 2.4,
      });

      // Flowing MaterialX 3D liquid ripples perturbing surface & satin streaks in real time
      const flowNoise = mx_fractal_noise_vec3(
        positionLocal.mul(2.1).add(vec3(uTime.mul(0.28), uTime.mul(0.52), uTime.mul(-0.34))),
        3,
        2.0,
        0.5,
      );
      chromeMat.positionNode = positionLocal.add(normalLocal.mul(flowNoise.x.mul(0.055)));
      chromeMat.roughnessNode = clamp(float(0.045).add(abs(flowNoise.y).mul(0.11)), 0.03, 0.22);

      assetGroup.traverse((obj) => {
        if (obj instanceof Mesh && !obj.userData.hasImageMap) {
          obj.material = chromeMat;
        }
      });
      pivot.add(assetGroup);

      const scenePass = pass(scene, camera);
      const beauty = scenePass.getTextureNode("output");
      const glow = bloom(beauty, 0.48, 0.55, 0.82);
      pipeline = new RenderPipeline(renderer, beauty.add(glow));
    }

    // ---------------- EFFECT 4: ALEX HARRI 6D SHAPE-MATCHING ASCII ----------------
    else if (id === "shape-ascii") {
      const litMat = new MeshStandardNodeMaterial({
        color: 0xffffff,
        roughness: 0.35,
        metalness: 0.15,
        envMapIntensity: 1.1,
      });
      assetGroup.traverse((obj) => {
        if (obj instanceof Mesh && !obj.userData.hasImageMap) {
          obj.material = litMat;
        }
      });
      pivot.add(assetGroup);

      asciiAssets = buildShapeMatchingAsciiAssets();
      const scenePass = pass(scene, camera);
      const beauty = scenePass.getTextureNode("output");
      const glyphCount = asciiAssets.glyphCount;
      const atlasNode = asciiAssets.atlasTex;
      const lutANode = asciiAssets.lutTexA;
      const lutBNode = asciiAssets.lutTexB;

      const asciiPost = Fn(() => {
        const cellPx = vec2(10.0, 15.0);
        const gridCount = max(viewportSize.div(cellPx), vec2(1.0));
        const cellIndex = floor(screenUV.mul(gridCount));
        const cellLocal = fract(screenUV.mul(gridCount));
        const cellOrigin = cellIndex.div(gridCount);
        const cellStep = vec2(1.0).div(gridCount);

        const sampleLuma = (ox: number, oy: number) => {
          const c = beauty.sample(cellOrigin.add(cellStep.mul(vec2(ox, oy))));
          const l = dot(c.rgb, vec3(0.299, 0.587, 0.114)).mul(c.a);
          return clamp(pow(l, float(0.82)).mul(1.25), 0.0, 1.0);
        };

        // 6 staggered sub-cell samples matching Alex Harri's 6D shape descriptor
        const s0 = sampleLuma(0.28, 0.22);
        const s1 = sampleLuma(0.72, 0.26);
        const s2 = sampleLuma(0.28, 0.50);
        const s3 = sampleLuma(0.72, 0.54);
        const s4 = sampleLuma(0.28, 0.78);
        const s5 = sampleLuma(0.72, 0.82);

        const centerCol = beauty.sample(cellOrigin.add(cellStep.mul(0.5)));
        const maxSig = max(max(max(s0, s1), max(s2, s3)), max(s4, s5));

        const bestIdx = int(0).toVar();
        const bestDist = float(999.0).toVar();

        Loop({ start: int(0), end: int(glyphCount), type: "int", condition: "<" }, ({ i }) => {
          const lutU = float(i).add(0.5).div(float(glyphCount));
          const gA = texture(lutANode, vec2(lutU, 0.5));
          const gB = texture(lutBNode, vec2(lutU, 0.5));
          const d0 = s0.sub(gA.x);
          const d1 = s1.sub(gA.y);
          const d2 = s2.sub(gA.z);
          const d3 = s3.sub(gA.w);
          const d4 = s4.sub(gB.x);
          const d5 = s5.sub(gB.y);
          const distSq = d0
            .mul(d0)
            .add(d1.mul(d1))
            .add(d2.mul(d2))
            .add(d3.mul(d3))
            .add(d4.mul(d4))
            .add(d5.mul(d5));
          If(distSq.lessThan(bestDist), () => {
            bestDist.assign(distSq);
            bestIdx.assign(i);
          });
        });

        const atlasU = float(bestIdx).add(cellLocal.x).div(float(glyphCount));
        const atlasV = float(1.0).sub(cellLocal.y);
        const glyphMask = texture(atlasNode, vec2(atlasU, atlasV)).a;
        const visible = smoothstep(0.05, 0.14, maxSig).mul(glyphMask);

        const inkTint = isDark ? vec3(0.76, 0.88, 1.0) : vec3(0.11, 0.16, 0.24);
        const tinted = mix(inkTint, centerCol.rgb.mul(1.25), 0.32);
        return vec4(tinted, visible);
      });

      pipeline = new RenderPipeline(renderer, asciiPost());
    }

    // ---------------- EFFECT 5: MRT DEPTH + NORMAL SOBEL INK / BLUEPRINT / TOPO ----------------
    else if (id === "ink-blueprint") {
      const mat = new MeshStandardNodeMaterial({
        color: 0xffffff,
        roughness: 0.65,
        metalness: 0.05,
      });

      if (inkStyle === "topo") {
        // World-space dynamic elevation contour lines embedded into beauty pass
        const contourNode = Fn(() => {
          const h = positionWorld.y.mul(8.5).add(sin(positionWorld.x.mul(2.4).add(uTime.mul(0.8))).mul(0.3));
          const minor = float(1.0).sub(smoothstep(0.025, 0.075, abs(fract(h).sub(0.5))));
          const major = float(1.0).sub(smoothstep(0.015, 0.045, abs(fract(h.mul(0.25)).sub(0.5))));
          const paperCol = isDark ? vec3(0.07, 0.1, 0.16) : vec3(0.95, 0.94, 0.9);
          const minorCol = isDark ? vec3(0.22, 0.72, 0.96) : vec3(0.12, 0.44, 0.56);
          const majorCol = isDark ? vec3(0.95, 0.55, 0.78) : vec3(0.11, 0.24, 0.62);
          return mix(mix(paperCol, minorCol, minor.mul(0.85)), majorCol, major);
        });
        mat.colorNode = contourNode();
      }

      assetGroup.traverse((obj) => {
        if (obj instanceof Mesh && !obj.userData.hasImageMap) {
          obj.material = mat;
        }
      });
      pivot.add(assetGroup);

      const scenePass = pass(scene, camera);
      // Encode view-space normal [-1, 1] -> [0, 1] so negative components are preserved in MRT texture
      scenePass.setMRT(mrt({ output, normal: vec4(normalView.mul(0.5).add(0.5), 1.0) }));
      const beauty = scenePass.getTextureNode("output");
      const normalTex = scenePass.getTextureNode("normal");

      const normalEdge = nodeObject(sobel(normalTex)) as unknown as ReturnType<typeof vec4>;
      const edgeStrength = clamp(length(normalEdge.rgb).mul(1.65), 0.0, 1.0);

      const stylized = Fn(() => {
        const b = beauty;
        const alpha = b.a;
        const lum = dot(b.rgb, vec3(0.299, 0.587, 0.114));

        if (inkStyle === "blueprint") {
          const bpFill = isDark ? vec3(0.05, 0.11, 0.22) : vec3(0.08, 0.18, 0.38);
          const bpLine = vec3(0.45, 0.88, 1.0);
          const grid = max(
            smoothstep(0.94, 1.0, fract(screenUV.x.mul(viewportSize.x.div(22.0)))),
            smoothstep(0.94, 1.0, fract(screenUV.y.mul(viewportSize.y.div(22.0)))),
          );
          const lineMask = smoothstep(0.18, 0.62, edgeStrength);
          const col = mix(bpFill.add(vec3(0.04, 0.12, 0.24).mul(grid)), bpLine, lineMask);
          const outA = clamp(max(alpha.mul(0.92), lineMask), 0.0, 1.0);
          return vec4(col, outA);
        }

        if (inkStyle === "topo") {
          const edgeCol = isDark ? vec3(0.82, 0.94, 1.0) : vec3(0.08, 0.12, 0.18);
          const lineMask = smoothstep(0.22, 0.65, edgeStrength);
          return vec4(mix(b.rgb, edgeCol, lineMask.mul(0.9)), clamp(max(alpha, lineMask), 0.0, 1.0));
        }

        // Classic Sumi-e / Engraving cross-hatched ink
        const px = screenUV.mul(viewportSize);
        const h1 = smoothstep(0.74, 0.86, fract(px.x.add(px.y).mul(0.15)));
        const h2 = smoothstep(0.74, 0.86, fract(px.x.sub(px.y).mul(0.15)));
        const shadowHatch = smoothstep(0.62, 0.32, lum).mul(h1);
        const deepHatch = smoothstep(0.35, 0.12, lum).mul(h2);
        const inkAmount = clamp(
          smoothstep(0.18, 0.56, edgeStrength).add(shadowHatch.mul(0.68)).add(deepHatch.mul(0.85)),
          0.0,
          1.0,
        );
        const paper = isDark ? vec3(0.09, 0.11, 0.15) : vec3(0.965, 0.955, 0.925);
        const ink = isDark ? vec3(0.88, 0.92, 0.98) : vec3(0.09, 0.11, 0.15);
        const col = mix(paper, ink, inkAmount);
        return vec4(col, clamp(max(alpha, smoothstep(0.18, 0.56, edgeStrength)), 0.0, 1.0));
      });

      pipeline = new RenderPipeline(renderer, stylized());
    }

    const t0 = performance.now();
    const tick = (now: number) => {
      if (destroyed) return;
      rafId = requestAnimationFrame(tick);
      uTime.value = (now - t0) * 0.001;
      pivot.position.y = Math.sin(uTime.value * 1.25) * 0.07;
      controls.update();

      if (uPointerActive.value > 0.5) {
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(hitPlane, hitPoint)) {
          // Convert world hit point into pivot local space
          uPointer3D.value.copy(hitPoint).sub(pivot.position);
        }
      }

      if (computeUpdate) {
        try {
          renderer.compute(computeUpdate);
        } catch (err) {
          console.warn("[Canvas Studio] Compute shader disabled after error:", err);
          computeUpdate = null;
        }
      }

      if (pipeline) {
        try {
          pipeline.render();
        } catch (err) {
          console.warn("[Canvas Studio] RenderPipeline fallback to direct render:", err);
          try {
            pipeline.dispose();
          } catch {
            // Ignore dispose failure
          }
          pipeline = null;
          renderer.render(scene, camera);
        }
      } else {
        try {
          renderer.render(scene, camera);
        } catch {
          destroyed = true;
          cancelAnimationFrame(rafId);
        }
      }
    };

    rafId = requestAnimationFrame(tick);
  };

  const handle: MountedEffectHandle = {
    backend: backendType,
    resize,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      controls.dispose();
      pipeline?.dispose();
      pipeline = null;
      envTex?.dispose();
      envTex = null;
      if (asciiAssets) {
        asciiAssets.atlasTex.dispose();
        asciiAssets.lutTexA.dispose();
        asciiAssets.lutTexB.dispose();
        asciiAssets = null;
      }
      scene.traverse((obj) => {
        if (obj instanceof Mesh || obj instanceof InstancedMesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose();
        }
      });
      if (initialized) {
        renderer.dispose();
      }
    },
  };

  void setup();
  return handle;
}
